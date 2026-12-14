"""CLI runner to execute chronological model evaluation and persist summary JSON."""

import json
from pathlib import Path

from backend.forecasting.forecaster import generate_forecast_response


def main() -> None:
    project_root = Path(__file__).resolve().parents[2]
    analytics_dir = project_root / "data" / "outputs" / "analytics"
    output_path = project_root / "backend" / "models" / "forecast_evaluation.json"
    output_path.parent.mkdir(parents=True, exist_ok=True)

    daily_result = generate_forecast_response(analytics_dir, granularity="daily", horizon=14)
    hourly_result = generate_forecast_response(analytics_dir, granularity="hourly", horizon=48)

    artifact = {
        "metadata": daily_result["metadata"],
        "evaluation": daily_result["evaluation"],
        "daily_summary_14d": daily_result["summary"],
        "hourly_summary_48h": hourly_result["summary"],
    }
    output_path.write_text(json.dumps(artifact, indent=2) + "\n", encoding="utf-8")

    ev = daily_result["evaluation"]
    print(f"Saved evaluation artifact: {output_path}")
    print(f"Dataset: {daily_result['metadata']['dataset']} ({daily_result['metadata']['period']})")
    print(f"Holdout Period: {ev['evaluation_period']}")
    print(f"Model: {ev['model']}")
    print(f"Baseline: {ev['baseline']}")
    print(f"RMSE Improvement: {ev['rmse_improvement_pct']}%")


if __name__ == "__main__":
    main()
