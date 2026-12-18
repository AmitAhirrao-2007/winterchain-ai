"""Comprehensive constraint and edge-case tests for WinterFlow optimizer."""

from fastapi.testclient import TestClient

from backend.main import app
from backend.winterflow_optimizer import (
    DemandSpec,
    RouteSpec,
    VehicleSpec,
    WarehouseSpec,
    solve_winterflow,
)


def _assert_feasible(result: dict, warehouses: list[WarehouseSpec], vehicles: list[VehicleSpec], cap_factor: float, demands: list[DemandSpec], blocked_routes: set[tuple[str, str]] | None = None) -> None:
    wh_stock = {w.warehouse_id: dict(w.available_stock) for w in warehouses}
    veh_caps = {v.vehicle_id: v.effective_capacity * cap_factor for v in vehicles}
    wh_used: dict[tuple[str, str], float] = {}
    veh_used: dict[str, float] = {}
    dem_used: dict[tuple[str, str], float] = {}

    for alloc in result["allocations"]:
        qty = alloc["allocated_units"]
        assert qty >= 0.0
        w, l, p, v = alloc["warehouse_id"], alloc["location_id"], alloc["product_id"], alloc["vehicle_id"]
        if blocked_routes:
            assert (w, l) not in blocked_routes, f"Shipment used blocked route {(w, l)}"
        wh_used[(w, p)] = wh_used.get((w, p), 0.0) + qty
        if v:
            veh_used[v] = veh_used.get(v, 0.0) + qty
        dem_used[(l, p)] = dem_used.get((l, p), 0.0) + qty

    for (w, p), used in wh_used.items():
        assert used <= wh_stock[w].get(p, 0.0) + 1e-4
    for v, used in veh_used.items():
        assert used <= veh_caps[v] + 1e-4
    for d in demands:
        assert dem_used.get((d.location_id, d.product_id), 0.0) <= d.shortage_gap + 0.05


def test_sufficient_inventory_optimal() -> None:
    demands = [
        DemandSpec("Town A", "heating_oil", 200.0, 80.0, 120.0, "High", 3.0),
        DemandSpec("Town B", "heating_oil", 150.0, 100.0, 50.0, "Medium", 2.0),
    ]
    warehouses = [WarehouseSpec("WH-North", {"heating_oil": 300.0}, 2.5)]
    vehicles = [VehicleSpec("TRK-01", "WH-North", 250.0, True)]
    routes = {
        ("WH-North", "Town A"): RouteSpec("WH-North", "Town A", 4.0, 2.0, False, True),
        ("WH-North", "Town B"): RouteSpec("WH-North", "Town B", 3.0, 1.5, False, True),
    }
    res = solve_winterflow(demands, warehouses, vehicles, routes, set(), 8.0, True, 1.0)
    assert res["solver_status"] == "optimal"
    assert res["proven_optimal"] is True
    assert res["total_allocated_units"] == 170.0
    assert res["unmet_demand"] == {}
    _assert_feasible(res, warehouses, vehicles, 1.0, demands)


def test_insufficient_inventory_prioritizes_high_over_low() -> None:
    demands = [
        DemandSpec("Town Low", "heating_oil", 200.0, 0.0, 200.0, "Low", 1.0),
        DemandSpec("Town High", "heating_oil", 200.0, 0.0, 200.0, "High", 3.0),
    ]
    warehouses = [WarehouseSpec("WH-1", {"heating_oil": 220.0}, 2.0)]
    vehicles = [VehicleSpec("V-1", "WH-1", 500.0, True)]
    routes = {
        ("WH-1", "Town Low"): RouteSpec("WH-1", "Town Low", 2.0, 1.0, False, True),
        ("WH-1", "Town High"): RouteSpec("WH-1", "Town High", 2.5, 1.2, False, True),
    }
    res = solve_winterflow(demands, warehouses, vehicles, routes, set(), 8.0, True, 1.0)
    assert res["solver_status"] == "optimal_with_unmet_demand"
    assert res["total_allocated_units"] == 220.0
    assert "Town High:heating_oil" not in res["unmet_demand"]
    assert res["unmet_demand"]["Town Low:heating_oil"] == 180.0
    assert any("exhausted" in bc for bc in res["binding_constraints"])
    _assert_feasible(res, warehouses, vehicles, 1.0, demands)


def test_zero_inventory_and_zero_vehicle_capacity() -> None:
    demands = [DemandSpec("Town A", "heating_oil", 150.0, 50.0, 100.0, "High", 3.0)]
    wh_zero = [WarehouseSpec("WH-1", {"heating_oil": 0.0}, 2.0)]
    vehicles = [VehicleSpec("V-1", "WH-1", 200.0, True)]

    res_zero_stock = solve_winterflow(demands, wh_zero, vehicles, {}, set(), 8.0, True, 1.0)
    assert res_zero_stock["total_allocated_units"] == 0.0
    assert res_zero_stock["unmet_demand"]["Town A:heating_oil"] == 100.0
    assert len(res_zero_stock["binding_constraints"]) > 0

    wh_ok = [WarehouseSpec("WH-1", {"heating_oil": 500.0}, 2.0)]
    res_zero_cap = solve_winterflow(demands, wh_ok, vehicles, {}, set(), 8.0, True, 0.0)
    assert res_zero_cap["total_allocated_units"] == 0.0
    assert res_zero_cap["unmet_demand"]["Town A:heating_oil"] == 100.0
    assert any("Zero usable vehicle capacity" in b for b in res_zero_cap["binding_constraints"])


def test_no_available_routes() -> None:
    demands = [DemandSpec("Town A", "heating_oil", 150.0, 50.0, 100.0, "High", 3.0)]
    warehouses = [WarehouseSpec("WH-1", {"heating_oil": 500.0}, 2.0)]
    vehicles = [VehicleSpec("V-1", "WH-1", 300.0, False)]
    routes = {
        ("WH-1", "Town A"): RouteSpec("WH-1", "Town A", 3.0, 2.0, disrupted=True, available=True),
    }
    res = solve_winterflow(demands, warehouses, vehicles, routes, {"WH-1->Town A"}, 8.0, True, 1.0)
    assert res["total_allocated_units"] == 0.0
    assert res["unmet_demand"]["Town A:heating_oil"] == 100.0
    _assert_feasible(res, warehouses, vehicles, 1.0, demands, blocked_routes={("WH-1", "Town A")})

    # Route closed completely even for winter-equipped vehicle
    vehicles_winter = [VehicleSpec("V-2", "WH-1", 300.0, True)]
    routes_closed = {
        ("WH-1", "Town A"): RouteSpec("WH-1", "Town A", 3.0, 2.0, disrupted=True, available=False),
    }
    res_closed = solve_winterflow(demands, warehouses, vehicles_winter, routes_closed, set(), 8.0, True, 1.0)
    assert res_closed["total_allocated_units"] == 0.0
    assert any("closed" in b for b in res_closed["binding_constraints"])


def test_multiple_warehouses_serving_one_town_picks_cheaper_first() -> None:
    demands = [DemandSpec("Town A", "heating_oil", 200.0, 0.0, 200.0, "High", 3.0)]
    warehouses = [
        WarehouseSpec("WH-Expensive", {"heating_oil": 200.0}, 9.0),
        WarehouseSpec("WH-Cheap", {"heating_oil": 120.0}, 2.0),
    ]
    vehicles = [
        VehicleSpec("V-Exp", "WH-Expensive", 300.0, True),
        VehicleSpec("V-Cheap", "WH-Cheap", 300.0, True),
    ]
    routes = {
        ("WH-Expensive", "Town A"): RouteSpec("WH-Expensive", "Town A", 9.0, 4.0, False, True),
        ("WH-Cheap", "Town A"): RouteSpec("WH-Cheap", "Town A", 2.0, 1.5, False, True),
    }
    res = solve_winterflow(demands, warehouses, vehicles, routes, set(), 8.0, True, 1.0)
    assert res["solver_status"] == "optimal"
    assert res["total_allocated_units"] == 200.0
    by_wh = {a["warehouse_id"]: a["allocated_units"] for a in res["allocations"]}
    assert by_wh["WH-Cheap"] == 120.0
    assert by_wh["WH-Expensive"] == 80.0
    _assert_feasible(res, warehouses, vehicles, 1.0, demands)


def test_api_empty_and_invalid_optimization_requests() -> None:
    with TestClient(app) as client:
        # Empty demand_estimates -> 422
        assert (
            client.post(
                "/plan/optimize",
                json={
                    "demand_estimates": [],
                    "warehouses": [{"warehouse_id": "WH-1", "available_stock": {"heating_oil": 100}}],
                },
            ).status_code
            == 422
        )
        # Negative warehouse stock -> 422
        assert (
            client.post(
                "/plan/optimize",
                json={
                    "demand_estimates": [
                        {"location_id": "Town A", "product_id": "heating_oil", "forecast_demand": 100}
                    ],
                    "warehouses": [{"warehouse_id": "WH-1", "available_stock": {"heating_oil": -5}}],
                },
            ).status_code
            == 422
        )
        # Zero shortage gap -> trivial optimal with 0 shipments
        ok_res = client.post(
            "/plan/optimize",
            json={
                "demand_estimates": [
                    {
                        "location_id": "Town A",
                        "product_id": "heating_oil",
                        "forecast_demand": 100,
                        "available_stock": 120,
                        "shortage_gap": 0,
                        "priority": "High",
                    }
                ],
                "warehouses": [{"warehouse_id": "WH-1", "available_stock": {"heating_oil": 100}}],
                "vehicles": [{"vehicle_id": "V-1", "home_warehouse": "WH-1", "effective_capacity": 100, "winter_equipped": True}],
            },
        )
        assert ok_res.status_code == 200
        assert ok_res.json()["solver_status"] == "optimal"
        assert ok_res.json()["total_allocated_units"] == 0.0
