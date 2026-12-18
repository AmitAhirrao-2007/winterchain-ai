"""Google OR-Tools Linear/MIP solver for WinterFlow cold-snap allocation."""

from typing import Any, Optional
from ortools.linear_solver import pywraplp


PRIORITY_WEIGHTS: dict[str, float] = {
    "High": 2.0,
    "Medium": 1.2,
    "Low": 1.0,
}

DEFAULT_ROUTE_COSTS: dict[tuple[str, str], float] = {
    ("WH-North", "Town A"): 4.2,
    ("WH-North", "Town B"): 3.1,
    ("WH-North", "Town C"): 6.4,
    ("WH-Central", "Town A"): 7.8,
    ("WH-Central", "Town B"): 3.3,
    ("WH-Central", "Town C"): 5.9,
}


def _create_solver() -> tuple[pywraplp.Solver, str]:
    """Create SCIP MIP/LP solver with clean fallback to GLOP."""
    for name in ("SCIP", "GLOP"):
        solver = pywraplp.Solver.CreateSolver(name)
        if solver is not None:
            return solver, name
    raise RuntimeError("Neither SCIP nor GLOP solver is available in OR-Tools.")


def _get_attr(obj: Any, key: str, default: Any = None) -> Any:
    if isinstance(obj, dict):
        return obj.get(key, default)
    return getattr(obj, key, default)


def solve_winterflow(
    demand_estimates: list[Any],
    warehouses: list[Any],
    vehicles: list[Any],
    route_constraints: Any = None,
    route_disruption_active: Optional[bool] = None,
    route_costs: Optional[dict[tuple[str, str], float]] = None,
) -> dict[str, Any]:
    """Solve constrained cold-snap supply allocation using Google OR-Tools.

    Minimizes priority-weighted unmet demand first and total delivery cost second,
    subject to demand balance, warehouse stock limits, scaled fleet capacity,
    and active corridor disruption constraints.
    """
    solver, solver_engine = _create_solver()
    infinity = solver.infinity()

    raw_cap_factor = _get_attr(route_constraints, "vehicle_capacity_factor", 1.0)
    cap_factor = (
        1.0
        if raw_cap_factor is None
        else max(0.0, min(1.0, float(raw_cap_factor)))
    )
    avoid_disrupted_no_gear = bool(
        _get_attr(route_constraints, "avoid_disrupted_routes_without_winter_gear", True)
    )
    disrupted_routes_raw = _get_attr(route_constraints, "disrupted_routes", []) or []
    disrupted_routes: set[str] = set(disrupted_routes_raw)

    if route_disruption_active is None:
        route_disruption_active = len(disrupted_routes) > 0
    elif route_disruption_active and "WH-North->Town A" not in disrupted_routes:
        disrupted_routes.add("WH-North->Town A")
    elif not route_disruption_active:
        disrupted_routes.clear()

    cost_lookup = dict(DEFAULT_ROUTE_COSTS)
    if route_costs:
        cost_lookup.update(route_costs)

    wh_ids = [_get_attr(wh, "warehouse_id") for wh in warehouses]
    wh_stock: dict[str, dict[str, float]] = {
        _get_attr(wh, "warehouse_id"): {
            k: float(v) for k, v in (_get_attr(wh, "available_stock", {}) or {}).items()
        }
        for wh in warehouses
    }
    wh_dispatch_cost: dict[str, float] = {
        _get_attr(wh, "warehouse_id"): float(_get_attr(wh, "dispatch_cost_per_unit", 2.5))
        for wh in warehouses
    }

    # Precompute scaled vehicle capacities per warehouse (total & winter-equipped)
    has_vehicles = len(vehicles) > 0
    wh_total_cap: dict[str, float] = {w: 0.0 for w in wh_ids}
    wh_winter_cap: dict[str, float] = {w: 0.0 for w in wh_ids}
    vehicle_slots: dict[str, list[dict[str, Any]]] = {w: [] for w in wh_ids}

    for v in vehicles:
        vid = _get_attr(v, "vehicle_id")
        home = _get_attr(v, "home_warehouse")
        eff_cap = float(_get_attr(v, "effective_capacity", 0.0)) * cap_factor
        winter = bool(_get_attr(v, "winter_equipped", True))
        if home in wh_total_cap:
            wh_total_cap[home] += eff_cap
            if winter:
                wh_winter_cap[home] += eff_cap
            vehicle_slots[home].append(
                {
                    "vehicle_id": vid,
                    "remaining_cap": eff_cap,
                    "max_cap": eff_cap,
                    "winter_equipped": winter,
                }
            )

    total_fleet_cap = sum(wh_total_cap.values()) if has_vehicles else infinity

    # Normalize demand items
    demands: list[dict[str, Any]] = []
    for dem in demand_estimates:
        loc_id = _get_attr(dem, "location_id")
        prod_id = _get_attr(dem, "product_id")
        forecast = float(_get_attr(dem, "forecast_demand", 0.0))
        avail = float(_get_attr(dem, "available_stock", 0.0))
        gap_raw = _get_attr(dem, "shortage_gap", None)
        req = float(gap_raw) if gap_raw is not None else max(0.0, forecast - avail)
        prio = str(_get_attr(dem, "priority", "Medium"))
        demands.append(
            {
                "location_id": loc_id,
                "product_id": prod_id,
                "forecast_demand": forecast,
                "available_stock": avail,
                "required_units": max(0.0, req),
                "priority": prio,
                "priority_weight": PRIORITY_WEIGHTS.get(prio, 1.2),
            }
        )

    # Decision Variables:
    # ship[(w, idx)] >= 0, unmet[idx] >= 0
    ship_vars: dict[tuple[str, int], pywraplp.Variable] = {}
    unmet_vars: dict[int, pywraplp.Variable] = {}

    for idx, dem in enumerate(demands):
        loc_id = dem["location_id"]
        prod_id = dem["product_id"]
        req = dem["required_units"]
        unmet_vars[idx] = solver.NumVar(0.0, req, f"unmet_{idx}")

        for w in wh_ids:
            # Hard Route Disruption Constraint:
            # When route_disruption_active == True, WH-North -> Town A is strictly blocked.
            if route_disruption_active and w == "WH-North" and loc_id == "Town A":
                ub = 0.0
            else:
                ub = min(req, wh_stock[w].get(prod_id, 0.0))
            ship_vars[(w, idx)] = solver.NumVar(0.0, max(0.0, ub), f"ship_{w}_{idx}")

    # 1. Demand Balance Constraints (per location & product)
    for idx, dem in enumerate(demands):
        ct = solver.Constraint(dem["required_units"], dem["required_units"], f"bal_{idx}")
        ct.SetCoefficient(unmet_vars[idx], 1.0)
        for w in wh_ids:
            ct.SetCoefficient(ship_vars[(w, idx)], 1.0)

    # 2. Warehouse Stock Limits (per warehouse & product)
    all_products = sorted({d["product_id"] for d in demands})
    for w in wh_ids:
        for prod in all_products:
            stock_limit = wh_stock[w].get(prod, 0.0)
            ct = solver.Constraint(0.0, stock_limit, f"stock_{w}_{prod}")
            for idx, dem in enumerate(demands):
                if dem["product_id"] == prod:
                    ct.SetCoefficient(ship_vars[(w, idx)], 1.0)

    # 3. Fleet / Vehicle Capacity Constraints
    if has_vehicles:
        # Global fleet cap
        ct_global = solver.Constraint(0.0, total_fleet_cap, "fleet_global_cap")
        for w in wh_ids:
            for idx in range(len(demands)):
                ct_global.SetCoefficient(ship_vars[(w, idx)], 1.0)

        # Per-warehouse vehicle pool cap & winter-gear corridor cap
        for w in wh_ids:
            ct_wh = solver.Constraint(0.0, wh_total_cap[w], f"fleet_wh_{w}")
            for idx in range(len(demands)):
                ct_wh.SetCoefficient(ship_vars[(w, idx)], 1.0)

            if avoid_disrupted_no_gear and disrupted_routes:
                ct_winter = solver.Constraint(0.0, wh_winter_cap[w], f"fleet_winter_{w}")
                has_disrupted_for_w = False
                for idx, dem in enumerate(demands):
                    route_key = f"{w}->{dem['location_id']}"
                    if route_key in disrupted_routes and not (
                        route_disruption_active and w == "WH-North" and dem["location_id"] == "Town A"
                    ):
                        ct_winter.SetCoefficient(ship_vars[(w, idx)], 1.0)
                        has_disrupted_for_w = True
                if not has_disrupted_for_w:
                    ct_winter.SetBounds(0.0, infinity)

    # 4. Objective Function:
    # Minimize 1000 * priority_weight * unmet + unit_cost * ship
    objective = solver.Objective()
    for idx, dem in enumerate(demands):
        objective.SetCoefficient(unmet_vars[idx], 1000.0 * dem["priority_weight"])
        loc_id = dem["location_id"]
        for w in wh_ids:
            unit_cost = cost_lookup.get((w, loc_id), wh_dispatch_cost.get(w, 2.5))
            objective.SetCoefficient(ship_vars[(w, idx)], unit_cost)
    objective.SetMinimization()

    status_code = solver.Solve()
    status_map = {
        pywraplp.Solver.OPTIMAL: "optimal",
        pywraplp.Solver.FEASIBLE: "feasible",
        pywraplp.Solver.INFEASIBLE: "infeasible",
        pywraplp.Solver.UNBOUNDED: "infeasible",
        pywraplp.Solver.ABNORMAL: "infeasible",
        pywraplp.Solver.NOT_SOLVED: "infeasible",
    }
    solver_status = status_map.get(status_code, "infeasible")

    # Extract allocations and pack cleanly onto eligible warehouse vehicles
    allocations: list[dict[str, Any]] = []
    unmet_demand: dict[str, float] = {}
    vehicles_used: set[str] = set()
    total_delivery_cost = 0.0
    total_shipped = 0.0
    total_unmet_demand = 0.0
    weighted_unmet_demand = 0.0

    # Sort demand indices: disrupted routes first so winter-equipped vehicles are allocated to them first
    ordered_indices = sorted(
        range(len(demands)),
        key=lambda i: (
            -demands[i]["priority_weight"],
            demands[i]["location_id"],
            demands[i]["product_id"],
        ),
    )

    # Two-pass vehicle packing:
    # Pass 1 assigns winter-required (disrupted) shipments to winter_equipped vehicles first
    # so clear routes never starve disrupted routes of winterized fleet capacity.
    pending_shipments: list[dict[str, Any]] = []
    for idx in ordered_indices:
        dem = demands[idx]
        loc_id = dem["location_id"]
        prod_id = dem["product_id"]
        unmet_val = round(max(0.0, float(unmet_vars[idx].solution_value())), 2)
        if unmet_val > 0.01:
            key = f"{loc_id}:{prod_id}"
            unmet_demand[key] = unmet_val
            total_unmet_demand += unmet_val
            weighted_unmet_demand += unmet_val * dem["priority_weight"]

        for w in wh_ids:
            ship_val = float(ship_vars[(w, idx)].solution_value())
            if ship_val <= 1e-4:
                continue
            route_key = f"{w}->{loc_id}"
            needs_winter = bool(avoid_disrupted_no_gear and route_key in disrupted_routes)
            pending_shipments.append(
                {
                    "warehouse_id": w,
                    "location_id": loc_id,
                    "product_id": prod_id,
                    "ship_val": ship_val,
                    "unit_cost": cost_lookup.get((w, loc_id), wh_dispatch_cost.get(w, 2.5)),
                    "needs_winter": needs_winter,
                }
            )

    # Sort so needs_winter=True shipments are packed before clear shipments
    pending_shipments.sort(key=lambda item: (0 if item["needs_winter"] else 1))

    for item in pending_shipments:
        w = item["warehouse_id"]
        loc_id = item["location_id"]
        prod_id = item["product_id"]
        ship_val = item["ship_val"]
        unit_cost = item["unit_cost"]
        needs_winter = item["needs_winter"]

        if has_vehicles:
            rem_to_assign = ship_val
            slots = vehicle_slots.get(w, [])
            sorted_slots = sorted(
                slots,
                key=lambda s: (
                    0 if (s["winter_equipped"] if needs_winter else not s["winter_equipped"]) else 1,
                    -s["remaining_cap"],
                ),
            )
            for slot in sorted_slots:
                if rem_to_assign <= 1e-4:
                    break
                if needs_winter and not slot["winter_equipped"]:
                    continue
                if slot["remaining_cap"] <= 1e-4:
                    continue
                chunk = min(rem_to_assign, slot["remaining_cap"])
                slot["remaining_cap"] -= chunk
                rem_to_assign -= chunk

                chunk_rounded = round(chunk, 2)
                if chunk_rounded <= 0.0:
                    continue
                leg_cost = round(chunk_rounded * unit_cost, 2)
                vehicles_used.add(slot["vehicle_id"])
                total_shipped += chunk_rounded
                total_delivery_cost += leg_cost
                allocations.append(
                    {
                        "warehouse_id": w,
                        "location_id": loc_id,
                        "product_id": prod_id,
                        "allocated_units": chunk_rounded,
                        "vehicle_id": slot["vehicle_id"],
                        "estimated_cost": leg_cost,
                    }
                )
        else:
            qty_rounded = round(ship_val, 2)
            leg_cost = round(qty_rounded * unit_cost, 2)
            total_shipped += qty_rounded
            total_delivery_cost += leg_cost
            allocations.append(
                {
                    "warehouse_id": w,
                    "location_id": loc_id,
                    "product_id": prod_id,
                    "allocated_units": qty_rounded,
                    "vehicle_id": None,
                    "estimated_cost": leg_cost,
                }
            )

    total_shipped = round(total_shipped, 2)
    total_unmet_demand = round(total_unmet_demand, 2)
    weighted_unmet_demand = round(weighted_unmet_demand, 2)
    total_delivery_cost = round(total_delivery_cost, 2)

    total_forecast_demand = sum(d["forecast_demand"] for d in demands)
    demand_coverage_pct = (
        round(
            max(
                0.0,
                min(100.0, ((total_forecast_demand - total_unmet_demand) / total_forecast_demand) * 100.0),
            ),
            2,
        )
        if total_forecast_demand > 0.0
        else 100.0
    )

    # Post-solve capacity violation audit (assert 0 violations)
    capacity_violations = 0
    vehicle_used_totals: dict[str, float] = {}
    wh_prod_used_totals: dict[tuple[str, str], float] = {}
    for alloc in allocations:
        if alloc["vehicle_id"]:
            vehicle_used_totals[alloc["vehicle_id"]] = (
                vehicle_used_totals.get(alloc["vehicle_id"], 0.0) + alloc["allocated_units"]
            )
        wp_key = (alloc["warehouse_id"], alloc["product_id"])
        wh_prod_used_totals[wp_key] = wh_prod_used_totals.get(wp_key, 0.0) + alloc["allocated_units"]

    if has_vehicles:
        for w in wh_ids:
            for slot in vehicle_slots[w]:
                used = vehicle_used_totals.get(slot["vehicle_id"], 0.0)
                if used > slot["max_cap"] + 0.05:
                    capacity_violations += 1
        if total_shipped > total_fleet_cap + 0.05:
            capacity_violations += 1

    for (w, prod), used in wh_prod_used_totals.items():
        if used > wh_stock[w].get(prod, 0.0) + 0.05:
            capacity_violations += 1

    assert capacity_violations == 0, f"Capacity violation detected: {capacity_violations}"

    # Binding constraints explanation
    binding_constraints: list[str] = []
    if total_unmet_demand > 0.0:
        if route_disruption_active:
            binding_constraints.append("Route WH-North → Town A disrupted (0 units permitted)")
        if has_vehicles and cap_factor < 1.0:
            binding_constraints.append(f"Fleet capacity capped at {round(cap_factor * 100)}%")
        for w in wh_ids:
            if has_vehicles and wh_total_cap[w] > 0 and sum(
                a["allocated_units"] for a in allocations if a["warehouse_id"] == w
            ) >= wh_total_cap[w] - 0.5:
                binding_constraints.append(f"{w} vehicle fleet at 100% utilization")
        for (w, prod), used in wh_prod_used_totals.items():
            stock_avail = wh_stock[w].get(prod, 0.0)
            if stock_avail > 0 and used >= stock_avail - 0.5:
                binding_constraints.append(f"{w} {prod} inventory exhausted")

    notes = (
        f"OR-Tools {solver_engine} {solver_status} solution · "
        f"Coverage {demand_coverage_pct:.1f}% · "
        f"Capacity violations: {capacity_violations}."
    )
    if binding_constraints:
        notes += " Constraints: " + "; ".join(binding_constraints[:3]) + "."

    return {
        "solver_status": solver_status,
        "data_source": "synthetic_demo",
        "allocations": allocations,
        "unmet_demand": unmet_demand,
        "total_allocated_units": total_shipped,
        "total_estimated_cost": total_delivery_cost,
        "vehicles_used": sorted(vehicles_used),
        "notes": notes,
        "total_shipped": total_shipped,
        "total_unmet_demand": total_unmet_demand,
        "weighted_unmet_demand": weighted_unmet_demand,
        "demand_coverage_pct": demand_coverage_pct,
        "total_delivery_cost": total_delivery_cost,
        "capacity_violations": capacity_violations,
        "binding_constraints": binding_constraints,
    }
