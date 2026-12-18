"""Unit & integration tests for WinterSignal dataset, training artifacts, and ML inference."""

import json
from pathlib import Path
import numpy as np
import pandas as pd
from fastapi.testclient import TestClient

from backend.main import app
from backend.train_risk_model import (
    CATEGORY_MAPS,
    FEATURE_ORDER,
    classify_risk_level,
    encode_features,
)

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DATA_PATH = PROJECT_ROOT / "data" / "winterchain_training_data.csv"
META_PATH = PROJECT_ROOT / "backend" / "wintersignal_meta.json"
MODEL_PATH = PROJECT_ROOT / "backend" / "wintersignal_model.json"


def test_dataset_integrity_and_relationships() -> None:
    assert DATA_PATH.exists(), "Synthetic dataset CSV must exist"
    df = pd.read_csv(DATA_PATH)
    assert len(df) == 15000
    assert df.isna().sum().sum() == 0
    assert df.duplicated().sum() == 0
    assert df["timestamp"].is_monotonic_increasing

    required_cols = set(FEATURE_ORDER) | {"timestamp", "forecast_demand", "shortage_gap", "risk_level"}
    assert required_cols.issubset(df.columns)

    # Mathematical consistency of shortage_gap
    expected_gap = np.round(np.maximum(0.0, df["forecast_demand"] - df["available_stock"]), 2)
    assert np.allclose(df["shortage_gap"], expected_gap, atol=1e-6)

    # Meaningful winter demand relationships
    corr = df[["cold_severity", "temperature_c", "route_disruption_active", "base_demand", "forecast_demand"]].corr()
    assert corr.loc["cold_severity", "forecast_demand"] > 0.35
    assert corr.loc["temperature_c", "forecast_demand"] < -0.35
    assert corr.loc["base_demand", "forecast_demand"] > 0.70


def test_chronological_split_has_zero_timestamp_leakage() -> None:
    assert META_PATH.exists() and MODEL_PATH.exists()
    with open(META_PATH, "r", encoding="utf-8") as f:
        meta = json.load(f)

    split = meta["split"]
    assert split["total_rows"] == 15000
    assert split["train_rows"] + split["val_rows"] + split["test_rows"] == 15000
    assert split["train_end_ts"] < split["val_start_ts"]
    assert split["val_end_ts"] < split["test_start_ts"]
    assert meta["test_metrics"]["xgboost"]["rmse"] < meta["test_metrics"]["baseline"]["rmse"]
    assert meta["risk_classification_test_metrics"]["macro_f1"] > 0.85


def test_feature_encoding_and_unknown_category_error() -> None:
    valid_df = pd.DataFrame(
        [
            {
                "location_id": "Town A",
                "product_id": "heating_oil",
                "cold_severity": 0.6,
                "fog_density": 0.4,
                "temperature_c": -15.0,
                "available_stock": 120.0,
                "base_demand": 210.0,
                "lead_time_hours": 12.0,
                "route_disruption_active": 1,
                "day_of_week": 2,
                "is_weekend": 0,
            }
        ]
    )
    X = encode_features(valid_df)
    assert X.shape == (1, len(FEATURE_ORDER))
    assert X[0, 0] == CATEGORY_MAPS["location_id"]["Town A"]
    assert X[0, 1] == CATEGORY_MAPS["product_id"]["heating_oil"]

    bad_df = valid_df.copy()
    bad_df["location_id"] = "Unknown Town"
    try:
        encode_features(bad_df)
        assert False, "Expected ValueError for unknown location_id"
    except ValueError:
        pass


def test_risk_inference_edge_cases_and_validation() -> None:
    with TestClient(app) as client:
        # 1. Normal vs severe cold snap monotonicity
        base_item = {
            "location_id": "Town A",
            "product_id": "heating_oil",
            "available_stock": 150.0,
            "base_demand": 210.0,
            "lead_time_hours": 10.0,
        }
        normal_res = client.post(
            "/risk/estimate",
            json={
                "cold_severity": 0.2,
                "fog_density": 0.1,
                "temperature_c": 2.0,
                "route_disruption_active": False,
                "items": [base_item],
            },
        )
        assert normal_res.status_code == 200
        normal_data = normal_res.json()

        severe_res = client.post(
            "/risk/estimate",
            json={
                "cold_severity": 0.9,
                "fog_density": 0.85,
                "temperature_c": -25.0,
                "route_disruption_active": True,
                "items": [base_item],
            },
        )
        assert severe_res.status_code == 200
        severe_data = severe_res.json()

        assert (
            severe_data["estimates"][0]["forecast_demand"]
            > normal_data["estimates"][0]["forecast_demand"]
        )
        assert severe_data["explainability_method"] == "xgboost_treeshap"
        assert len(severe_data["estimates"][0]["feature_contributions"]) == len(FEATURE_ORDER)

        # 2. Zero inventory -> High risk
        zero_stock_res = client.post(
            "/risk/estimate",
            json={
                "cold_severity": 0.7,
                "fog_density": 0.5,
                "temperature_c": -18.0,
                "route_disruption_active": True,
                "items": [{**base_item, "available_stock": 0.0}],
            },
        )
        assert zero_stock_res.status_code == 200
        z_est = zero_stock_res.json()["estimates"][0]
        assert z_est["risk_level"] == "High"
        assert z_est["shortage_gap"] == z_est["forecast_demand"]

        # 3. Extreme valid values
        extreme_res = client.post(
            "/risk/estimate",
            json={
                "cold_severity": 1.0,
                "fog_density": 1.0,
                "temperature_c": -55.0,
                "route_disruption_active": True,
                "items": [{**base_item, "available_stock": 1.0, "base_demand": 5000.0, "lead_time_hours": 120.0}],
            },
        )
        assert extreme_res.status_code == 200
        assert np.isfinite(extreme_res.json()["estimates"][0]["forecast_demand"])

        # 4. Invalid inputs -> 422
        assert client.post("/risk/estimate", json={"cold_severity": 0.5, "items": []}).status_code == 422
        assert (
            client.post(
                "/risk/estimate",
                json={"cold_severity": 0.5, "items": [{"location_id": "Town A"}]},
            ).status_code
            == 422
        )
        assert (
            client.post(
                "/risk/estimate",
                json={
                    "cold_severity": "invalid",
                    "items": [base_item],
                },
            ).status_code
            == 422
        )
        assert (
            client.post(
                "/risk/estimate",
                json={
                    "cold_severity": 0.5,
                    "temperature_c": -999.0,
                    "items": [base_item],
                },
            ).status_code
            == 422
        )
        assert (
            client.post(
                "/risk/estimate",
                json={
                    "cold_severity": 0.5,
                    "items": [{**base_item, "location_id": "Atlantis"}],
                },
            ).status_code
            == 422
        )


def test_classify_risk_level_boundaries() -> None:
    assert classify_risk_level(100.0, 100.0) == "Low"
    assert classify_risk_level(100.0, 90.0) == "Medium"
    assert classify_risk_level(100.0, 50.0) == "High"
