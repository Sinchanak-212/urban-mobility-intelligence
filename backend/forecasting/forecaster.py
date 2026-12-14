"""
Genuine demand forecasting and chronological evaluation for UMI.

Supports two data regimes without fabricating observations:
1. Full chronological timestamped series (`daily_timeseries.json` in
   `ANALYTICS_DIR`), using strictly past-only lag and cyclical calendar features
   with chronological train/val/test splits and Ridge regression compared
   against a seasonal naive baseline (genuine multi-day chronological evaluation).
   Missing dates inside the observed range are forward-filled and disclosed.
2. Current Spark dashboard aggregates (`overview.json`, `hourly_demand.json`,
   `daily_demand.json`, `weekday_weekend.json`), evaluating Damped Holt's linear
   trend on an 8-hour walk-forward holdout (16:00-23:00 after validation tuning
   on 08:00-15:00) against a Naive Lag-1 baseline on the 24-hour aggregate
   profile (NOT a multi-day chronological evaluation), and fitting an in-sample
   Fourier-Ridge diurnal curve modulated by day-of-week factors.

In both regimes, forecast timestamps begin strictly after both the latest
actual observation and the current UTC generation date/hour.
"""

from __future__ import annotations

import calendar
import json
import math
import re
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

DEFAULT_HORIZON_DAYS = 14
DEFAULT_HORIZON_HOURS = 48

ALLOWED_DAILY_HORIZONS = (7, 14, 30)
ALLOWED_HOURLY_HORIZONS = (24, 48, 72, 168)

DAY_NAME_TO_PY_WEEKDAY = {
    "Monday": 0,
    "Tuesday": 1,
    "Wednesday": 2,
    "Thursday": 3,
    "Friday": 4,
    "Saturday": 5,
    "Sunday": 6,
}
PY_WEEKDAY_TO_NAME = {v: k for k, v in DAY_NAME_TO_PY_WEEKDAY.items()}


def _utc_now() -> datetime:
    """Return current UTC timestamp (isolated helper for deterministic test mocking)."""
    return datetime.now(timezone.utc)


def _validate_forecast_consistency(
    metadata: dict[str, Any],
    predictions: list[dict[str, Any]],
    last_observed_boundary: date | datetime,
    now_utc: datetime,
    granularity: str,
) -> None:
    """Validate that predictions are non-empty, start at metadata.forecast_start, and are strictly future."""
    if not predictions:
        raise ValueError("Forecast generation produced zero predictions.")

    if metadata.get("forecast_start") != predictions[0].get("timestamp"):
        raise ValueError(
            f"forecast_start ({metadata.get('forecast_start')}) does not match first prediction ({predictions[0].get('timestamp')})."
        )

    if granularity == "hourly":
        if isinstance(last_observed_boundary, date) and not isinstance(last_observed_boundary, datetime):
            obs_dt = datetime(
                last_observed_boundary.year,
                last_observed_boundary.month,
                last_observed_boundary.day,
                23,
                0,
                tzinfo=timezone.utc,
            )
        else:
            obs_dt = last_observed_boundary
        for item in predictions:
            ts = datetime.fromisoformat(item["timestamp"])
            if ts <= obs_dt or ts <= now_utc:
                raise ValueError(
                    f"Hourly prediction timestamp {item['timestamp']} is not strictly after both last observation ({obs_dt.isoformat()}) and now ({now_utc.isoformat()})."
                )
    else:
        obs_d = (
            last_observed_boundary.date()
            if isinstance(last_observed_boundary, datetime)
            else last_observed_boundary
        )
        today_utc = now_utc.date()
        for item in predictions:
            pred_d = date.fromisoformat(item["timestamp"])
            if pred_d <= obs_d or pred_d <= today_utc:
                raise ValueError(
                    f"Daily prediction date {item['timestamp']} is not strictly after both last observation ({obs_d.isoformat()}) and today ({today_utc.isoformat()})."
                )


def _read_json(path: Path) -> Any:
    if not path.exists():
        raise FileNotFoundError(f"Required analytics file not found: {path.name}")
    with open(path, "r", encoding="utf-8") as fh:
        return json.load(fh)


def _solve_linear_system(matrix: list[list[float]], rhs: list[float]) -> list[float]:
    """Solve Ax = b using Gaussian elimination with partial pivoting."""
    n = len(rhs)
    aug = [row[:] + [rhs[i]] for i, row in enumerate(matrix)]

    for col in range(n):
        pivot = max(range(col, n), key=lambda r: abs(aug[r][col]))
        aug[col], aug[pivot] = aug[pivot], aug[col]
        if abs(aug[col][col]) < 1e-12:
            aug[col][col] = 1e-12
        for r in range(col + 1, n):
            factor = aug[r][col] / aug[col][col]
            for c in range(col, n + 1):
                aug[r][c] -= factor * aug[col][c]

    solution = [0.0] * n
    for i in range(n - 1, -1, -1):
        remainder = sum(aug[i][j] * solution[j] for j in range(i + 1, n))
        solution[i] = (aug[i][n] - remainder) / aug[i][i]
    return solution


def _fit_ridge_regression(
    features: list[list[float]], targets: list[float], alpha: float
) -> list[float]:
    """Fit L2-regularized linear regression (unpenalized intercept at index 0)."""
    dim = len(features[0])
    xtx = [
        [sum(features[i][r] * features[i][c] for i in range(len(features))) for c in range(dim)]
        for r in range(dim)
    ]
    for j in range(1, dim):
        xtx[j][j] += alpha
    xty = [sum(features[i][r] * targets[i] for i in range(len(features))) for r in range(dim)]
    return _solve_linear_system(xtx, xty)


def _predict_linear(weights: list[float], row: list[float]) -> float:
    return sum(w * x for w, x in zip(weights, row))


def compute_regression_metrics(
    predictions: list[float], actuals: list[float]
) -> dict[str, float | None]:
    """Compute MAE, RMSE, and MAPE (skipping MAPE when any actual <= 0)."""
    if not predictions or len(predictions) != len(actuals):
        raise ValueError("Predictions and actuals must be non-empty lists of equal length.")

    n = len(actuals)
    errors = [p - a for p, a in zip(predictions, actuals)]
    mae = sum(abs(e) for e in errors) / n
    rmse = math.sqrt(sum(e * e for e in errors) / n)

    mape: float | None = None
    if all(a > 0 for a in actuals):
        mape = sum(abs(p - a) / a for p, a in zip(predictions, actuals)) * 100.0 / n

    return {
        "mae": round(mae, 2),
        "rmse": round(rmse, 2),
        "mape": round(mape, 2) if mape is not None else None,
    }


def _holt_damped_walk_forward(
    series: list[float],
    start_idx: int,
    end_idx: int,
    alpha: float,
    beta: float,
    phi: float,
) -> list[float]:
    """Strictly causal 1-step-ahead walk-forward forecasts via Damped Holt's method."""
    preds: list[float] = []
    for t_target in range(start_idx, end_idx):
        level = series[0]
        trend = series[1] - series[0]
        for t in range(1, t_target):
            prev_level = level
            level = alpha * series[t] + (1.0 - alpha) * (level + phi * trend)
            trend = beta * (level - prev_level) + (1.0 - beta) * phi * trend
        preds.append(max(0.0, level + phi * trend))
    return preds


def _count_weekdays_in_year(year: int) -> dict[int, int]:
    """Return exact calendar day counts by Python weekday (0=Mon..6=Sun) for `year`."""
    counts = {i: 0 for i in range(7)}
    cur = date(year, 1, 1)
    end = date(year, 12, 31)
    while cur <= end:
        counts[cur.weekday()] += 1
        cur += timedelta(days=1)
    return counts


MONTH_NAME_TO_NUM = {
    name.lower(): idx
    for idx, name in enumerate(calendar.month_name)
    if name
}


def _infer_period_end_date(period_str: str, fallback_year: int = 2025) -> tuple[int, date]:
    """
    Infer observed year and latest actual observation date from `overview.period`
    (e.g., 'January-December 2025' -> (2025, 2025-12-31), 'January 2025' -> (2025, 2025-01-31)).
    """
    text = str(period_str or "").strip()
    years = [int(y) for y in re.findall(r"\b(20\d{2})\b", text)]
    year = years[-1] if years else fallback_year

    months_found = [
        MONTH_NAME_TO_NUM[m.lower()]
        for m in re.findall(r"[A-Za-z]+", text)
        if m.lower() in MONTH_NAME_TO_NUM
    ]
    end_month = months_found[-1] if months_found else 12
    last_day = calendar.monthrange(year, end_month)[1]
    return year, date(year, end_month, last_day)


def _diurnal_fourier_features(hour: int, harmonics: int = 3) -> list[float]:
    row = [1.0]
    for k in range(1, harmonics + 1):
        angle = 2.0 * math.pi * k * hour / 24.0
        row.append(math.sin(angle))
        row.append(math.cos(angle))
    return row


def _forecast_from_chronological_daily(
    daily_ts: list[dict[str, Any]],
    overview: dict[str, Any],
    horizon_days: int,
) -> dict[str, Any]:
    """
    Full chronological lag + calendar Ridge pipeline when `daily_timeseries.json`
    (`[{"date": "YYYY-MM-DD", "total_trips": ...}, ...]`) is available.
    """
    parsed: dict[date, float] = {}
    for row in daily_ts:
        raw_date = row.get("date") or row.get("pickup_date")
        val = row.get("total_trips")
        if raw_date is None or val is None:
            continue
        parsed[date.fromisoformat(str(raw_date)[:10])] = float(val)

    if len(parsed) < 28:
        raise ValueError("Chronological daily_timeseries.json requires at least 28 days.")

    min_d, max_d = min(parsed), max(parsed)
    all_dates: list[date] = []
    values: list[float] = []
    missing_filled = 0

    cur = min_d
    while cur <= max_d:
        all_dates.append(cur)
        if cur in parsed:
            values.append(parsed[cur])
        else:
            missing_filled += 1
            prev_val = values[-1] if values else parsed[min_d]
            values.append(prev_val)
        cur += timedelta(days=1)

    # Build strictly past-only lag and calendar features starting at t >= 7
    rows_x: list[list[float]] = []
    rows_y: list[float] = []
    rows_date: list[date] = []
    seasonal_naive_all: list[float] = []

    level_scale = sum(values[:14]) / min(14, len(values))
    for t in range(7, len(values)):
        d = all_dates[t]
        dow_angle = 2.0 * math.pi * d.weekday() / 7.0
        rolling7 = sum(values[t - 7 : t]) / 7.0
        feats = [
            1.0,
            values[t - 1] / level_scale,
            values[t - 7] / level_scale,
            rolling7 / level_scale,
            math.sin(dow_angle),
            math.cos(dow_angle),
            1.0 if d.weekday() >= 5 else 0.0,
        ]
        rows_x.append(feats)
        rows_y.append(values[t])
        rows_date.append(d)
        seasonal_naive_all.append(values[t - 7])

    n_samples = len(rows_y)
    train_end = max(14, int(n_samples * 0.70))
    val_end = max(train_end + 3, int(n_samples * 0.85))
    if val_end >= n_samples:
        val_end = n_samples - 3
        train_end = max(7, val_end - 3)

    best_alpha = 1.0
    best_val_rmse = float("inf")
    for alpha in (0.1, 0.5, 1.0, 2.0, 5.0, 10.0):
        w = _fit_ridge_regression(rows_x[:train_end], rows_y[:train_end], alpha)
        val_preds = [_predict_linear(w, x) for x in rows_x[train_end:val_end]]
        v_rmse = compute_regression_metrics(val_preds, rows_y[train_end:val_end])["rmse"]
        if v_rmse is not None and v_rmse < best_val_rmse:
            best_val_rmse = v_rmse
            best_alpha = alpha

    eval_weights = _fit_ridge_regression(rows_x[:val_end], rows_y[:val_end], best_alpha)
    test_preds = [max(0.0, _predict_linear(eval_weights, x)) for x in rows_x[val_end:]]
    test_actuals = rows_y[val_end:]
    test_baseline = seasonal_naive_all[val_end:]

    model_metrics = compute_regression_metrics(test_preds, test_actuals)
    baseline_metrics = compute_regression_metrics(test_baseline, test_actuals)

    # Refit on full historical sample for future projections
    final_weights = _fit_ridge_regression(rows_x, rows_y, best_alpha)
    history_vals = list(values)
    test_rmse = float(model_metrics["rmse"] or 0.0)

    now_utc = _utc_now()
    today_utc = now_utc.date()
    forecast_start_date = max(max_d, today_utc) + timedelta(days=1)
    gap_days = max(0, (forecast_start_date - max_d).days - 1)
    gap_period = (
        f"{(max_d + timedelta(days=1)).isoformat()} to {(forecast_start_date - timedelta(days=1)).isoformat()}"
        if gap_days > 0
        else None
    )

    # Step internal recursive buffer across any unobserved gap without adding gap days to historical
    for gap_step in range(1, gap_days + 1):
        gap_d = max_d + timedelta(days=gap_step)
        t_idx = len(history_vals)
        dow_angle = 2.0 * math.pi * gap_d.weekday() / 7.0
        rolling7 = sum(history_vals[t_idx - 7 : t_idx]) / 7.0
        feats = [
            1.0,
            history_vals[t_idx - 1] / level_scale,
            history_vals[t_idx - 7] / level_scale,
            rolling7 / level_scale,
            math.sin(dow_angle),
            math.cos(dow_angle),
            1.0 if gap_d.weekday() >= 5 else 0.0,
        ]
        history_vals.append(max(0.0, _predict_linear(final_weights, feats)))

    predictions: list[dict[str, Any]] = []
    for step in range(horizon_days):
        target_d = forecast_start_date + timedelta(days=step)
        t_idx = len(history_vals)
        dow_angle = 2.0 * math.pi * target_d.weekday() / 7.0
        rolling7 = sum(history_vals[t_idx - 7 : t_idx]) / 7.0
        feats = [
            1.0,
            history_vals[t_idx - 1] / level_scale,
            history_vals[t_idx - 7] / level_scale,
            rolling7 / level_scale,
            math.sin(dow_angle),
            math.cos(dow_angle),
            1.0 if target_d.weekday() >= 5 else 0.0,
        ]
        pred = max(0.0, _predict_linear(final_weights, feats))
        history_vals.append(pred)
        steps_since_last_obs = max(0, (target_d - max_d).days - 1)
        ci_half = 1.96 * test_rmse * math.sqrt(1.0 + 0.02 * steps_since_last_obs)
        predictions.append(
            {
                "timestamp": target_d.isoformat(),
                "label": target_d.strftime("%b %d"),
                "day_name": PY_WEEKDAY_TO_NAME[target_d.weekday()],
                "predicted": round(pred),
                "lower_bound": max(0, round(pred - ci_half)),
                "upper_bound": round(pred + ci_half),
                "is_future": True,
            }
        )

    # Recent historical tail (last 30 days) for clean chart display
    tail_count = min(30, len(all_dates))
    historical = []
    for i in range(len(all_dates) - tail_count, len(all_dates)):
        d = all_dates[i]
        historical.append(
            {
                "timestamp": d.isoformat(),
                "label": d.strftime("%b %d"),
                "day_name": PY_WEEKDAY_TO_NAME[d.weekday()],
                "actual": round(values[i]),
                "predicted": None,
                "lower_bound": None,
                "upper_bound": None,
                "is_future": False,
            }
        )

    combined_series = [
        {
            "time": item["label"],
            "timestamp": item["timestamp"],
            "actual": item["actual"],
            "predicted": item["predicted"],
            "lowerBound": item["lower_bound"],
            "upperBound": item["upper_bound"],
            "isFuture": False,
        }
        for item in historical
    ] + [
        {
            "time": item["label"],
            "timestamp": item["timestamp"],
            "actual": None,
            "predicted": item["predicted"],
            "lowerBound": item["lower_bound"],
            "upperBound": item["upper_bound"],
            "isFuture": True,
        }
        for item in predictions
    ]

    stale_age_days = max(0, (today_utc - max_d).days)
    is_stale = stale_age_days > 7

    rmse_improvement = (
        round((baseline_metrics["rmse"] - model_metrics["rmse"]) * 100.0 / baseline_metrics["rmse"], 2)
        if baseline_metrics["rmse"] and model_metrics["rmse"] is not None
        else None
    )

    imputation_disclosure = (
        f"Forward-fill imputation replaced {missing_filled} missing date(s) within {min_d.isoformat()} to {max_d.isoformat()} "
        "using the preceding day's value. Forward-fill imputation smooths day-to-day transitions and may affect lag features and holdout evaluation metrics."
        if missing_filled > 0
        else f"No missing calendar dates within {min_d.isoformat()} to {max_d.isoformat()} (forward-fill imputation configured; 0 dates filled)."
    )
    gap_disclosure = (
        f"{gap_days} unobserved day(s) ({gap_period}) separate the latest actual observation ({max_d.isoformat()}) from forecast start ({forecast_start_date.isoformat()}). "
        "This gap is NOT treated as observed historical data."
        if gap_days > 0
        else None
    )
    limitations = [
        "Predictions are dataset-wide across NYC and do not break down by pickup zone or provider.",
    ]
    if missing_filled > 0:
        limitations.append(imputation_disclosure)
    if gap_disclosure:
        limitations.append(gap_disclosure)

    metadata = {
        "model_name": "Lag & Calendar Ridge Regression",
        "baseline_name": "Seasonal Naive (t - 7 days)",
        "dataset": overview.get("dataset", "NYC TLC HVFHV"),
        "period": overview.get("period", f"{min_d} to {max_d}"),
        "historical_coverage_period": overview.get("period", f"{min_d} to {max_d}"),
        "historical_granularity": "Sequential daily chronological time series",
        "total_trips": int(overview.get("total_trips", sum(values))),
        "granularity": "daily",
        "granularity_mode": "chronological_daily_timeseries",
        "horizon": horizon_days,
        "horizon_unit": "days",
        "last_observed": max_d.isoformat(),
        "forecast_start": predictions[0]["timestamp"],
        "forecast_generated_at": now_utc.isoformat(),
        "forecast_generated_date": today_utc.isoformat(),
        "is_stale_baseline_data": is_stale,
        "stale_data_age_days": stale_age_days,
        "stale_data_disclosure": (
            f"Latest actual observation is {max_d.isoformat()} ({stale_age_days} days before {today_utc.isoformat()}). "
            "Predictions begin after the current date and do not reflect unobserved intervening trends."
            if is_stale
            else None
        ),
        "unobserved_gap_days": gap_days,
        "unobserved_gap_period": gap_period,
        "gap_disclosure": gap_disclosure,
        "imputation_method": "forward_fill",
        "missing_timestamps_filled": missing_filled,
        "imputation_disclosure": imputation_disclosure,
        "uncertainty_band_label": "Heuristic Error Band (±1.96 × holdout RMSE scaled)",
        "uncertainty_band_assumptions": (
            "Intervals scale the chronological holdout RMSE by 1.96 * sqrt(1 + 0.02 * steps_since_last_obs); "
            "they assume homoscedastic normal errors and are illustrative rather than calibrated coverage bounds."
        ),
        "limitations": limitations,
    }

    _validate_forecast_consistency(metadata, predictions, max_d, now_utc, "daily")

    return {
        "metadata": metadata,
        "evaluation": {
            "evaluation_type": "chronological_holdout_test",
            "is_multi_day_chronological_evaluation": True,
            "evaluation_scope_note": (
                "Evaluated on a sequential multi-day chronological holdout test split. "
                + imputation_disclosure
            ),
            "imputation_method": "forward_fill",
            "missing_timestamps_filled": missing_filled,
            "imputation_impact_note": imputation_disclosure,
            "train_size": train_end,
            "validation_size": val_end - train_end,
            "test_size": n_samples - val_end,
            "evaluation_period": f"{rows_date[val_end].isoformat()} to {rows_date[-1].isoformat()}",
            "validation_period": f"{rows_date[train_end].isoformat()} to {rows_date[val_end - 1].isoformat()}",
            "selected_params": {"ridge_alpha": best_alpha},
            "model": model_metrics,
            "baseline": baseline_metrics,
            "rmse_improvement_pct": rmse_improvement,
            "holdout_details": [
                {
                    "label": rows_date[val_end + i].isoformat(),
                    "actual": round(test_actuals[i]),
                    "predicted": round(test_preds[i]),
                    "baseline": round(test_baseline[i]),
                }
                for i in range(len(test_actuals))
            ],
        },
        "historical": historical,
        "predictions": predictions,
        "combined_series": combined_series,
        "summary": _build_summary(predictions, "daily"),
    }


def _build_summary(predictions: list[dict[str, Any]], granularity: str) -> dict[str, Any]:
    if not predictions:
        return {}
    peak = max(predictions, key=lambda p: p["predicted"])
    trough = min(predictions, key=lambda p: p["predicted"])
    total_pred = sum(p["predicted"] for p in predictions)
    avg_pred = round(total_pred / len(predictions))
    return {
        "total_predicted_trips": total_pred,
        "average_predicted_trips": avg_pred,
        "peak_period": peak["label"],
        "peak_timestamp": peak["timestamp"],
        "peak_predicted_trips": peak["predicted"],
        "lowest_period": trough["label"],
        "lowest_predicted_trips": trough["predicted"],
        "unit": "trips/day" if granularity == "daily" else "trips/hour",
    }


def _forecast_from_2025_aggregates(
    analytics_dir: Path,
    granularity: str,
    horizon: int,
) -> dict[str, Any]:
    """
    Forecast future demand using the exported 2025 aggregate profile JSONs:
    - Evaluates Damped Holt's linear trend on an 8-hour walk-forward holdout
      (16:00-23:00 after validation on 08:00-15:00) vs a Naive Lag-1 baseline
      on the 2025 daily-average 24-hour diurnal profile (NOT a multi-day series).
    - Fits a Fourier-Ridge diurnal curve in-sample on the 24-hour profile and
      combines it with exact observed-year day-of-week indices to project
      future timestamps dynamically starting strictly after both the latest
      observation date and the current UTC date/hour.
    """
    overview = _read_json(analytics_dir / "overview.json")
    hourly_raw = _read_json(analytics_dir / "hourly_demand.json")
    daily_raw = _read_json(analytics_dir / "daily_demand.json")
    ww_raw = _read_json(analytics_dir / "weekday_weekend.json")

    if not isinstance(hourly_raw, list) or len(hourly_raw) != 24:
        raise ValueError("hourly_demand.json must contain 24 hourly records (0..23).")
    if not isinstance(daily_raw, list) or len(daily_raw) != 7:
        raise ValueError("daily_demand.json must contain 7 day-of-week records.")

    total_days = sum(int(row["number_of_days"]) for row in ww_raw)
    if total_days <= 0:
        total_days = 365

    hourly_sorted = sorted(hourly_raw, key=lambda r: int(r["pickup_hour"]))
    hourly_avg = [float(r["total_trips"]) / total_days for r in hourly_sorted]
    overall_daily_avg = sum(hourly_avg)

    period_str = str(overview.get("period", "January-December 2025"))
    calendar_year, last_observed_date = _infer_period_end_date(period_str)
    weekday_counts = _count_weekdays_in_year(calendar_year)

    dow_daily_avg: dict[int, float] = {}
    for row in daily_raw:
        py_wd = DAY_NAME_TO_PY_WEEKDAY.get(row["day_name"])
        if py_wd is None:
            continue
        occ = weekday_counts[py_wd]
        dow_daily_avg[py_wd] = float(row["total_trips"]) / occ

    if len(dow_daily_avg) != 7:
        raise ValueError("daily_demand.json is missing one or more weekday names.")

    dow_factor = {
        wd: avg_trips / overall_daily_avg for wd, avg_trips in dow_daily_avg.items()
    }

    # --- Phase 3: 8-Hour Hourly-Profile Holdout Evaluation (NOT multi-day) ---
    # Validation: hours 08..15 (8 points), Holdout Test: hours 16..23 (8 points)
    best_cfg = (0.9, 0.6, 0.4)
    best_val_rmse = float("inf")
    for alpha in (0.7, 0.8, 0.9):
        for beta in (0.2, 0.4, 0.6):
            for phi in (0.4, 0.5, 0.65, 0.8):
                val_preds = _holt_damped_walk_forward(hourly_avg, 8, 16, alpha, beta, phi)
                val_rmse = compute_regression_metrics(val_preds, hourly_avg[8:16])["rmse"]
                if val_rmse is not None and val_rmse < best_val_rmse:
                    best_val_rmse = val_rmse
                    best_cfg = (alpha, beta, phi)

    test_preds = _holt_damped_walk_forward(hourly_avg, 16, 24, *best_cfg)
    test_actuals = hourly_avg[16:24]
    naive_preds = hourly_avg[15:23]  # Lag-1 persistence baseline

    holt_metrics = compute_regression_metrics(test_preds, test_actuals)
    naive_metrics = compute_regression_metrics(naive_preds, test_actuals)
    hourly_rmse = float(holt_metrics["rmse"] or 0.0)
    rmse_improvement = (
        round((naive_metrics["rmse"] - hourly_rmse) * 100.0 / naive_metrics["rmse"], 2)
        if naive_metrics["rmse"] and hourly_rmse is not None
        else None
    )

    # --- Diurnal Fourier-Ridge Model (In-Sample Fit on 24h Profile) ---
    x_full = [_diurnal_fourier_features(h, harmonics=3) for h in range(24)]
    fourier_weights = _fit_ridge_regression(x_full, hourly_avg, alpha=0.5)
    fitted_diurnal = [max(0.0, _predict_linear(fourier_weights, x)) for x in x_full]

    # Normalize fitted diurnal curve so sum over 24h equals overall_daily_avg exactly
    diurnal_sum = sum(fitted_diurnal) or 1.0
    fitted_diurnal = [val * (overall_daily_avg / diurnal_sum) for val in fitted_diurnal]
    diurnal_fit_metrics = compute_regression_metrics(fitted_diurnal, hourly_avg)

    # Dynamic forecast start: strictly after BOTH latest actual observation and current UTC time
    now_utc = _utc_now()
    today_utc = now_utc.date()
    last_observed_end_dt = datetime(
        last_observed_date.year,
        last_observed_date.month,
        last_observed_date.day,
        23,
        0,
        tzinfo=timezone.utc,
    )
    current_hour_utc = now_utc.replace(minute=0, second=0, microsecond=0)
    forecast_start_date = max(last_observed_date, today_utc) + timedelta(days=1)
    forecast_start_dt = max(last_observed_end_dt, current_hour_utc) + timedelta(hours=1)

    gap_days = max(0, (forecast_start_date - last_observed_date).days - 1)
    gap_period = (
        f"{(last_observed_date + timedelta(days=1)).isoformat()} to {(forecast_start_date - timedelta(days=1)).isoformat()}"
        if gap_days > 0
        else None
    )
    stale_age_days = max(0, (today_utc - last_observed_date).days)
    is_stale_baseline = stale_age_days > 7

    if granularity == "hourly":
        # Historical: observed-year daily-average diurnal profile (00:00..23:00)
        historical = []
        for h in range(24):
            historical.append(
                {
                    "timestamp": f"{calendar_year} Profile {h:02d}:00",
                    "label": f"Avg {h:02d}:00",
                    "hour": h,
                    "actual": round(hourly_avg[h]),
                    "predicted": round(fitted_diurnal[h]),
                    "lower_bound": None,
                    "upper_bound": None,
                    "is_future": False,
                }
            )

        predictions = []
        for step in range(horizon):
            ts = forecast_start_dt + timedelta(hours=step)
            h = ts.hour
            factor = dow_factor[ts.weekday()]
            pred = max(0.0, fitted_diurnal[h] * factor)
            day_offset = step // 24
            ci_half = 1.96 * hourly_rmse * factor * math.sqrt(1.0 + 0.03 * day_offset)
            predictions.append(
                {
                    "timestamp": ts.isoformat(),
                    "label": ts.strftime("%b %d %H:%M"),
                    "day_name": PY_WEEKDAY_TO_NAME[ts.weekday()],
                    "hour": h,
                    "predicted": round(pred),
                    "lower_bound": max(0, round(pred - ci_half)),
                    "upper_bound": round(pred + ci_half),
                    "is_future": True,
                }
            )
    else:
        # Daily granularity:
        # Historical: exact observed-year aggregate calendar average per weekday (Sun..Sat)
        # Future: dynamic daily projections strictly after max(last_observed_date, today_utc)
        ordered_py_weekdays = [6, 0, 1, 2, 3, 4, 5]  # Sunday .. Saturday matching daily_demand.json
        historical = []
        for wd in ordered_py_weekdays:
            day_name = PY_WEEKDAY_TO_NAME[wd]
            historical.append(
                {
                    "timestamp": f"{calendar_year} Profile {day_name}",
                    "label": f"{calendar_year} {day_name[:3]}",
                    "day_name": day_name,
                    "actual": round(dow_daily_avg[wd]),
                    "predicted": round(sum(fitted_diurnal[h] * dow_factor[wd] for h in range(24))),
                    "lower_bound": None,
                    "upper_bound": None,
                    "is_future": False,
                }
            )

        # Heuristic daily error band propagated from hourly holdout RMSE under an independence assumption
        daily_rmse_est = math.sqrt(24.0) * hourly_rmse
        predictions = []
        for step in range(horizon):
            target_d = forecast_start_date + timedelta(days=step)
            factor = dow_factor[target_d.weekday()]
            pred_daily = sum(max(0.0, fitted_diurnal[h] * factor) for h in range(24))
            ci_half = 1.96 * daily_rmse_est * factor * math.sqrt(1.0 + 0.02 * step)
            predictions.append(
                {
                    "timestamp": target_d.isoformat(),
                    "label": target_d.strftime("%b %d (%a)"),
                    "day_name": PY_WEEKDAY_TO_NAME[target_d.weekday()],
                    "predicted": round(pred_daily),
                    "lower_bound": max(0, round(pred_daily - ci_half)),
                    "upper_bound": round(pred_daily + ci_half),
                    "is_future": True,
                }
            )

    combined_series = [
        {
            "time": item["label"],
            "timestamp": item["timestamp"],
            "actual": item["actual"],
            "predicted": item["predicted"],
            "lowerBound": item["lower_bound"],
            "upperBound": item["upper_bound"],
            "isFuture": False,
        }
        for item in historical
    ] + [
        {
            "time": item["label"],
            "timestamp": item["timestamp"],
            "actual": None,
            "predicted": item["predicted"],
            "lowerBound": item["lower_bound"],
            "upperBound": item["upper_bound"],
            "isFuture": True,
        }
        for item in predictions
    ]

    uncertainty_assumptions = (
        "Heuristic uncertainty bands only—not statistically validated prediction intervals. "
        "Hourly bounds scale the 8-hour diurnal holdout RMSE (1.96 * hourly_rmse * dow_factor * sqrt(1 + 0.03 * day_offset)); "
        "daily bounds additionally assume independent hourly errors (sqrt(24) * hourly_rmse) and exclude 2026 trend variance."
    )

    metadata = {
        "model_name": "Damped Holt + Diurnal Fourier-Ridge & 2025 Day-of-Week Seasonal Model",
        "baseline_name": "Naive Lag-1 Persistence (8-Hour Hourly-Profile Holdout)",
        "dataset": overview.get("dataset", "NYC TLC HVFHV"),
        "period": period_str,
        "historical_coverage_period": period_str,
        "historical_granularity": "Aggregate profiles (24-hour diurnal & 7-day weekday averages; not a chronological daily time series)",
        "total_trips": int(overview.get("total_trips", 0)),
        "calendar_days_observed": total_days,
        "granularity": granularity,
        "granularity_mode": "aggregated_2025_diurnal_and_weekday_profiles",
        "horizon": horizon,
        "horizon_unit": "hours" if granularity == "hourly" else "days",
        "last_observed": last_observed_date.isoformat(),
        "forecast_start": predictions[0]["timestamp"],
        "forecast_generated_at": now_utc.isoformat(),
        "forecast_generated_date": today_utc.isoformat(),
        "is_stale_baseline_data": is_stale_baseline,
        "stale_data_age_days": stale_age_days,
        "stale_data_disclosure": (
            f"Historical data covers {period_str} (ending {last_observed_date.isoformat()}, {stale_age_days} days before {today_utc.isoformat()}). "
            "This forecast projects stale 2025 aggregate diurnal and day-of-week profiles forward and does NOT learn 2026 demand trends."
            if is_stale_baseline
            else None
        ),
        "unobserved_gap_days": gap_days,
        "unobserved_gap_period": gap_period,
        "gap_disclosure": (
            f"{gap_days} unobserved day(s) ({gap_period}) separate {last_observed_date.isoformat()} from forecast start; no intervening data is treated as observed."
            if gap_days > 0
            else None
        ),
        "uncertainty_band_label": "Heuristic Error Band (±1.96σ Scaled — Not Statistically Validated)",
        "uncertainty_band_assumptions": uncertainty_assumptions,
        "limitations": [
            f"Historical data covers {period_str} only (no 2026 trip observations); forecasts project stale 2025 aggregate profiles and do not learn 2026 demand trends.",
            "Exported analytics provide 24-hour diurnal and 7-day-of-week aggregate profiles rather than a complete chronological daily (YYYY-MM-DD) or hourly time series.",
            "Evaluation metrics reflect an 8-hour hourly-profile holdout (16:00-23:00), not a multi-day chronological forecast test.",
            uncertainty_assumptions,
            "Exporting daily_timeseries.json or hourly_timeseries.json from Spark/HDFS will automatically enable full multi-day lag & calendar Ridge regression evaluation.",
        ],
    }

    _validate_forecast_consistency(metadata, predictions, last_observed_date, now_utc, granularity)

    return {
        "metadata": metadata,
        "evaluation": {
            "evaluation_type": "hourly_profile_walk_forward_holdout",
            "is_multi_day_chronological_evaluation": False,
            "evaluation_scope_note": (
                "8-hour hourly-profile holdout (16:00-23:00) on the 2025 daily-average diurnal curve, "
                "after validation tuning on 08:00-15:00. This is NOT a multi-day chronological forecast evaluation."
            ),
            "train_and_val_hours": "00:00-15:00 (tuning on 08:00-15:00)",
            "evaluation_period": "16:00-23:00 (8-hour hourly-profile holdout, not multi-day)",
            "validation_period": "08:00-15:00",
            "selected_params": {
                "holt_alpha": best_cfg[0],
                "holt_beta": best_cfg[1],
                "holt_phi": best_cfg[2],
                "fourier_harmonics": 3,
                "fourier_ridge_alpha": 0.5,
            },
            "model": holt_metrics,
            "baseline": naive_metrics,
            "diurnal_profile_fit": {
                **diurnal_fit_metrics,
                "is_in_sample": True,
                "label": "In-Sample Profile Fit (Not Independent Test Performance)",
                "note": "Computed in-sample across all 24 hours of the 2025 diurnal profile used to fit the 3-harmonic Fourier-Ridge curve.",
            },
            "rmse_improvement_pct": rmse_improvement,
            "holdout_details": [
                {
                    "label": f"{16 + i:02d}:00",
                    "actual": round(test_actuals[i]),
                    "predicted": round(test_preds[i]),
                    "baseline": round(naive_preds[i]),
                }
                for i in range(len(test_actuals))
            ],
        },
        "historical": historical,
        "predictions": predictions,
        "combined_series": combined_series,
        "summary": _build_summary(predictions, granularity),
    }


def generate_forecast_response(
    analytics_dir: Path,
    granularity: str = "daily",
    horizon: int | None = None,
) -> dict[str, Any]:
    """Generate future demand forecast, historical series, and holdout evaluation."""
    gran = granularity.lower().strip()
    if gran not in ("daily", "hourly"):
        raise ValueError("granularity must be 'daily' or 'hourly'.")

    if horizon is None:
        horizon = DEFAULT_HORIZON_DAYS if gran == "daily" else DEFAULT_HORIZON_HOURS

    allowed = ALLOWED_DAILY_HORIZONS if gran == "daily" else ALLOWED_HOURLY_HORIZONS
    if horizon not in allowed:
        raise ValueError(
            f"Unsupported horizon {horizon} for {gran} granularity. Allowed values: {allowed}"
        )

    daily_ts_path = analytics_dir / "daily_timeseries.json"
    if gran == "daily" and daily_ts_path.exists():
        daily_ts = _read_json(daily_ts_path)
        overview = _read_json(analytics_dir / "overview.json")
        return _forecast_from_chronological_daily(daily_ts, overview, horizon)

    return _forecast_from_2025_aggregates(analytics_dir, gran, horizon)


def get_forecast_metrics(analytics_dir: Path) -> dict[str, Any]:
    """Return model metadata and chronological evaluation metrics."""
    result = generate_forecast_response(
        analytics_dir=analytics_dir,
        granularity="daily",
        horizon=DEFAULT_HORIZON_DAYS,
    )
    return {
        "metadata": result["metadata"],
        "evaluation": result["evaluation"],
    }
