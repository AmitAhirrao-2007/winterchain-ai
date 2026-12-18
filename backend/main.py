"""Unified FastAPI backend for WinterChain (WinterSignal + WinterFlow + AWS)."""

from contextlib import asynccontextmanager
import json
import logging
import math
import os
from pathlib import Path
import re
from typing import Any, Literal, Optional, Union

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
import numpy as np
from pydantic import BaseModel, Field, field_validator, model_validator
import xgboost as xgb

try:
    from .aws_integration import (
        get_aws_status,
        publish_threshold_alert,
        upload_scenario_snapshot,
    )
    from .winterflow_optimizer import (
        PRIORITY_WEIGHTS,
        DemandSpec,
        RouteSpec,
        VehicleSpec,
        WarehouseSpec,
        solve_winterflow,
    )
except ImportError:
    from aws_integration import (
        get_aws_status,
        publish_threshold_alert,
        upload_scenario_snapshot,
    )
    from winterflow_optimizer import (
        PRIORITY_WEIGHTS,
        DemandSpec,
        RouteSpec,
        VehicleSpec,
        WarehouseSpec,
        solve_winterflow,
    )


logging.basicConfig(
    level=os.environ.get("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger("winterchain.api")

BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BACKEND_DIR.parent
SCENARIOS_DIR = PROJECT_ROOT / "data" / "scenarios"
MODEL_PATH = BACKEND_DIR / "wintersignal_model.json"
META_PATH = BACKEND_DIR / "wintersignal_meta.json"

SCENARIO_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]+$")
RISK_ORDER = {"Low": 0, "Medium": 1, "High": 2}

FEATURE_LABELS: dict[str, str] = {
    "location_id": "Town Location",
    "product_id": "Product Category",
    "cold_severity": "Cold Severity",
    "fog_density": "Fog Density",
    "temperature_c": "Temperature (°C)",
    "available_stock": "Local Available Stock",
    "base_demand": "Baseline Demand",
    "lead_time_hours": "Lead Time (h)",
    "route_disruption_active": "Route Disruption",
    "day_of_week": "Day of Week",
    "is_weekend": "Weekend Indicator",
}


def _check_finite(value: float, field_name: str) -> float:
    if not math.isfinite(value):
        raise ValueError(f"{field_name} must be a finite number.")
    return float(value)


class ModelRegistry:
    """Holds loaded WinterSignal XGBoost model and metadata."""

    def __init__(self) -> None:
        self.model: Optional[xgb.XGBRegressor] = None
        self.meta: dict[str, Any] = {}
        self.loaded: bool = False

    def load(self) -> None:
        if not MODEL_PATH.exists() or not META_PATH.exists():
            self.loaded = False
            logger.warning("WinterSignal model artifacts missing at %s", MODEL_PATH)
            return
        try:
            with open(META_PATH, "r", encoding="utf-8") as f:
                self.meta = json.load(f)
            regressor = xgb.XGBRegressor()
            regressor.load_model(MODEL_PATH)
            self.model = regressor
            self.loaded = True
            logger.info(
                "Loaded WinterSignal model (%s, best_iteration=%s)",
                self.meta.get("model_version"),
                self.meta.get("best_iteration"),
            )
        except (OSError, json.JSONDecodeError, ValueError) as exc:
            logger.warning("Failed to load WinterSignal model artifacts: %s", exc)
            self.model = None
            self.meta = {}
            self.loaded = False


registry = ModelRegistry()


def ensure_model_loaded() -> ModelRegistry:
    """Lazy-load model artifacts if not yet loaded."""
    if not registry.loaded:
        registry.load()
    if not registry.loaded or registry.model is None:
        raise HTTPException(
            status_code=503,
            detail="WinterSignal model artifacts not found. Run backend/train_risk_model.py first.",
        )
    return registry


def _detect_optimizer_engine() -> str:
    try:
        from ortools.linear_solver import pywraplp

        solver = pywraplp.Solver.CreateSolver("GLOP") or pywraplp.Solver.CreateSolver("HIGHS")
        if solver is not None:
            return "ortools_glop_lp"
    except (ImportError, OSError):
        pass
    return "scipy_highs_lp_fallback"


@asynccontextmanager
async def lifespan(_: FastAPI):
    registry.load()
    yield


app = FastAPI(
    title="WinterChain API (WinterSignal + WinterFlow)",
    version="1.1.0",
    description="Explainable demand & stockout-risk forecasting (WinterSignal) and constrained supply optimization (WinterFlow).",
    lifespan=lifespan,
)

def _build_cors_origins() -> list[str]:
    """Build CORS origins supporting local dev, CORS_ORIGINS, and FRONTEND_ORIGIN."""
    raw_cors = os.environ.get("CORS_ORIGINS", "").strip() or os.getenv("FRONTEND_ORIGIN", "").strip()
    if raw_cors == "*":
        return ["*"]
    origins = ["http://localhost:3000", "http://127.0.0.1:3000"]
    if raw_cors:
        for origin in raw_cors.split(","):
            cleaned = origin.strip().rstrip("/")
            if cleaned and cleaned not in origins:
                origins.append(cleaned)
    return origins


app.add_middleware(
    CORSMiddleware,
    allow_origins=_build_cors_origins(),
    allow_origin_regex=r"https://.*\.amplifyapp\.com",
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Pydantic Schemas
# ---------------------------------------------------------------------------


class HealthResponse(BaseModel):
    status: str
    model_loaded: bool
    model_version: str
    data_source: str = "synthetic_demo"
    optimizer_engine: str = "ortools_glop_lp"
    aws_sns_ready: bool = False
    aws_s3_ready: bool = False


class RiskItemInput(BaseModel):
    location_id: str = Field(..., min_length=1)
    product_id: str = Field("heating_oil", min_length=1)
    available_stock: float = Field(..., ge=0.0, le=1_000_000.0)
    base_demand: float = Field(..., gt=0.0, le=1_000_000.0)
    lead_time_hours: float = Field(12.0, ge=0.0, le=720.0)
    cold_severity: Optional[float] = Field(None, ge=0.0, le=1.0)
    fog_density: Optional[float] = Field(None, ge=0.0, le=1.0)
    temperature_c: Optional[float] = Field(None, ge=-60.0, le=50.0)
    route_disruption_active: Optional[Union[bool, int]] = None
    day_of_week: Optional[int] = Field(None, ge=0, le=6)
    is_weekend: Optional[Union[bool, int]] = None

    @field_validator(
        "available_stock",
        "base_demand",
        "lead_time_hours",
        "cold_severity",
        "fog_density",
        "temperature_c",
    )
    @classmethod
    def validate_finite_floats(cls, v: Optional[float], info: Any) -> Optional[float]:
        if v is None:
            return None
        return _check_finite(v, info.field_name)


class RiskEstimateRequest(BaseModel):
    cold_severity: float = Field(0.5, ge=0.0, le=1.0)
    fog_density: float = Field(0.4, ge=0.0, le=1.0)
    temperature_c: float = Field(-12.0, ge=-60.0, le=50.0)
    route_disruption_active: Union[bool, int] = False
    day_of_week: int = Field(2, ge=0, le=6)
    is_weekend: Optional[Union[bool, int]] = None
    items: list[RiskItemInput] = Field(..., min_length=1)

    @field_validator("cold_severity", "fog_density", "temperature_c")
    @classmethod
    def validate_finite_floats(cls, v: float, info: Any) -> float:
        return _check_finite(v, info.field_name)

    @model_validator(mode="before")
    @classmethod
    def normalize_payload(cls, data: Any) -> Any:
        """Support single-item dicts, `locations` alias, or standard `items` batch."""
        if not isinstance(data, dict):
            return data
        payload = dict(data)
        if "items" not in payload:
            if "locations" in payload and isinstance(payload["locations"], list):
                payload["items"] = payload.pop("locations")
            elif "location_id" in payload:
                item_keys = {
                    "location_id",
                    "product_id",
                    "available_stock",
                    "base_demand",
                    "lead_time_hours",
                    "cold_severity",
                    "fog_density",
                    "temperature_c",
                    "route_disruption_active",
                    "day_of_week",
                    "is_weekend",
                }
                single_item = {k: payload[k] for k in item_keys if k in payload}
                payload["items"] = [single_item]
        return payload


class FeatureContribution(BaseModel):
    feature: str
    label: str
    feature_value: float
    shap_value: float
    direction: Literal["increases_demand", "decreases_demand", "neutral"]


class RiskEstimateItemResponse(BaseModel):
    location_id: str
    product_id: str
    forecast_demand: float
    available_stock: float
    shortage_gap: float
    risk_score: float
    risk_level: Literal["Low", "Medium", "High"]
    main_factors: list[str]
    feature_contributions: list[FeatureContribution] = Field(default_factory=list)


class RiskEstimateSummary(BaseModel):
    locations_evaluated: int
    total_forecast_demand: float
    total_available_stock: float
    total_shortage_gap: float
    highest_risk_level: Literal["Low", "Medium", "High"]


class RiskEstimateResponse(BaseModel):
    data_source: str = "synthetic_demo"
    model_version: str
    uncertainty_std: float
    explainability_method: str = "xgboost_treeshap"
    estimates: list[RiskEstimateItemResponse]
    summary: RiskEstimateSummary


class DemandEstimateInput(BaseModel):
    location_id: str = Field(..., min_length=1)
    product_id: str = Field(..., min_length=1)
    forecast_demand: float = Field(..., ge=0.0, le=1_000_000.0)
    available_stock: float = Field(0.0, ge=0.0, le=1_000_000.0)
    shortage_gap: Optional[float] = Field(None, ge=0.0, le=1_000_000.0)
    priority: Literal["High", "Medium", "Low"] = "Medium"
    priority_weight: Optional[float] = Field(None, gt=0.0, le=100.0)

    @field_validator("forecast_demand", "available_stock", "shortage_gap", "priority_weight")
    @classmethod
    def validate_finite(cls, v: Optional[float], info: Any) -> Optional[float]:
        if v is None:
            return None
        return _check_finite(v, info.field_name)


class WarehouseInput(BaseModel):
    warehouse_id: str = Field(..., min_length=1)
    available_stock: dict[str, float]
    dispatch_cost_per_unit: float = Field(2.5, ge=0.0, le=10_000.0)

    @field_validator("dispatch_cost_per_unit")
    @classmethod
    def validate_cost(cls, v: float) -> float:
        return _check_finite(v, "dispatch_cost_per_unit")

    @field_validator("available_stock")
    @classmethod
    def validate_stock_map(cls, stock_map: dict[str, float]) -> dict[str, float]:
        for prod, qty in stock_map.items():
            _check_finite(qty, f"available_stock[{prod}]")
            if qty < 0.0:
                raise ValueError(f"Warehouse stock for '{prod}' cannot be negative ({qty}).")
        return stock_map


class VehicleInput(BaseModel):
    vehicle_id: str = Field(..., min_length=1)
    home_warehouse: str = Field(..., min_length=1)
    effective_capacity: float = Field(..., ge=0.0, le=1_000_000.0)
    winter_equipped: bool = True

    @field_validator("effective_capacity")
    @classmethod
    def validate_cap(cls, v: float) -> float:
        return _check_finite(v, "effective_capacity")


class RouteInput(BaseModel):
    warehouse_id: str = Field(..., min_length=1)
    location_id: str = Field(..., min_length=1)
    cost_per_unit: float = Field(..., ge=0.0, le=10_000.0)
    travel_time_hours: float = Field(..., ge=0.0, le=720.0)
    disrupted: bool = False
    available: bool = True

    @field_validator("cost_per_unit", "travel_time_hours")
    @classmethod
    def validate_route_nums(cls, v: float, info: Any) -> float:
        return _check_finite(v, info.field_name)


class RouteConstraintsInput(BaseModel):
    max_route_hours: float = Field(8.0, gt=0.0, le=720.0)
    avoid_disrupted_routes_without_winter_gear: bool = True
    vehicle_capacity_factor: float = Field(1.0, ge=0.0, le=1.0)
    disrupted_routes: list[str] = Field(default_factory=list)
    min_priority_fulfillment_ratio: Optional[dict[str, float]] = None

    @field_validator("max_route_hours", "vehicle_capacity_factor")
    @classmethod
    def validate_nums(cls, v: float, info: Any) -> float:
        return _check_finite(v, info.field_name)


class OptimizePlanRequest(BaseModel):
    demand_estimates: list[DemandEstimateInput] = Field(..., min_length=1)
    warehouses: list[WarehouseInput] = Field(..., min_length=1)
    vehicles: list[VehicleInput] = Field(default_factory=list)
    routes: list[RouteInput] = Field(default_factory=list)
    route_constraints: RouteConstraintsInput = Field(default_factory=RouteConstraintsInput)


class AllocationItem(BaseModel):
    warehouse_id: str
    location_id: str
    product_id: str
    allocated_units: float
    vehicle_id: Optional[str] = None
    estimated_cost: float


class VehicleUtilizationItem(BaseModel):
    vehicle_id: str
    home_warehouse: str
    allocated_units: float
    effective_capacity: float
    utilization_pct: float
    winter_equipped: bool


class ObjectiveBreakdown(BaseModel):
    weighted_unmet_penalty: float
    delivery_cost: float
    delivery_time_penalty: float
    service_imbalance_penalty: float


class OptimizePlanResponse(BaseModel):
    solver_status: str
    solver_engine: str
    proven_optimal: bool
    data_source: str = "synthetic_demo"
    allocations: list[AllocationItem]
    unmet_demand: dict[str, float]
    total_allocated_units: float
    total_estimated_cost: float
    total_transit_unit_hours: float
    weighted_unmet_demand: float
    demand_coverage_pct: float
    vehicles_used: list[str]
    vehicle_utilization: list[VehicleUtilizationItem]
    objective_value: float
    objective_weights: dict[str, float]
    objective_breakdown: ObjectiveBreakdown
    binding_constraints: list[str]
    notes: str


class AlertTestRequest(BaseModel):
    location_id: Optional[str] = None
    product_id: Optional[str] = None
    risk_level: Optional[Literal["Low", "Medium", "High"]] = None
    shortage_gap: Optional[float] = Field(None, ge=0.0)
    message: Optional[str] = None
    topic_arn: Optional[str] = None


class AlertTestResponse(BaseModel):
    status: str
    mode: str
    sns_configured: bool
    credentials_configured: bool
    message_id: Optional[str] = None
    timestamp: str
    message: str
    reason: Optional[str] = None
    data_source: str = "synthetic_demo"
    alert_payload: dict[str, Any] = Field(default_factory=dict)


class SnapshotUploadRequest(BaseModel):
    payload: Optional[dict[str, Any]] = None


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def classify_risk_and_score(
    forecast_demand: float,
    available_stock: float,
    uncertainty_std: float,
    cold_severity: float,
    route_disruption: int,
    thresholds: dict[str, float],
) -> tuple[float, float, Literal["Low", "Medium", "High"]]:
    """Derive shortage_gap, normalized risk_score [0, 1], and risk_level."""
    shortage_gap = round(max(0.0, forecast_demand - available_stock), 2)
    shortage_ratio = shortage_gap / max(forecast_demand, 1.0)
    high_thresh = float(thresholds.get("high_shortage_ratio_gt", 0.22))

    if shortage_gap <= 0.0:
        risk_level: Literal["Low", "Medium", "High"] = "Low"
        buffer_margin = (available_stock - forecast_demand) / max(uncertainty_std * 2.0, 1.0)
        risk_score = max(
            0.02,
            min(0.34, 0.28 * (1.0 - min(buffer_margin, 1.0)) + 0.06 * cold_severity),
        )
    elif shortage_ratio <= high_thresh:
        risk_level = "Medium"
        risk_score = min(
            0.69,
            0.35 + (shortage_ratio / max(high_thresh, 1e-6)) * 0.30 + 0.04 * route_disruption,
        )
    else:
        risk_level = "High"
        risk_score = min(
            1.0,
            0.70 + min((shortage_ratio - high_thresh) * 0.60, 0.25) + 0.05 * route_disruption,
        )

    return shortage_gap, round(float(risk_score), 3), risk_level


def build_treeshap_explanation(
    feature_order: list[str],
    row_values: list[float],
    shap_row: np.ndarray,
    forecast_demand: float,
    available_stock: float,
) -> tuple[list[FeatureContribution], list[str]]:
    """Convert TreeSHAP attributions into structured contributions and non-causal factor text."""
    contributions: list[FeatureContribution] = []
    for feat, val, shap_val in zip(feature_order, row_values, shap_row[:-1]):
        sv = round(float(shap_val), 2)
        if sv > 0.05:
            direction: Literal["increases_demand", "decreases_demand", "neutral"] = "increases_demand"
        elif sv < -0.05:
            direction = "decreases_demand"
        else:
            direction = "neutral"
        contributions.append(
            FeatureContribution(
                feature=feat,
                label=FEATURE_LABELS.get(feat, feat),
                feature_value=round(float(val), 4),
                shap_value=sv,
                direction=direction,
            )
        )

    contributions.sort(key=lambda c: abs(c.shap_value), reverse=True)

    # Human-readable factors: strictly model attributions (associations, not causation) + stock balance
    factors: list[str] = []
    weather_ops_feats = {
        "cold_severity",
        "temperature_c",
        "route_disruption_active",
        "fog_density",
        "lead_time_hours",
        "base_demand",
    }
    for c in contributions:
        if c.feature not in weather_ops_feats or abs(c.shap_value) < 0.5:
            continue
        sign = "+" if c.shap_value >= 0 else ""
        factors.append(
            f"{c.label} ({c.feature_value:g}) associated with {sign}{c.shap_value:.1f} u model forecast shift"
        )
        if len(factors) >= 3:
            break

    if forecast_demand > available_stock:
        deficit = forecast_demand - available_stock
        factors.append(f"Inventory shortfall of {deficit:.1f} units against forecast demand")
    else:
        surplus = available_stock - forecast_demand
        factors.append(f"Stock buffer of {surplus:.1f} units above forecast demand")

    return contributions, factors[:4]


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------


@app.get("/health", response_model=HealthResponse)
def health_check() -> HealthResponse:
    if not registry.loaded:
        registry.load()
    aws = get_aws_status()
    return HealthResponse(
        status="ok",
        model_loaded=registry.loaded,
        model_version=registry.meta.get("model_version", "unloaded"),
        data_source=registry.meta.get("data_source", "synthetic_demo"),
        optimizer_engine=_detect_optimizer_engine(),
        aws_sns_ready=aws["sns_ready"],
        aws_s3_ready=aws["s3_ready"],
    )


@app.get("/aws/status")
def aws_status() -> dict[str, Any]:
    """Return AWS configuration readiness without exposing credentials."""
    return {"data_source": "synthetic_demo", **get_aws_status()}


@app.get("/scenarios")
def list_scenarios() -> dict[str, Any]:
    """List available scenario presets from data/scenarios/."""
    preferred_order = {
        "mild_baseline": 0,
        "default_cold_snap": 1,
        "extreme_blizzard_infeasible": 2,
    }
    scenarios: list[dict[str, Any]] = []
    if SCENARIOS_DIR.exists():
        for path in sorted(
            SCENARIOS_DIR.glob("*.json"),
            key=lambda p: (preferred_order.get(p.stem, 99), p.stem),
        ):
            try:
                with open(path, "r", encoding="utf-8") as f:
                    data = json.load(f)
            except (OSError, json.JSONDecodeError) as exc:
                raise HTTPException(
                    status_code=500,
                    detail=f"Failed to read scenario file '{path.name}': {exc}",
                ) from exc
            scenarios.append(
                {
                    "scenario_id": data.get("scenario_id", path.stem),
                    "name": data.get("name", path.stem),
                    "description": data.get("description", ""),
                    "data_source": data.get("data_source", "synthetic_demo"),
                }
            )
    return {"scenarios": scenarios, "data_source": "synthetic_demo"}


@app.get("/scenarios/{scenario_id}")
def get_scenario(scenario_id: str) -> dict[str, Any]:
    if not SCENARIO_ID_PATTERN.match(scenario_id):
        raise HTTPException(status_code=400, detail="Invalid scenario_id format.")
    scenario_path = SCENARIOS_DIR / f"{scenario_id}.json"
    if not scenario_path.exists():
        raise HTTPException(status_code=404, detail=f"Scenario '{scenario_id}' not found.")
    try:
        with open(scenario_path, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, json.JSONDecodeError) as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to parse scenario '{scenario_id}': {exc}",
        ) from exc


@app.post("/scenarios/{scenario_id}/snapshot")
def save_scenario_snapshot(
    scenario_id: str, body: Optional[SnapshotUploadRequest] = None
) -> dict[str, Any]:
    if not SCENARIO_ID_PATTERN.match(scenario_id):
        raise HTTPException(status_code=400, detail="Invalid scenario_id format.")
    snapshot_payload = body.payload if body and body.payload is not None else None
    if snapshot_payload is None:
        scenario_path = SCENARIOS_DIR / f"{scenario_id}.json"
        if not scenario_path.exists():
            raise HTTPException(status_code=404, detail=f"Scenario '{scenario_id}' not found.")
        with open(scenario_path, "r", encoding="utf-8") as f:
            snapshot_payload = json.load(f)
    return upload_scenario_snapshot(scenario_id, snapshot_payload)


@app.post("/risk/estimate", response_model=RiskEstimateResponse)
def estimate_risk(request: RiskEstimateRequest) -> RiskEstimateResponse:
    reg = ensure_model_loaded()
    cat_maps = reg.meta["category_maps"]
    loc_map = cat_maps["location_id"]
    prod_map = cat_maps["product_id"]
    feature_order = reg.meta["feature_order"]
    uncertainty_std = float(reg.meta.get("uncertainty_std", 6.0))
    thresholds = reg.meta.get("risk_thresholds", {})
    best_iter = int(reg.meta.get("best_iteration", 0))

    feature_rows: list[list[float]] = []
    resolved_inputs: list[dict[str, Any]] = []

    for item in request.items:
        if item.location_id not in loc_map:
            raise HTTPException(
                status_code=422,
                detail=f"Unknown location_id '{item.location_id}'. Valid options: {list(loc_map.keys())}",
            )
        if item.product_id not in prod_map:
            raise HTTPException(
                status_code=422,
                detail=f"Unknown product_id '{item.product_id}'. Valid options: {list(prod_map.keys())}",
            )

        cold_severity = float(item.cold_severity if item.cold_severity is not None else request.cold_severity)
        fog_density = float(item.fog_density if item.fog_density is not None else request.fog_density)
        temperature_c = float(item.temperature_c if item.temperature_c is not None else request.temperature_c)
        route_disruption = int(
            bool(item.route_disruption_active)
            if item.route_disruption_active is not None
            else bool(request.route_disruption_active)
        )
        day_of_week = int(item.day_of_week if item.day_of_week is not None else request.day_of_week)

        if item.is_weekend is not None:
            is_weekend = int(bool(item.is_weekend))
        elif request.is_weekend is not None:
            is_weekend = int(bool(request.is_weekend))
        else:
            is_weekend = 1 if day_of_week >= 5 else 0

        row_dict = {
            "location_id": float(loc_map[item.location_id]),
            "product_id": float(prod_map[item.product_id]),
            "cold_severity": cold_severity,
            "fog_density": fog_density,
            "temperature_c": temperature_c,
            "available_stock": float(item.available_stock),
            "base_demand": float(item.base_demand),
            "lead_time_hours": float(item.lead_time_hours),
            "route_disruption_active": float(route_disruption),
            "day_of_week": float(day_of_week),
            "is_weekend": float(is_weekend),
        }
        ordered_row = [row_dict[col] for col in feature_order]
        feature_rows.append(ordered_row)
        resolved_inputs.append(
            {
                "location_id": item.location_id,
                "product_id": item.product_id,
                "available_stock": float(item.available_stock),
                "base_demand": float(item.base_demand),
                "lead_time_hours": float(item.lead_time_hours),
                "cold_severity": cold_severity,
                "fog_density": fog_density,
                "temperature_c": temperature_c,
                "route_disruption": route_disruption,
                "ordered_row": ordered_row,
            }
        )

    X = np.asarray(feature_rows, dtype=float)
    preds = reg.model.predict(X)
    if not np.all(np.isfinite(preds)):
        raise HTTPException(status_code=500, detail="Model produced non-finite prediction.")

    iter_limit = (0, best_iter + 1) if best_iter > 0 else None
    dmat = xgb.DMatrix(X)
    shap_contribs = (
        reg.model.get_booster().predict(dmat, pred_contribs=True, iteration_range=iter_limit)
        if iter_limit is not None
        else reg.model.get_booster().predict(dmat, pred_contribs=True)
    )

    estimates: list[RiskEstimateItemResponse] = []
    highest_risk: Literal["Low", "Medium", "High"] = "Low"

    for meta_in, raw_pred, shap_row in zip(resolved_inputs, preds, shap_contribs):
        forecast_demand = round(max(1.0, float(raw_pred)), 2)
        shortage_gap, risk_score, risk_level = classify_risk_and_score(
            forecast_demand=forecast_demand,
            available_stock=meta_in["available_stock"],
            uncertainty_std=uncertainty_std,
            cold_severity=meta_in["cold_severity"],
            route_disruption=meta_in["route_disruption"],
            thresholds=thresholds,
        )
        if RISK_ORDER[risk_level] > RISK_ORDER[highest_risk]:
            highest_risk = risk_level

        contributions, factors = build_treeshap_explanation(
            feature_order=feature_order,
            row_values=meta_in["ordered_row"],
            shap_row=shap_row,
            forecast_demand=forecast_demand,
            available_stock=meta_in["available_stock"],
        )

        estimates.append(
            RiskEstimateItemResponse(
                location_id=meta_in["location_id"],
                product_id=meta_in["product_id"],
                forecast_demand=forecast_demand,
                available_stock=meta_in["available_stock"],
                shortage_gap=shortage_gap,
                risk_score=risk_score,
                risk_level=risk_level,
                main_factors=factors,
                feature_contributions=contributions,
            )
        )

    summary = RiskEstimateSummary(
        locations_evaluated=len(estimates),
        total_forecast_demand=round(sum(e.forecast_demand for e in estimates), 2),
        total_available_stock=round(sum(e.available_stock for e in estimates), 2),
        total_shortage_gap=round(sum(e.shortage_gap for e in estimates), 2),
        highest_risk_level=highest_risk,
    )
    logger.info(
        "WinterSignal /risk/estimate evaluated=%d highest_risk=%s total_gap=%.2f",
        len(estimates),
        highest_risk,
        summary.total_shortage_gap,
    )

    return RiskEstimateResponse(
        data_source=reg.meta.get("data_source", "synthetic_demo"),
        model_version=reg.meta.get("model_version", "wintersignal-xgb-v1"),
        uncertainty_std=uncertainty_std,
        explainability_method="xgboost_treeshap",
        estimates=estimates,
        summary=summary,
    )


@app.post("/plan/optimize", response_model=OptimizePlanResponse)
def optimize_plan(request: OptimizePlanRequest) -> OptimizePlanResponse:
    """Solve WinterFlow constrained allocation using exact OR-Tools / HiGHS LP."""
    demand_specs = [
        DemandSpec(
            location_id=d.location_id,
            product_id=d.product_id,
            forecast_demand=float(d.forecast_demand),
            available_stock=float(d.available_stock),
            shortage_gap=(
                float(d.shortage_gap)
                if d.shortage_gap is not None
                else max(0.0, float(d.forecast_demand) - float(d.available_stock))
            ),
            priority=d.priority,
            priority_weight=(
                float(d.priority_weight)
                if d.priority_weight is not None
                else PRIORITY_WEIGHTS.get(d.priority, 2.0)
            ),
        )
        for d in request.demand_estimates
    ]

    wh_specs = [
        WarehouseSpec(
            warehouse_id=w.warehouse_id,
            available_stock={k: float(v) for k, v in w.available_stock.items()},
            dispatch_cost_per_unit=float(w.dispatch_cost_per_unit),
        )
        for w in request.warehouses
    ]

    veh_specs = [
        VehicleSpec(
            vehicle_id=v.vehicle_id,
            home_warehouse=v.home_warehouse,
            effective_capacity=float(v.effective_capacity),
            winter_equipped=bool(v.winter_equipped),
        )
        for v in request.vehicles
    ]

    route_specs: dict[tuple[str, str], RouteSpec] = {
        (r.warehouse_id, r.location_id): RouteSpec(
            warehouse_id=r.warehouse_id,
            location_id=r.location_id,
            cost_per_unit=float(r.cost_per_unit),
            travel_time_hours=float(r.travel_time_hours),
            disrupted=bool(r.disrupted),
            available=bool(r.available),
        )
        for r in request.routes
    }

    try:
        result = solve_winterflow(
            demands=demand_specs,
            warehouses=wh_specs,
            vehicles=veh_specs,
            routes=route_specs,
            disrupted_routes=set(request.route_constraints.disrupted_routes),
            max_route_hours=float(request.route_constraints.max_route_hours),
            avoid_disrupted_without_winter_gear=bool(
                request.route_constraints.avoid_disrupted_routes_without_winter_gear
            ),
            vehicle_capacity_factor=float(request.route_constraints.vehicle_capacity_factor),
            min_priority_fulfillment_ratio=request.route_constraints.min_priority_fulfillment_ratio,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"WinterFlow optimization failed: {exc}",
        ) from exc

    logger.info(
        "WinterFlow /plan/optimize status=%s engine=%s allocated=%.2f unmet=%.2f",
        result["solver_status"],
        result["solver_engine"],
        result["total_allocated_units"],
        sum(result["unmet_demand"].values()),
    )

    return OptimizePlanResponse(
        data_source="synthetic_demo",
        **result,
    )


@app.post("/alerts/test", response_model=AlertTestResponse)
def test_alert(request: Optional[AlertTestRequest] = None) -> AlertTestResponse:
    """Trigger a threshold breach alert via AWS SNS when configured, else simulate locally."""
    req = request or AlertTestRequest()
    location = req.location_id or "Network-Wide"
    risk_level = req.risk_level or "High"
    shortage_gap = req.shortage_gap if req.shortage_gap is not None else 0.0
    subject = f"[WinterChain Alert] {risk_level} Stockout Risk — {location}"
    payload = {
        "data_source": "synthetic_demo",
        "location_id": location,
        "product_id": req.product_id or "all_essentials",
        "risk_level": risk_level,
        "shortage_gap": shortage_gap,
        "message": req.message
        or f"Shortage threshold breach check for {location} ({risk_level} risk, {shortage_gap:.1f} units gap).",
    }
    res = publish_threshold_alert(
        subject=subject,
        payload=payload,
        topic_arn_override=req.topic_arn,
    )
    return AlertTestResponse(
        status=res["status"],
        mode=res["mode"],
        sns_configured=res["sns_configured"],
        credentials_configured=res["credentials_configured"],
        message_id=res["message_id"],
        timestamp=res["timestamp"],
        message=res["message"],
        reason=res["reason"],
        data_source="synthetic_demo",
        alert_payload=res["alert_payload"],
    )
