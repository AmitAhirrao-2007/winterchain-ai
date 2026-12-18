"""WinterFlow constrained inventory allocation optimizer.

Formulates warehouse-to-location-via-vehicle supply allocation as an exact
Linear Program (LP) minimizing:
  1. Priority-weighted unmet demand (W_unmet * priority_weight * unmet)
  2. Min-max service imbalance across active shortfalls (W_imbalance * z_max)
  3. Delivery cost (W_cost * unit_cost * shipped)
  4. Delivery transit time (W_time * travel_time_hours * shipped)

Primary solver engine: Google OR-Tools (pywraplp GLOP/HIGHS).
Verified exact fallback: SciPy HiGHS LP solver (when OR-Tools native DLLs are
blocked by host Application Control policies such as Windows WDAC WinError 4551).
Both engines solve the identical LP formulation and prove global optimality.
"""

from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Any, Literal, Optional
import numpy as np
from scipy.optimize import linprog


PRIORITY_WEIGHTS: dict[str, float] = {
    "High": 3.0,
    "Medium": 2.0,
    "Low": 1.0,
}

OBJECTIVE_WEIGHTS: dict[str, float] = {
    "unmet_demand_base": 1000.0,
    "service_imbalance": 150.0,
    "delivery_cost": 1.0,
    "delivery_time": 0.5,
}


@dataclass(frozen=True)
class DemandSpec:
    location_id: str
    product_id: str
    forecast_demand: float
    available_stock: float
    shortage_gap: float
    priority: Literal["High", "Medium", "Low"]
    priority_weight: float


@dataclass(frozen=True)
class WarehouseSpec:
    warehouse_id: str
    available_stock: dict[str, float]
    dispatch_cost_per_unit: float


@dataclass(frozen=True)
class VehicleSpec:
    vehicle_id: str
    home_warehouse: str
    effective_capacity: float
    winter_equipped: bool


@dataclass(frozen=True)
class RouteSpec:
    warehouse_id: str
    location_id: str
    cost_per_unit: float
    travel_time_hours: float
    disrupted: bool
    available: bool = True


def _floor_2(value: float) -> float:
    """Round down to 2 decimal places to guarantee rounding never breaks tight limits."""
    return math.floor(max(0.0, value) * 100.0 + 1e-9) / 100.0


def _try_solve_ortools(
    c: np.ndarray,
    A_ub: Optional[np.ndarray],
    b_ub: Optional[np.ndarray],
    A_eq: Optional[np.ndarray],
    b_eq: Optional[np.ndarray],
    bounds: list[tuple[float, Optional[float]]],
) -> Optional[tuple[np.ndarray, float, str]]:
    """Attempt exact LP solve with Google OR-Tools; return None if DLL load fails."""
    try:
        from ortools.linear_solver import pywraplp
    except (ImportError, OSError):
        return None

    solver = pywraplp.Solver.CreateSolver("GLOP")
    if solver is None:
        solver = pywraplp.Solver.CreateSolver("HIGHS")
    if solver is None:
        return None

    inf = solver.infinity()
    n_vars = len(c)
    variables = [
        solver.NumVar(lb, ub if ub is not None else inf, f"x_{j}")
        for j, (lb, ub) in enumerate(bounds)
    ]

    if A_ub is not None and b_ub is not None:
        for i in range(A_ub.shape[0]):
            row = A_ub[i]
            nz = np.flatnonzero(row)
            if len(nz) == 0:
                continue
            ct = solver.RowConstraint(-inf, float(b_ub[i]), f"ub_{i}")
            for j in nz:
                ct.SetCoefficient(variables[int(j)], float(row[j]))

    if A_eq is not None and b_eq is not None:
        for i in range(A_eq.shape[0]):
            row = A_eq[i]
            nz = np.flatnonzero(row)
            if len(nz) == 0:
                continue
            rhs = float(b_eq[i])
            ct = solver.RowConstraint(rhs, rhs, f"eq_{i}")
            for j in nz:
                ct.SetCoefficient(variables[int(j)], float(row[j]))

    objective = solver.Objective()
    for j, coeff in enumerate(c):
        if coeff != 0.0:
            objective.SetCoefficient(variables[j], float(coeff))
    objective.SetMinimization()

    status = solver.Solve()
    if status != pywraplp.Solver.OPTIMAL:
        return None

    x = np.array([v.solution_value() for v in variables], dtype=float)
    obj_val = float(solver.Objective().Value())
    return x, obj_val, "ortools_glop_lp"


def _solve_scipy_highs(
    c: np.ndarray,
    A_ub: Optional[np.ndarray],
    b_ub: Optional[np.ndarray],
    A_eq: Optional[np.ndarray],
    b_eq: Optional[np.ndarray],
    bounds: list[tuple[float, Optional[float]]],
) -> tuple[np.ndarray, float, str]:
    """Solve identical LP formulation using SciPy HiGHS simplex/interior-point solver."""
    res = linprog(
        c=c,
        A_ub=A_ub,
        b_ub=b_ub,
        A_eq=A_eq,
        b_eq=b_eq,
        bounds=bounds,
        method="highs",
    )
    if not res.success or res.x is None:
        raise RuntimeError(f"HiGHS LP solver failed: status={res.status}, message={res.message}")
    return np.asarray(res.x, dtype=float), float(res.fun), "scipy_highs_lp_fallback"


def solve_winterflow(
    demands: list[DemandSpec],
    warehouses: list[WarehouseSpec],
    vehicles: list[VehicleSpec],
    routes: dict[tuple[str, str], RouteSpec],
    disrupted_routes: set[str],
    max_route_hours: float,
    avoid_disrupted_without_winter_gear: bool,
    vehicle_capacity_factor: float,
    min_priority_fulfillment_ratio: Optional[dict[str, float]] = None,
) -> dict[str, Any]:
    """Solve the WinterFlow constrained supply allocation LP."""
    wh_map = {w.warehouse_id: w for w in warehouses}
    cap_factor = max(0.0, float(vehicle_capacity_factor))
    effective_caps = {
        v.vehicle_id: max(0.0, float(v.effective_capacity) * cap_factor)
        for v in vehicles
    }

    # Normalize demand items
    active_demands: list[DemandSpec] = []
    total_forecast_demand = 0.0
    total_shortage_needed = 0.0
    for d in demands:
        needed = max(0.0, float(d.shortage_gap))
        total_forecast_demand += max(0.0, float(d.forecast_demand))
        total_shortage_needed += needed
        active_demands.append(d)

    # Identify eligible shipment arcs (demand_idx, warehouse_id, vehicle_id)
    # and track blocked routes for transparent diagnostics
    arcs: list[dict[str, Any]] = []
    blocked_route_reasons: set[str] = set()

    for d_idx, dem in enumerate(active_demands):
        if dem.shortage_gap <= 1e-6:
            continue
        for v in vehicles:
            wh = wh_map.get(v.home_warehouse)
            if wh is None:
                continue
            wh_stock = max(0.0, float(wh.available_stock.get(dem.product_id, 0.0)))
            if wh_stock <= 1e-6 or effective_caps[v.vehicle_id] <= 1e-6:
                continue

            route_key = f"{wh.warehouse_id}->{dem.location_id}"
            rspec = routes.get((wh.warehouse_id, dem.location_id))
            if rspec is not None:
                if not rspec.available:
                    blocked_route_reasons.add(f"Route {route_key} closed")
                    continue
                if rspec.travel_time_hours > max_route_hours:
                    blocked_route_reasons.add(
                        f"Route {route_key} exceeds max transit limit ({rspec.travel_time_hours:.1f}h > {max_route_hours:.1f}h)"
                    )
                    continue
                is_disrupted = rspec.disrupted or (route_key in disrupted_routes)
                unit_cost = float(rspec.cost_per_unit)
                travel_time = float(rspec.travel_time_hours)
            else:
                is_disrupted = route_key in disrupted_routes
                unit_cost = float(wh.dispatch_cost_per_unit)
                travel_time = 2.0

            if is_disrupted and avoid_disrupted_without_winter_gear and not v.winter_equipped:
                blocked_route_reasons.add(
                    f"Vehicle {v.vehicle_id} (non-winterized) barred from disrupted route {route_key}"
                )
                continue

            arcs.append(
                {
                    "demand_idx": d_idx,
                    "location_id": dem.location_id,
                    "product_id": dem.product_id,
                    "warehouse_id": wh.warehouse_id,
                    "vehicle_id": v.vehicle_id,
                    "unit_cost": unit_cost,
                    "travel_time_hours": travel_time,
                    "disrupted": is_disrupted,
                }
            )

    n_arcs = len(arcs)
    n_demands = len(active_demands)

    # Trivial / zero-flow cases (no shortage or zero eligible arcs)
    if total_shortage_needed <= 1e-6 or n_arcs == 0:
        unmet_demand: dict[str, float] = {}
        weighted_unmet = 0.0
        for d in active_demands:
            if d.shortage_gap > 1e-6:
                key = f"{d.location_id}:{d.product_id}"
                unmet_demand[key] = round(unmet_demand.get(key, 0.0) + d.shortage_gap, 2)
                weighted_unmet += d.priority_weight * d.shortage_gap

        binding_constraints: list[str] = []
        if total_shortage_needed > 1e-6:
            total_fleet_cap = sum(effective_caps.values())
            total_wh_stock = sum(
                max(0.0, float(w.available_stock.get(d.product_id, 0.0)))
                for w in warehouses
                for d in active_demands
            )
            if len(vehicles) == 0:
                binding_constraints.append("No vehicles available in fleet (0.0 capacity)")
            elif total_fleet_cap <= 1e-6:
                binding_constraints.append("Zero usable vehicle capacity (0.0 units available)")
            if total_wh_stock <= 1e-6:
                binding_constraints.append("Zero warehouse inventory available for requested products")
            binding_constraints.extend(sorted(blocked_route_reasons))
            if not binding_constraints:
                binding_constraints.append("No eligible warehouse-to-location transport arcs available")

        demand_coverage_pct = _compute_coverage_pct(active_demands, unmet_demand)
        status = "optimal" if not unmet_demand else "optimal_with_unmet_demand"
        service_breaches = _check_priority_targets(
            active_demands, unmet_demand, min_priority_fulfillment_ratio
        )
        if service_breaches:
            status = "infeasible_service_targets"
            binding_constraints.extend(service_breaches)

        notes = (
            "No dispatch required — local inventory satisfies forecast demand."
            if total_shortage_needed <= 1e-6
            else "No feasible shipment arcs available under current stock, fleet, or route constraints."
        )
        return {
            "solver_status": status,
            "solver_engine": "ortools_glop_lp_or_highs",
            "proven_optimal": True,
            "allocations": [],
            "unmet_demand": unmet_demand,
            "total_allocated_units": 0.0,
            "total_estimated_cost": 0.0,
            "total_transit_unit_hours": 0.0,
            "weighted_unmet_demand": round(weighted_unmet, 2),
            "demand_coverage_pct": demand_coverage_pct,
            "vehicles_used": [],
            "vehicle_utilization": [
                {
                    "vehicle_id": v.vehicle_id,
                    "home_warehouse": v.home_warehouse,
                    "allocated_units": 0.0,
                    "effective_capacity": round(effective_caps[v.vehicle_id], 2),
                    "utilization_pct": 0.0,
                    "winter_equipped": v.winter_equipped,
                }
                for v in vehicles
            ],
            "objective_value": round(
                OBJECTIVE_WEIGHTS["unmet_demand_base"] * weighted_unmet
                + (OBJECTIVE_WEIGHTS["service_imbalance"] if unmet_demand else 0.0),
                2,
            ),
            "objective_weights": OBJECTIVE_WEIGHTS,
            "objective_breakdown": {
                "weighted_unmet_penalty": round(OBJECTIVE_WEIGHTS["unmet_demand_base"] * weighted_unmet, 2),
                "delivery_cost": 0.0,
                "delivery_time_penalty": 0.0,
                "service_imbalance_penalty": round(
                    OBJECTIVE_WEIGHTS["service_imbalance"] if unmet_demand else 0.0, 2
                ),
            },
            "binding_constraints": binding_constraints,
            "notes": notes,
        }

    # Build LP matrices:
    # Variable ordering:
    #   [0 .. n_arcs - 1]                     : x_a (shipments)
    #   [n_arcs .. n_arcs + n_demands - 1]    : u_i (unmet demand)
    #   [n_arcs + n_demands]                  : z_max (max relative unmet fraction)
    z_idx = n_arcs + n_demands
    n_vars = z_idx + 1

    c = np.zeros(n_vars, dtype=float)
    bounds: list[tuple[float, Optional[float]]] = [(0.0, None)] * n_vars
    bounds[z_idx] = (0.0, 1.0)

    for a_idx, arc in enumerate(arcs):
        c[a_idx] = (
            OBJECTIVE_WEIGHTS["delivery_cost"] * arc["unit_cost"]
            + OBJECTIVE_WEIGHTS["delivery_time"] * arc["travel_time_hours"]
        )

    for d_idx, dem in enumerate(active_demands):
        u_idx = n_arcs + d_idx
        c[u_idx] = OBJECTIVE_WEIGHTS["unmet_demand_base"] * dem.priority_weight
        bounds[u_idx] = (0.0, max(0.0, float(dem.shortage_gap)))

    c[z_idx] = OBJECTIVE_WEIGHTS["service_imbalance"]

    # Equality constraints: sum_{a in demand i} x_a + u_i = shortage_gap_i
    eq_rows: list[np.ndarray] = []
    eq_rhs: list[float] = []
    for d_idx, dem in enumerate(active_demands):
        row = np.zeros(n_vars, dtype=float)
        for a_idx, arc in enumerate(arcs):
            if arc["demand_idx"] == d_idx:
                row[a_idx] = 1.0
        row[n_arcs + d_idx] = 1.0
        eq_rows.append(row)
        eq_rhs.append(max(0.0, float(dem.shortage_gap)))

    A_eq = np.vstack(eq_rows)
    b_eq = np.array(eq_rhs, dtype=float)

    # Inequality constraints (A_ub * x <= b_ub)
    ub_rows: list[np.ndarray] = []
    ub_rhs: list[float] = []

    # 1. Warehouse stock limits per (warehouse_id, product_id)
    wh_prod_keys = sorted(
        {(arc["warehouse_id"], arc["product_id"]) for arc in arcs}
    )
    for wh_id, prod_id in wh_prod_keys:
        row = np.zeros(n_vars, dtype=float)
        for a_idx, arc in enumerate(arcs):
            if arc["warehouse_id"] == wh_id and arc["product_id"] == prod_id:
                row[a_idx] = 1.0
        stock_limit = max(0.0, float(wh_map[wh_id].available_stock.get(prod_id, 0.0)))
        ub_rows.append(row)
        ub_rhs.append(stock_limit)

    # 2. Vehicle capacity limits per vehicle_id
    for v in vehicles:
        row = np.zeros(n_vars, dtype=float)
        has_arc = False
        for a_idx, arc in enumerate(arcs):
            if arc["vehicle_id"] == v.vehicle_id:
                row[a_idx] = 1.0
                has_arc = True
        if has_arc:
            ub_rows.append(row)
            ub_rhs.append(effective_caps[v.vehicle_id])

    # 3. Service imbalance min-max constraints: (u_i / shortage_gap_i) - z_max <= 0
    for d_idx, dem in enumerate(active_demands):
        if dem.shortage_gap > 1e-6:
            row = np.zeros(n_vars, dtype=float)
            row[n_arcs + d_idx] = 1.0 / float(dem.shortage_gap)
            row[z_idx] = -1.0
            ub_rows.append(row)
            ub_rhs.append(0.0)

    A_ub = np.vstack(ub_rows) if ub_rows else None
    b_ub = np.array(ub_rhs, dtype=float) if ub_rhs else None

    # Solve with OR-Tools first, falling back to exact SciPy HiGHS LP if OR-Tools DLL is blocked
    ortools_result = _try_solve_ortools(c, A_ub, b_ub, A_eq, b_eq, bounds)
    if ortools_result is not None:
        sol_x, obj_val, solver_engine = ortools_result
    else:
        sol_x, obj_val, solver_engine = _solve_scipy_highs(c, A_ub, b_ub, A_eq, b_eq, bounds)

    # Extract allocations using floor-to-2-decimals so rounding never violates tight bounds
    allocations: list[dict[str, Any]] = []
    wh_prod_used: dict[tuple[str, str], float] = {}
    veh_used_load: dict[str, float] = {v.vehicle_id: 0.0 for v in vehicles}
    demand_fulfilled: list[float] = [0.0] * n_demands
    total_cost = 0.0
    total_transit_hours = 0.0

    for a_idx, arc in enumerate(arcs):
        qty = _floor_2(float(sol_x[a_idx]))
        if qty <= 0.0:
            continue
        wh_id = arc["warehouse_id"]
        prod_id = arc["product_id"]
        veh_id = arc["vehicle_id"]
        d_idx = arc["demand_idx"]

        est_cost = round(qty * arc["unit_cost"], 2)
        allocations.append(
            {
                "warehouse_id": wh_id,
                "location_id": arc["location_id"],
                "product_id": prod_id,
                "allocated_units": qty,
                "vehicle_id": veh_id,
                "estimated_cost": est_cost,
            }
        )
        wh_prod_used[(wh_id, prod_id)] = wh_prod_used.get((wh_id, prod_id), 0.0) + qty
        veh_used_load[veh_id] = veh_used_load.get(veh_id, 0.0) + qty
        demand_fulfilled[d_idx] += qty
        total_cost += est_cost
        total_transit_hours += qty * arc["travel_time_hours"]

    # Verify all hard constraints post-extraction
    for (wh_id, prod_id), used in wh_prod_used.items():
        stock = max(0.0, float(wh_map[wh_id].available_stock.get(prod_id, 0.0)))
        if used > stock + 1e-4:
            raise AssertionError(f"Warehouse stock constraint violated: {wh_id} {prod_id} {used} > {stock}")
    for veh_id, load in veh_used_load.items():
        cap = effective_caps[veh_id]
        if load > cap + 1e-4:
            raise AssertionError(f"Vehicle capacity constraint violated: {veh_id} {load} > {cap}")
    for d_idx, dem in enumerate(active_demands):
        if demand_fulfilled[d_idx] > dem.shortage_gap + 0.05:
            raise AssertionError(
                f"Location demand exceeded: {dem.location_id}:{dem.product_id} {demand_fulfilled[d_idx]} > {dem.shortage_gap}"
            )

    # Compute exact unmet demand after floor-to-2-decimal extraction
    unmet_demand: dict[str, float] = {}
    weighted_unmet = 0.0
    max_unmet_ratio = 0.0
    for d_idx, dem in enumerate(active_demands):
        rem = round(max(0.0, dem.shortage_gap - demand_fulfilled[d_idx]), 2)
        if rem > 0.0:
            key = f"{dem.location_id}:{dem.product_id}"
            unmet_demand[key] = round(unmet_demand.get(key, 0.0) + rem, 2)
            weighted_unmet += dem.priority_weight * rem
            if dem.shortage_gap > 0.0:
                max_unmet_ratio = max(max_unmet_ratio, rem / dem.shortage_gap)

    # Identify binding constraints for transparency
    binding_constraints: list[str] = []
    for (wh_id, prod_id), used in sorted(wh_prod_used.items()):
        stock = max(0.0, float(wh_map[wh_id].available_stock.get(prod_id, 0.0)))
        if stock > 0.0 and stock - used <= 0.05:
            binding_constraints.append(
                f"Warehouse {wh_id} inventory exhausted for {prod_id} ({used:.1f}/{stock:.1f} u)"
            )
    for v in vehicles:
        cap = effective_caps[v.vehicle_id]
        load = veh_used_load.get(v.vehicle_id, 0.0)
        if cap > 0.0 and cap - load <= 0.05:
            binding_constraints.append(
                f"Vehicle {v.vehicle_id} ({v.home_warehouse}) at full capacity ({load:.1f}/{cap:.1f} u)"
            )
        elif cap <= 0.0:
            binding_constraints.append(f"Vehicle {v.vehicle_id} has zero usable capacity")

    if unmet_demand:
        binding_constraints.extend(sorted(blocked_route_reasons))

    service_breaches = _check_priority_targets(
        active_demands, unmet_demand, min_priority_fulfillment_ratio
    )
    if service_breaches:
        solver_status = "infeasible_service_targets"
        binding_constraints.extend(service_breaches)
    elif unmet_demand:
        solver_status = "optimal_with_unmet_demand"
    else:
        solver_status = "optimal"

    total_allocated = round(sum(a["allocated_units"] for a in allocations), 2)
    vehicles_used = sorted(
        veh_id for veh_id, load in veh_used_load.items() if load > 0.0
    )
    vehicle_utilization = [
        {
            "vehicle_id": v.vehicle_id,
            "home_warehouse": v.home_warehouse,
            "allocated_units": round(veh_used_load.get(v.vehicle_id, 0.0), 2),
            "effective_capacity": round(effective_caps[v.vehicle_id], 2),
            "utilization_pct": round(
                (veh_used_load.get(v.vehicle_id, 0.0) / effective_caps[v.vehicle_id]) * 100.0, 1
            )
            if effective_caps[v.vehicle_id] > 0.0
            else 0.0,
            "winter_equipped": v.winter_equipped,
        }
        for v in vehicles
    ]

    unmet_penalty = round(OBJECTIVE_WEIGHTS["unmet_demand_base"] * weighted_unmet, 2)
    imbalance_penalty = round(OBJECTIVE_WEIGHTS["service_imbalance"] * max_unmet_ratio, 2)
    time_penalty = round(OBJECTIVE_WEIGHTS["delivery_time"] * total_transit_hours, 2)
    demand_coverage_pct = _compute_coverage_pct(active_demands, unmet_demand)

    if solver_status == "optimal":
        notes = (
            f"Proven optimal LP allocation ({solver_engine}): all {total_allocated:.1f} shortage units "
            f"covered at minimum weighted delivery cost & transit time."
        )
    elif solver_status == "infeasible_service_targets":
        notes = (
            f"Physical LP optimum computed ({solver_engine}), but priority service-level targets "
            f"cannot be satisfied under current stock, fleet, and route limits."
        )
    else:
        notes = (
            f"Proven optimal LP allocation ({solver_engine}) under binding constraints; "
            f"{sum(unmet_demand.values()):.1f} units remain unfulfilled."
        )

    return {
        "solver_status": solver_status,
        "solver_engine": solver_engine,
        "proven_optimal": True,
        "allocations": allocations,
        "unmet_demand": unmet_demand,
        "total_allocated_units": total_allocated,
        "total_estimated_cost": round(total_cost, 2),
        "total_transit_unit_hours": round(total_transit_hours, 2),
        "weighted_unmet_demand": round(weighted_unmet, 2),
        "demand_coverage_pct": demand_coverage_pct,
        "vehicles_used": vehicles_used,
        "vehicle_utilization": vehicle_utilization,
        "objective_value": round(obj_val, 2),
        "objective_weights": OBJECTIVE_WEIGHTS,
        "objective_breakdown": {
            "weighted_unmet_penalty": unmet_penalty,
            "delivery_cost": round(total_cost, 2),
            "delivery_time_penalty": time_penalty,
            "service_imbalance_penalty": imbalance_penalty,
        },
        "binding_constraints": binding_constraints,
        "notes": notes,
    }


def _compute_coverage_pct(
    demands: list[DemandSpec], unmet_demand: dict[str, float]
) -> float:
    total_forecast = sum(max(0.0, d.forecast_demand) for d in demands)
    if total_forecast <= 1e-6:
        return 100.0
    total_unmet = sum(unmet_demand.values())
    fulfilled = max(0.0, total_forecast - total_unmet)
    return round(min(100.0, (fulfilled / total_forecast) * 100.0), 2)


def _check_priority_targets(
    demands: list[DemandSpec],
    unmet_demand: dict[str, float],
    targets: Optional[dict[str, float]],
) -> list[str]:
    if not targets:
        return []
    breaches: list[str] = []
    for tier, min_ratio in targets.items():
        tier_demands = [d for d in demands if d.priority == tier]
        if not tier_demands:
            continue
        tier_forecast = sum(max(0.0, d.forecast_demand) for d in tier_demands)
        if tier_forecast <= 1e-6:
            continue
        tier_unmet = sum(
            unmet_demand.get(f"{d.location_id}:{d.product_id}", 0.0)
            for d in tier_demands
        )
        achieved = max(0.0, tier_forecast - tier_unmet) / tier_forecast
        if achieved + 1e-4 < float(min_ratio):
            breaches.append(
                f"{tier}-priority coverage {achieved * 100:.1f}% below {float(min_ratio) * 100:.0f}% target"
            )
    return breaches
