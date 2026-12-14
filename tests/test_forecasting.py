import json
import os
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.api.main import app
from backend.forecasting import generate_forecast_response, get_forecast_metrics

PROD_ANALYTICS_DIR = Path(__file__).resolve().parents[1] / "data" / "outputs" / "analytics"
FIXED_NOW_2026 = datetime(2026, 12, 14, 17, 15, tzinfo=timezone.utc)


def test_real_data_daily_and_hourly_forecasts_with_mocked_clock():
    with patch("backend.forecasting.forecaster._utc_now", return_value=FIXED_NOW_2026):
        today_utc = FIXED_NOW_2026.date()

        for gran, horizon in (("daily", 7), ("daily", 14), ("daily", 30)):
            res = generate_forecast_response(PROD_ANALYTICS_DIR, granularity=gran, horizon=horizon)
            meta = res["metadata"]
            ev = res["evaluation"]

            assert meta["total_trips"] == 243548622
            assert meta["last_observed"] == "2025-12-31"
            assert meta["historical_coverage_period"] == "January-December 2025"
            assert meta["forecast_generated_date"] == "2026-12-14"
            assert meta["forecast_start"] == "2026-12-15"
            assert meta["forecast_start"] == res["predictions"][0]["timestamp"]
            assert meta["is_stale_baseline_data"] is True
            assert meta["unobserved_gap_days"] == 348
            assert "2026-01-01 to 2026-12-14" == meta["unobserved_gap_period"]
            assert "stale 2025" in meta["stale_data_disclosure"].lower()
            assert "heuristic" in meta["uncertainty_band_assumptions"].lower()

            last_obs_date = date.fromisoformat(meta["last_observed"])
            gen_date = date.fromisoformat(meta["forecast_generated_date"])
            forecast_start_date = date.fromisoformat(meta["forecast_start"])

            assert forecast_start_date > last_obs_date
            assert forecast_start_date > today_utc
            assert forecast_start_date > gen_date

            assert len(res["predictions"]) == horizon
            assert all(p["is_future"] is True for p in res["predictions"])
            assert all(date.fromisoformat(p["timestamp"]) > last_obs_date for p in res["predictions"])
            assert all(date.fromisoformat(p["timestamp"]) > today_utc for p in res["predictions"])
            assert all(p["lower_bound"] <= p["predicted"] <= p["upper_bound"] for p in res["predictions"])

            # Evaluation & in-sample labeling checks
            assert ev["is_multi_day_chronological_evaluation"] is False
            assert ev["diurnal_profile_fit"]["is_in_sample"] is True

            # Combined series keeps historical and future strictly separated
            hist_pts = [pt for pt in res["combined_series"] if not pt["isFuture"]]
            fut_pts = [pt for pt in res["combined_series"] if pt["isFuture"]]
            assert len(hist_pts) == 7
            assert len(fut_pts) == horizon
            assert all(pt["actual"] is not None for pt in hist_pts)
            assert all(pt["actual"] is None and pt["predicted"] is not None for pt in fut_pts)

        for horizon in (24, 48, 72, 168):
            res = generate_forecast_response(PROD_ANALYTICS_DIR, granularity="hourly", horizon=horizon)
            meta = res["metadata"]
            assert len(res["predictions"]) == horizon
            assert len(res["historical"]) == 24
            assert meta["forecast_start"] == "2026-12-14T18:00:00+00:00"
            assert meta["forecast_start"] == res["predictions"][0]["timestamp"]

            obs_cutoff = datetime.fromisoformat(f"{meta['last_observed']}T23:59:59+00:00")
            gen_dt = datetime.fromisoformat(meta["forecast_generated_at"])
            assert datetime.fromisoformat(meta["forecast_start"]) > obs_cutoff
            assert datetime.fromisoformat(meta["forecast_start"]) > gen_dt
            assert all(datetime.fromisoformat(p["timestamp"]) > obs_cutoff for p in res["predictions"])
            assert all(datetime.fromisoformat(p["timestamp"]) > gen_dt for p in res["predictions"])


def test_chronological_timeseries_ending_2025_when_clock_in_2026():
    with TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        start = date(2025, 11, 2)
        ts_rows = []
        for i in range(60):  # ends 2025-12-31
            if i in (12, 33):  # omit two dates to verify forward-fill imputation disclosure
                continue
            d = start + timedelta(days=i)
            weekday_boost = 120000 if d.weekday() >= 4 else 0
            ts_rows.append({"date": d.isoformat(), "total_trips": 600000 + weekday_boost + i * 500})

        (tmp_dir / "daily_timeseries.json").write_text(json.dumps(ts_rows), encoding="utf-8")
        (tmp_dir / "overview.json").write_text(
            json.dumps({"total_trips": sum(r["total_trips"] for r in ts_rows), "dataset": "Test TS", "period": "Nov-Dec 2025"}),
            encoding="utf-8",
        )

        with patch("backend.forecasting.forecaster._utc_now", return_value=FIXED_NOW_2026):
            res = generate_forecast_response(tmp_dir, granularity="daily", horizon=7)

        meta = res["metadata"]
        ev = res["evaluation"]

        assert meta["granularity_mode"] == "chronological_daily_timeseries"
        assert meta["last_observed"] == "2025-12-31"
        assert meta["forecast_generated_date"] == "2026-12-14"
        assert meta["forecast_start"] == "2026-12-15"
        assert meta["forecast_start"] == res["predictions"][0]["timestamp"]
        assert meta["is_stale_baseline_data"] is True
        assert meta["stale_data_age_days"] == 348
        assert meta["unobserved_gap_days"] == 348
        assert meta["unobserved_gap_period"] == "2026-01-01 to 2026-12-14"
        assert "not treated as observed" in meta["gap_disclosure"].lower()

        # Imputation disclosure
        assert meta["imputation_method"] == "forward_fill"
        assert meta["missing_timestamps_filled"] == 2
        assert "forward-fill imputation" in meta["imputation_disclosure"].lower()
        assert ev["imputation_method"] == "forward_fill"
        assert ev["missing_timestamps_filled"] == 2
        assert "lag features" in ev["imputation_impact_note"].lower()

        # Historical ends at 2025-12-31 (no unobserved 2026 gap days in historical)
        assert res["historical"][-1]["timestamp"] == "2025-12-31"
        assert all(date.fromisoformat(p["timestamp"]) > FIXED_NOW_2026.date() for p in res["predictions"])
        assert ev["is_multi_day_chronological_evaluation"] is True
        assert ev["model"]["mae"] >= 0
        assert ev["model"]["rmse"] >= 0


def test_chronological_timeseries_recent_data():
    with TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        # 60 consecutive days ending 2026-12-13 (yesterday relative to FIXED_NOW_2026)
        end_obs = FIXED_NOW_2026.date() - timedelta(days=1)
        start = end_obs - timedelta(days=59)
        ts_rows = []
        for i in range(60):
            d = start + timedelta(days=i)
            weekday_boost = 110000 if d.weekday() >= 4 else 0
            ts_rows.append({"date": d.isoformat(), "total_trips": 650000 + weekday_boost + i * 400})

        (tmp_dir / "daily_timeseries.json").write_text(json.dumps(ts_rows), encoding="utf-8")
        (tmp_dir / "overview.json").write_text(
            json.dumps({"total_trips": sum(r["total_trips"] for r in ts_rows), "dataset": "Recent TS", "period": "Oct-Dec 2026"}),
            encoding="utf-8",
        )

        with patch("backend.forecasting.forecaster._utc_now", return_value=FIXED_NOW_2026):
            res = generate_forecast_response(tmp_dir, granularity="daily", horizon=7)

        meta = res["metadata"]
        assert meta["last_observed"] == "2026-12-13"
        assert meta["forecast_generated_date"] == "2026-12-14"
        assert meta["forecast_start"] == "2026-12-15"
        assert meta["forecast_start"] == res["predictions"][0]["timestamp"]
        assert meta["is_stale_baseline_data"] is False
        assert meta["stale_data_age_days"] == 1
        assert meta["unobserved_gap_days"] == 1
        assert meta["missing_timestamps_filled"] == 0
        assert all(date.fromisoformat(p["timestamp"]) > FIXED_NOW_2026.date() for p in res["predictions"])


def test_forecast_api_endpoints_and_error_handling():
    client = TestClient(app)
    prev = os.environ.get("UMI_ANALYTICS_DIR")
    os.environ["UMI_ANALYTICS_DIR"] = str(PROD_ANALYTICS_DIR)
    try:
        with patch("backend.forecasting.forecaster._utc_now", return_value=FIXED_NOW_2026):
            r_daily = client.get("/api/forecast?granularity=daily&horizon=14")
            assert r_daily.status_code == 200
            payload = r_daily.json()
            assert len(payload["predictions"]) == 14
            assert payload["metadata"]["forecast_start"] == payload["predictions"][0]["timestamp"]
            assert payload["metadata"]["forecast_start"] == "2026-12-15"
            assert payload["evaluation"]["model"]["rmse"] < payload["evaluation"]["baseline"]["rmse"]

            r_hourly = client.get("/api/forecast?granularity=hourly&horizon=48")
            assert r_hourly.status_code == 200
            hourly_payload = r_hourly.json()
            assert len(hourly_payload["predictions"]) == 48
            assert hourly_payload["metadata"]["forecast_start"] == hourly_payload["predictions"][0]["timestamp"]
            assert hourly_payload["metadata"]["forecast_start"] == "2026-12-14T18:00:00+00:00"

            r_metrics = client.get("/api/forecast/metrics")
            assert r_metrics.status_code == 200
            assert "evaluation" in r_metrics.json()
            assert r_metrics.json()["evaluation"]["diurnal_profile_fit"]["is_in_sample"] is True

        r_bad = client.get("/api/forecast?granularity=daily&horizon=99")
        assert r_bad.status_code == 400
    finally:
        if prev is None:
            os.environ.pop("UMI_ANALYTICS_DIR", None)
        else:
            os.environ["UMI_ANALYTICS_DIR"] = prev

    with TemporaryDirectory() as empty_dir:
        os.environ["UMI_ANALYTICS_DIR"] = empty_dir
        try:
            r_missing = client.get("/api/forecast?granularity=daily&horizon=7")
            assert r_missing.status_code == 404
        finally:
            if prev is None:
                os.environ.pop("UMI_ANALYTICS_DIR", None)
            else:
                os.environ["UMI_ANALYTICS_DIR"] = prev


if __name__ == "__main__":
    test_real_data_daily_and_hourly_forecasts_with_mocked_clock()
    test_chronological_timeseries_ending_2025_when_clock_in_2026()
    test_chronological_timeseries_recent_data()
    test_forecast_api_endpoints_and_error_handling()
    print("All forecasting unit and API tests passed!")
