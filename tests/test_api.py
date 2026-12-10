import os
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi.testclient import TestClient

from backend.api.main import app

FIXTURES_DIR = Path(__file__).resolve().parent / "fixtures" / "analytics"


def test_health_and_root():
    client = TestClient(app)
    root = client.get("/")
    assert root.status_code == 200
    assert root.json()["message"] == "Urban Mobility Intelligence API is running"

    for path in ("/health", "/api/health"):
        res = client.get(path)
        assert res.status_code == 200
        assert res.json()["status"] == "healthy"


def test_missing_analytics_returns_404():
    client = TestClient(app)
    with TemporaryDirectory() as empty_dir:
        prev = os.environ.get("UMI_ANALYTICS_DIR")
        os.environ["UMI_ANALYTICS_DIR"] = empty_dir
        try:
            res = client.get("/api/overview")
            assert res.status_code == 404
            assert "Analytics file not found" in res.json()["detail"]
        finally:
            if prev is None:
                os.environ.pop("UMI_ANALYTICS_DIR", None)
            else:
                os.environ["UMI_ANALYTICS_DIR"] = prev


def test_all_13_analytics_endpoints_and_cors():
    client = TestClient(app)
    prev = os.environ.get("UMI_ANALYTICS_DIR")
    os.environ["UMI_ANALYTICS_DIR"] = str(FIXTURES_DIR)
    try:
        endpoints = {
            "/api/overview": dict,
            "/api/demand/hourly": list,
            "/api/demand/daily": list,
            "/api/demand/boroughs": list,
            "/api/demand/top-zones": list,
            "/api/mobility/top-routes": list,
            "/api/mobility/interzone-routes": list,
            "/api/behaviour/summary": list,
            "/api/behaviour/by-borough": list,
            "/api/behaviour/duration-by-hour": list,
            "/api/demand/cross-borough": dict,
            "/api/demand/weekday-weekend": list,
            "/api/anomalies/summary": dict,
        }

        for path, expected_type in endpoints.items():
            res = client.get(path, headers={"Origin": "http://localhost:3000"})
            assert res.status_code == 200, f"{path} returned {res.status_code}: {res.text}"
            assert res.headers.get("access-control-allow-origin") == "http://localhost:3000"
            payload = res.json()
            assert isinstance(payload, expected_type), f"{path} expected {expected_type}, got {type(payload)}"

        preflight = client.options(
            "/api/overview",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert preflight.status_code == 200
        assert preflight.headers.get("access-control-allow-origin") == "http://localhost:5173"
    finally:
        if prev is None:
            os.environ.pop("UMI_ANALYTICS_DIR", None)
        else:
            os.environ["UMI_ANALYTICS_DIR"] = prev


if __name__ == "__main__":
    test_health_and_root()
    test_missing_analytics_returns_404()
    test_all_13_analytics_endpoints_and_cors()
    print("All backend API tests passed!")
