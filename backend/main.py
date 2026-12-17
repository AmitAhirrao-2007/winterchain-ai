"""Unified FastAPI backend for WinterChain & WinterSignal (Member A)."""

from contextlib import asynccontextmanager
import json
from pathlib import Path
import re
from typing import Any, Literal, Optional, Union
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
import numpy as np
from pydantic import BaseModel, Field, model_validator
import xgboost as xgb


BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BACKEND_DIR.parent
SCENARIOS_DIR = PROJECT_ROOT / "data" / "scenarios"
MODEL_PATH = BACKEND_DIR / "wintersignal_model.json"
META_PATH = BACKEND_DIR / "wintersignal_meta.json"

SCENARIO_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]+$")
RISK_ORDER = {"Low": 0, "Medium": 1, "High": 2}


class ModelRegistry:
    """Holds loaded WinterSignal XGBoost model and metadata."""

    def __init__(self) -> None:
        self.model: Optional[xgb.XGBRegressor] = None
        self.meta: dict[str, Any] = {}
        self.loaded: bool = False

    def load(self) -> None:
        if not MODEL_PATH.exists() or not META_PATH.exists():
            self.loaded = False
            return
        with open(META_PATH, "r", encoding="utf-8") as f:
            self.meta = json.load(f)
        regressor = xgb.XGBRegressor()
        regressor.load_model(MODEL_PATH)
        self.model = regressor
        self.loaded = True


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


@asynccontextmanager
async def lifespan(_: FastAPI):
    registry.load()
    yield


app = FastAPI(
    title="WinterChain & WinterSignal API",
    version="1.0.0",
    description="Demand shock forecasting (WinterSignal) and cold-snap supply allocation API.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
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


class RiskItemInput(BaseModel):
    location_id: str
    product_id: str = "heating_oil"
    available_stock: float = Field(..., ge=0.0)
    base_demand: float = Field(..., gt=0.0)
    lead_time_hours: float = Field(12.0, ge=0.0)
    cold_severity: Optional[float] = Field(None, ge=0.0, le=1.0)
    fog_density: Optional[float] = Field(None, ge=0.0, le=1.0)
    temperature_c: Optional[float] = None
    route_disruption_active: Optional[Union[bool, int]] = None
    day_of_week: Optional[int] = Field(None, ge=0, le=6)
    is_weekend: Optional[Union[bool, int]] = None


class RiskEstimateRequest(BaseModel):
    cold_severity: float = Field(0.5, ge=0.0, le=1.0)
    fog_density: float = Field(0.4, ge=0.0, le=1.0)
    temperature_c: float = -12.0
    route_disruption_active: Union[bool, int] = False
    day_of_week: int = Field(2, ge=0, le=6)
    is_weekend: Optional[Union[bool, int]] = None
    items: list[RiskItemInput] = Field(..., min_length=1)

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


class RiskEstimateItemResponse(BaseModel):
    location_id: str
    product_id: str
    forecast_demand: float
    available_stock: float
    shortage_gap: float
    risk_score: float
    risk_level: Literal["Low", "Medium", "High"]
    main_factors: list[str]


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
    estimates: list[RiskEstimateItemResponse]
    summary: RiskEstimateSummary


class DemandEstimateInput(BaseModel):
    location_id: str
    product_id: str
    forecast_demand: float = Field(..., ge=0.0)
    available_stock: float = Field(0.0, ge=0.0)
    shortage_gap: Optional[float] = Field(None, ge=0.0)
    priority: Literal["High", "Medium", "Low"] = "Medium"


class WarehouseInput(BaseModel):
    warehouse_id: str
    available_stock: dict[str, float]
    dispatch_cost_per_unit: float = 2.5


class VehicleInput(BaseModel):
    vehicle_id: str
    home_warehouse: str
    effective_capacity: float = Field(..., gt=0.0)
    winter_equipped: bool = True


class RouteConstraintsInput(BaseModel):
    max_route_hours: float = 8.0
    avoid_disrupted_routes_without_winter_gear: bool = True
    vehicle_capacity_factor: float = Field(1.0, ge=0.0, le=1.0)
    disrupted_routes: list[str] = Field(default_factory=list)


class OptimizePlanRequest(BaseModel):
    demand_estimates: list[DemandEstimateInput] = Field(..., min_length=1)
    warehouses: list[WarehouseInput] = Field(..., min_length=1)
    vehicles: list[VehicleInput] = Field(default_factory=list)
    route_constraints: RouteConstraintsInput = Field(default_factory=RouteConstraintsInput)


class AllocationStubItem(BaseModel):
    warehouse_id: str
    location_id: str
    product_id: str
    allocated_units: float
    vehicle_id: Optional[str] = None
    estimated_cost: float


class OptimizePlanResponse(BaseModel):
    solver_status: str = "stub_pending_ortools"
    data_source: str = "synthetic_demo"
    allocations: list[AllocationStubItem]
    unmet_demand: dict[str, float]
    total_allocated_units: float
    total_estimated_cost: float
    vehicles_used: list[str]
    notes: str


class AlertTestRequest(BaseModel):
    location_id: Optional[str] = None
    product_id: Optional[str] = None
    risk_level: Optional[Literal["Low", "Medium", "High"]] = None
    shortage_gap: Optional[float] = None
    message: Optional[str] = None
    topic_arn: Optional[str] = None


class AlertTestResponse(BaseModel):
    status: str = "stub"
    message: str = "SNS alert trigger ready for AWS integration"
    data_source: str = "synthetic_demo"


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


def extract_main_factors(
    cold_severity: float,
    fog_density: float,
    temperature_c: float,
    route_disruption: int,
    lead_time_hours: float,
    forecast_demand: float,
    base_demand: float,
    available_stock: float,
) -> list[str]:
    """Identify the primary drivers behind the estimated demand and risk."""
    factors: list[str] = []
    demand_surge_pct = ((forecast_demand - base_demand) / max(base_demand, 1.0)) * 100.0

    if cold_severity >= 0.7:
        factors.append(f"Extreme cold severity ({cold_severity:.2f}, {temperature_c:.1f}C) driving +{demand_surge_pct:.0f}% demand surge")
    elif cold_severity >= 0.4:
        factors.append(f"Elevated cold severity ({cold_severity:.2f}, {temperature_c:.1f}C) driving +{demand_surge_pct:.0f}% demand surge")
    else:
        factors.append(f"Mild cold conditions ({cold_severity:.2f}, {temperature_c:.1f}C)")

    if route_disruption == 1:
        factors.append(f"Active route disruption extending lead time ({lead_time_hours:.1f}h)")
    elif lead_time_hours >= 14.0:
        factors.append(f"Extended replenishment lead time ({lead_time_hours:.1f}h)")

    if fog_density >= 0.55:
        factors.append(f"Dense freezing fog ({fog_density:.2f}) slowing transit")

    if forecast_demand > available_stock:
        deficit = forecast_demand - available_stock
        factors.append(f"Inventory shortfall of {deficit:.1f} units against forecast demand")
    else:
        surplus = available_stock - forecast_demand
        factors.append(f"Stock buffer of {surplus:.1f} units above forecast demand")

    return factors[:4]


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------


@app.get("/health", response_model=HealthResponse)
def health_check() -> HealthResponse:
    if not registry.loaded:
        registry.load()
    return HealthResponse(
        status="ok",
        model_loaded=registry.loaded,
        model_version=registry.meta.get("model_version", "unloaded"),
        data_source=registry.meta.get("data_source", "synthetic_demo"),
    )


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
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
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
    with open(scenario_path, "r", encoding="utf-8") as f:
        return json.load(f)


@app.post("/risk/estimate", response_model=RiskEstimateResponse)
def estimate_risk(request: RiskEstimateRequest) -> RiskEstimateResponse:
    reg = ensure_model_loaded()
    cat_maps = reg.meta["category_maps"]
    loc_map = cat_maps["location_id"]
    prod_map = cat_maps["product_id"]
    feature_order = reg.meta["feature_order"]
    uncertainty_std = float(reg.meta.get("uncertainty_std", 6.0))
    thresholds = reg.meta.get("risk_thresholds", {})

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
        feature_rows.append([row_dict[col] for col in feature_order])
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
            }
        )

    X = np.asarray(feature_rows, dtype=float)
    preds = reg.model.predict(X)

    estimates: list[RiskEstimateItemResponse] = []
    highest_risk: Literal["Low", "Medium", "High"] = "Low"

    for meta_in, raw_pred in zip(resolved_inputs, preds):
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

        factors = extract_main_factors(
            cold_severity=meta_in["cold_severity"],
            fog_density=meta_in["fog_density"],
            temperature_c=meta_in["temperature_c"],
            route_disruption=meta_in["route_disruption"],
            lead_time_hours=meta_in["lead_time_hours"],
            forecast_demand=forecast_demand,
            base_demand=meta_in["base_demand"],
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
            )
        )

    summary = RiskEstimateSummary(
        locations_evaluated=len(estimates),
        total_forecast_demand=round(sum(e.forecast_demand for e in estimates), 2),
        total_available_stock=round(sum(e.available_stock for e in estimates), 2),
        total_shortage_gap=round(sum(e.shortage_gap for e in estimates), 2),
        highest_risk_level=highest_risk,
    )

    return RiskEstimateResponse(
        data_source=reg.meta.get("data_source", "synthetic_demo"),
        model_version=reg.meta.get("model_version", "wintersignal-xgb-v1"),
        uncertainty_std=uncertainty_std,
        estimates=estimates,
        summary=summary,
    )


@app.post("/plan/optimize", response_model=OptimizePlanResponse)
def optimize_plan(request: OptimizePlanRequest) -> OptimizePlanResponse:
    """Typed stub for Member B (Goutam) to plug in Google OR-Tools CP-SAT solver."""
    priority_rank = {"High": 0, "Medium": 1, "Low": 2}
    remaining_stock = {
        wh.warehouse_id: dict(wh.available_stock) for wh in request.warehouses
    }
    wh_costs = {wh.warehouse_id: wh.dispatch_cost_per_unit for wh in request.warehouses}
    cap_factor = float(request.route_constraints.vehicle_capacity_factor)
    disrupted_set = set(request.route_constraints.disrupted_routes)

    # Track remaining usable capacity per vehicle
    vehicle_pool = [
        {
            "vehicle_id": v.vehicle_id,
            "home_warehouse": v.home_warehouse,
            "remaining_cap": round(v.effective_capacity * cap_factor, 2),
            "winter_equipped": v.winter_equipped,
        }
        for v in request.vehicles
    ]

    allocations: list[AllocationStubItem] = []
    unmet_demand: dict[str, float] = {}
    vehicles_used: set[str] = set()

    sorted_demands = sorted(
        request.demand_estimates,
        key=lambda d: priority_rank.get(d.priority, 1),
    )

    for dem in sorted_demands:
        needed = (
            dem.shortage_gap
            if dem.shortage_gap is not None
            else max(0.0, dem.forecast_demand - dem.available_stock)
        )
        if needed <= 0.0:
            continue

        for wh in request.warehouses:
            if needed <= 0.0:
                break
            avail = remaining_stock[wh.warehouse_id].get(dem.product_id, 0.0)
            if avail <= 0.0:
                continue

            route_key = f"{wh.warehouse_id}->{dem.location_id}"
            route_is_disrupted = route_key in disrupted_set

            if vehicle_pool:
                eligible_vehicles = [
                    vp
                    for vp in vehicle_pool
                    if vp["home_warehouse"] == wh.warehouse_id
                    and vp["remaining_cap"] > 0.0
                    and (
                        not route_is_disrupted
                        or not request.route_constraints.avoid_disrupted_routes_without_winter_gear
                        or vp["winter_equipped"]
                    )
                ]
                for vp in eligible_vehicles:
                    if needed <= 0.0 or avail <= 0.0:
                        break
                    dispatch = round(min(needed, avail, vp["remaining_cap"]), 2)
                    if dispatch <= 0.0:
                        continue
                    vp["remaining_cap"] = round(vp["remaining_cap"] - dispatch, 2)
                    avail = round(avail - dispatch, 2)
                    remaining_stock[wh.warehouse_id][dem.product_id] = avail
                    needed = round(needed - dispatch, 2)
                    vehicles_used.add(vp["vehicle_id"])
                    allocations.append(
                        AllocationStubItem(
                            warehouse_id=wh.warehouse_id,
                            location_id=dem.location_id,
                            product_id=dem.product_id,
                            allocated_units=dispatch,
                            vehicle_id=vp["vehicle_id"],
                            estimated_cost=round(dispatch * wh_costs.get(wh.warehouse_id, 2.5), 2),
                        )
                    )
            else:
                dispatch = round(min(needed, avail), 2)
                remaining_stock[wh.warehouse_id][dem.product_id] = round(avail - dispatch, 2)
                needed = round(needed - dispatch, 2)
                allocations.append(
                    AllocationStubItem(
                        warehouse_id=wh.warehouse_id,
                        location_id=dem.location_id,
                        product_id=dem.product_id,
                        allocated_units=dispatch,
                        vehicle_id=None,
                        estimated_cost=round(dispatch * wh_costs.get(wh.warehouse_id, 2.5), 2),
                    )
                )

        if needed > 0.0:
            key = f"{dem.location_id}:{dem.product_id}"
            unmet_demand[key] = round(needed, 2)

    return OptimizePlanResponse(
        solver_status="stub_pending_ortools",
        data_source="synthetic_demo",
        allocations=allocations,
        unmet_demand=unmet_demand,
        total_allocated_units=round(sum(a.allocated_units for a in allocations), 2),
        total_estimated_cost=round(sum(a.estimated_cost for a in allocations), 2),
        vehicles_used=sorted(vehicles_used),
        notes="Priority-ordered capacity-aware stub response. Replace with OR-Tools CP-SAT solver in Member B integration.",
    )


@app.post("/alerts/test", response_model=AlertTestResponse)
def test_alert(_: Optional[AlertTestRequest] = None) -> AlertTestResponse:
    """Clean stub for AWS SNS threshold alerting."""
    return AlertTestResponse(
        status="stub",
        message="SNS alert trigger ready for AWS integration",
        data_source="synthetic_demo",
    )
