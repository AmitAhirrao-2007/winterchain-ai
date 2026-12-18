"""Train and validate WinterSignal XGBoost demand forecasting model.

Uses a strict chronological 70% / 15% / 15% split (no shuffling, zero leakage),
compares against the heuristic baseline, verifies cold_severity monotonicity,
and saves backend/wintersignal_model.json and backend/wintersignal_meta.json.
"""

import json
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    mean_absolute_error,
    mean_squared_error,
    precision_recall_fscore_support,
    r2_score,
)
import xgboost as xgb


FEATURE_ORDER = [
    "location_id",
    "product_id",
    "cold_severity",
    "fog_density",
    "temperature_c",
    "available_stock",
    "base_demand",
    "lead_time_hours",
    "route_disruption_active",
    "day_of_week",
    "is_weekend",
]

CATEGORY_MAPS = {
    "location_id": {
        "Town A": 0,
        "Town B": 1,
        "Town C": 2,
    },
    "product_id": {
        "thermal_blankets": 0,
        "heating_oil": 1,
        "winter_rations": 2,
        "medicine_kits": 3,
    },
}


RISK_LABELS = ["Low", "Medium", "High"]


def compute_metrics(y_true: np.ndarray, y_pred: np.ndarray) -> dict[str, float]:
    """Compute MAE, RMSE, and R2 regression metrics."""
    mae = float(mean_absolute_error(y_true, y_pred))
    rmse = float(np.sqrt(mean_squared_error(y_true, y_pred)))
    r2 = float(r2_score(y_true, y_pred))
    return {"mae": round(mae, 4), "rmse": round(rmse, 4), "r2": round(r2, 4)}


def classify_risk_level(forecast_demand: float, available_stock: float) -> str:
    """Derive Low / Medium / High stockout risk level from shortage gap ratio."""
    shortage_gap = max(0.0, forecast_demand - available_stock)
    if shortage_gap <= 0.0:
        return "Low"
    shortage_ratio = shortage_gap / max(forecast_demand, 1.0)
    if shortage_ratio <= 0.22:
        return "Medium"
    return "High"


def compute_classification_metrics(
    y_true_labels: list[str], y_pred_labels: list[str]
) -> dict[str, object]:
    """Compute precision, recall, F1-score, accuracy, and confusion matrix."""
    precision, recall, f1, support = precision_recall_fscore_support(
        y_true_labels, y_pred_labels, labels=RISK_LABELS, zero_division=0
    )
    macro_p, macro_r, macro_f1, _ = precision_recall_fscore_support(
        y_true_labels, y_pred_labels, average="macro", zero_division=0
    )
    weighted_p, weighted_r, weighted_f1, _ = precision_recall_fscore_support(
        y_true_labels, y_pred_labels, average="weighted", zero_division=0
    )
    cm = confusion_matrix(y_true_labels, y_pred_labels, labels=RISK_LABELS)
    return {
        "labels": RISK_LABELS,
        "accuracy": round(float(accuracy_score(y_true_labels, y_pred_labels)), 4),
        "macro_precision": round(float(macro_p), 4),
        "macro_recall": round(float(macro_r), 4),
        "macro_f1": round(float(macro_f1), 4),
        "weighted_f1": round(float(weighted_f1), 4),
        "per_class": {
            label: {
                "precision": round(float(p), 4),
                "recall": round(float(r), 4),
                "f1": round(float(f), 4),
                "support": int(s),
            }
            for label, p, r, f, s in zip(RISK_LABELS, precision, recall, f1, support)
        },
        "confusion_matrix": cm.tolist(),
    }


def compute_treeshap_summary(
    model: xgb.XGBRegressor, X_test: np.ndarray, test_preds: np.ndarray
) -> dict[str, float]:
    """Compute mean absolute TreeSHAP contribution per feature on holdout test set."""
    booster = model.get_booster()
    contribs = booster.predict(
        xgb.DMatrix(X_test),
        pred_contribs=True,
        iteration_range=(0, int(model.best_iteration) + 1),
    )
    max_diff = float(np.max(np.abs(contribs.sum(axis=1) - test_preds)))
    if max_diff > 1e-2:
        raise AssertionError(f"TreeSHAP additivity check failed: max_diff={max_diff}")
    mean_abs_shap = np.mean(np.abs(contribs[:, :-1]), axis=0)
    return {
        feat: round(float(val), 4)
        for feat, val in sorted(
            zip(FEATURE_ORDER, mean_abs_shap), key=lambda kv: kv[1], reverse=True
        )
    }


def encode_features(df: pd.DataFrame) -> np.ndarray:
    """Encode categorical columns and extract features in canonical order."""
    encoded = df[FEATURE_ORDER].copy()
    encoded["location_id"] = encoded["location_id"].map(CATEGORY_MAPS["location_id"])
    encoded["product_id"] = encoded["product_id"].map(CATEGORY_MAPS["product_id"])
    if encoded["location_id"].isna().any() or encoded["product_id"].isna().any():
        raise ValueError("Encountered unknown location_id or product_id during encoding.")
    return encoded.astype(float).to_numpy()


def heuristic_baseline(df: pd.DataFrame) -> np.ndarray:
    """Compute heuristic baseline: base_demand * (1 + 0.3 * cold_severity)."""
    return (df["base_demand"] * (1.0 + 0.3 * df["cold_severity"])).to_numpy(dtype=float)


def run_monotonicity_sanity_check(model: xgb.XGBRegressor) -> dict[str, float]:
    """Verify increasing cold_severity (0.0 -> 0.5 -> 0.9) increases forecast_demand."""
    severities = [0.0, 0.5, 0.9]
    sample_rows = pd.DataFrame(
        [
            {
                "location_id": "Town A",
                "product_id": "heating_oil",
                "cold_severity": s,
                "fog_density": 0.45,
                "temperature_c": -12.0,
                "available_stock": 180.0,
                "base_demand": 210.0,
                "lead_time_hours": 12.0,
                "route_disruption_active": 0,
                "day_of_week": 2,
                "is_weekend": 0,
            }
            for s in severities
        ]
    )
    preds = model.predict(encode_features(sample_rows))
    results = {f"{s:.1f}": round(float(p), 2) for s, p in zip(severities, preds)}

    print("\n=== Cold-Severity Monotonicity Sanity Check (Town A / heating_oil) ===")
    for s, p in zip(severities, preds):
        print(f"  cold_severity={s:.1f} -> forecast_demand={p:.2f}")

    if not (preds[0] < preds[1] < preds[2]):
        raise AssertionError(
            f"Monotonicity check failed: expected strictly increasing predictions, got {results}"
        )
    print("  PASS: forecast_demand strictly increases from 0.0 -> 0.5 -> 0.9")
    return results


def main() -> None:
    backend_dir = Path(__file__).resolve().parent
    project_root = backend_dir.parent
    data_path = project_root / "data" / "winterchain_training_data.csv"

    if not data_path.exists():
        raise FileNotFoundError(f"Training dataset not found at {data_path}")

    df = pd.read_csv(data_path)
    n = len(df)
    if "timestamp" in df.columns:
        assert df["timestamp"].is_monotonic_increasing, "Dataset must be chronologically ordered."
        unique_ts = df["timestamp"].drop_duplicates().reset_index(drop=True)
        n_ts = len(unique_ts)
        train_ts_cutoff = unique_ts.iloc[int(0.70 * n_ts) - 1]
        val_ts_cutoff = unique_ts.iloc[int(0.85 * n_ts) - 1]
        train_df = df[df["timestamp"] <= train_ts_cutoff].reset_index(drop=True)
        val_df = df[(df["timestamp"] > train_ts_cutoff) & (df["timestamp"] <= val_ts_cutoff)].reset_index(drop=True)
        test_df = df[df["timestamp"] > val_ts_cutoff].reset_index(drop=True)
        assert train_df["timestamp"].max() < val_df["timestamp"].min()
        assert val_df["timestamp"].max() < test_df["timestamp"].min()
    else:
        train_end = int(0.70 * n)
        val_end = int(0.85 * n)
        train_df = df.iloc[:train_end].reset_index(drop=True)
        val_df = df.iloc[train_end:val_end].reset_index(drop=True)
        test_df = df.iloc[val_end:].reset_index(drop=True)

    train_end = len(train_df)
    val_end = len(train_df) + len(val_df)

    X_train = encode_features(train_df)
    y_train = train_df["forecast_demand"].to_numpy(dtype=float)

    X_val = encode_features(val_df)
    y_val = val_df["forecast_demand"].to_numpy(dtype=float)

    X_test = encode_features(test_df)
    y_test = test_df["forecast_demand"].to_numpy(dtype=float)

    # Monotonic constraint (+1) on cold_severity (index 2) and base_demand (index 6)
    monotone_constraints = tuple(
        1 if col in ("cold_severity", "base_demand") else 0 for col in FEATURE_ORDER
    )

    model = xgb.XGBRegressor(
        n_estimators=1000,
        learning_rate=0.05,
        max_depth=5,
        subsample=0.85,
        colsample_bytree=0.85,
        reg_lambda=1.5,
        monotone_constraints=monotone_constraints,
        early_stopping_rounds=50,
        eval_metric="rmse",
        random_state=42,
        n_jobs=4,
    )

    model.fit(
        X_train,
        y_train,
        eval_set=[(X_val, y_val)],
        verbose=False,
    )

    val_preds = model.predict(X_val)
    test_preds = model.predict(X_test)
    baseline_test_preds = heuristic_baseline(test_df)

    val_metrics = compute_metrics(y_val, val_preds)
    xgb_test_metrics = compute_metrics(y_test, test_preds)
    baseline_test_metrics = compute_metrics(y_test, baseline_test_preds)

    # Derive stockout-risk classification metrics on holdout test set
    y_true_risk = test_df["risk_level"].astype(str).tolist()
    y_pred_risk = [
        classify_risk_level(max(1.0, float(pred)), float(stock))
        for pred, stock in zip(test_preds, test_df["available_stock"])
    ]
    risk_classification_metrics = compute_classification_metrics(y_true_risk, y_pred_risk)
    treeshap_importance = compute_treeshap_summary(model, X_test, test_preds)

    uncertainty_std = float(np.std(y_val - val_preds, ddof=1))

    print("=== WinterSignal Chronological Split (Zero Timestamp Overlap) ===")
    print(f"Train rows : {len(train_df):,} (0 .. {train_end - 1})")
    print(f"Val rows   : {len(val_df):,} ({train_end} .. {val_end - 1})")
    print(f"Test rows  : {len(test_df):,} ({val_end} .. {n - 1})")
    print(f"Best tree  : {model.best_iteration}")

    print("\n=== Holdout Test Set Evaluation (Baseline vs. XGBoost) ===")
    print(
        f"Heuristic Baseline -> MAE: {baseline_test_metrics['mae']:.4f}, "
        f"RMSE: {baseline_test_metrics['rmse']:.4f}, R2: {baseline_test_metrics['r2']:.4f}"
    )
    print(
        f"WinterSignal XGB   -> MAE: {xgb_test_metrics['mae']:.4f}, "
        f"RMSE: {xgb_test_metrics['rmse']:.4f}, R2: {xgb_test_metrics['r2']:.4f}"
    )
    print(
        f"Risk Class (Holdout) -> Accuracy: {risk_classification_metrics['accuracy']:.4f}, "
        f"Macro F1: {risk_classification_metrics['macro_f1']:.4f}, "
        f"Weighted F1: {risk_classification_metrics['weighted_f1']:.4f}"
    )

    if xgb_test_metrics["rmse"] >= baseline_test_metrics["rmse"]:
        raise AssertionError("XGBoost failed to outperform heuristic baseline on holdout RMSE.")

    monotonicity_check = run_monotonicity_sanity_check(model)

    model_path = backend_dir / "wintersignal_model.json"
    meta_path = backend_dir / "wintersignal_meta.json"

    model.save_model(model_path)

    meta = {
        "model_version": "wintersignal-xgb-v1",
        "data_source": "synthetic_demo",
        "feature_order": FEATURE_ORDER,
        "category_maps": CATEGORY_MAPS,
        "split": {
            "method": "chronological_70_15_15_by_timestamp",
            "total_rows": n,
            "train_rows": len(train_df),
            "val_rows": len(val_df),
            "test_rows": len(test_df),
            "train_end_ts": str(train_df["timestamp"].max()) if "timestamp" in train_df.columns else None,
            "val_start_ts": str(val_df["timestamp"].min()) if "timestamp" in val_df.columns else None,
            "val_end_ts": str(val_df["timestamp"].max()) if "timestamp" in val_df.columns else None,
            "test_start_ts": str(test_df["timestamp"].min()) if "timestamp" in test_df.columns else None,
        },
        "best_iteration": int(model.best_iteration),
        "uncertainty_std": round(uncertainty_std, 4),
        "val_metrics": {
            "xgboost": val_metrics,
        },
        "test_metrics": {
            "baseline": baseline_test_metrics,
            "xgboost": xgb_test_metrics,
        },
        "risk_classification_test_metrics": risk_classification_metrics,
        "treeshap_mean_abs_importance": treeshap_importance,
        "monotonicity_check": monotonicity_check,
        "risk_thresholds": {
            "medium_shortage_ratio_gt": 0.0,
            "high_shortage_ratio_gt": 0.22,
        },
    }

    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)

    print(f"\nSaved model -> {model_path}")
    print(f"Saved meta  -> {meta_path}")


if __name__ == "__main__":
    main()
