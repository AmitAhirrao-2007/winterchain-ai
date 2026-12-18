"""End-to-end API, scenario integration, Lambda ASGI, and AWS fallback tests."""

from fastapi.testclient import TestClient

from backend.lambda_handler import handler as lambda_handler
from backend.main import app


def _run_scenario_workflow(client: TestClient, scenario_id: str, stock_scale: float = 1.0) -> tuple[dict, dict]:
    sc_res = client.get(f"/scenarios/{scenario_id}")
    assert sc_res.status_code == 200
    sc = sc_res.json()

    items = [
        {
            "location_id": loc["location_id"],
            "product_id": prod,
            "available_stock": loc["current_stock"][prod],
            "base_demand": loc["base_demand"][prod],
            "lead_time_hours": loc["lead_time_hours"],
        }
        for loc in sc["locations"]
        for prod in sc["products"]
    ]
    risk_res = client.post(
        "/risk/estimate",
        json={
            "cold_severity": sc["weather"]["cold_severity"],
            "fog_density": sc["weather"]["fog_density"],
            "temperature_c": sc["weather"]["temperature_c"],
            "route_disruption_active": sc["weather"]["route_disruption_active"],
            "items": items,
        },
    )
    assert risk_res.status_code == 200
    risk_data = risk_res.json()

    routes = [
        {
            "warehouse_id": wh_id,
            "location_id": loc["location_id"],
            "cost_per_unit": rt["cost_per_unit"],
            "travel_time_hours": rt["travel_time_hours"],
            "disrupted": sc["weather"]["route_disruption_active"] and rt["disrupted"],
            "available": True,
        }
        for loc in sc["locations"]
        for wh_id, rt in loc["warehouse_routes"].items()
    ]
    warehouses = [
        {
            "warehouse_id": wh["warehouse_id"],
            "available_stock": {k: round(v * stock_scale, 2) for k, v in wh["available_stock"].items()},
            "dispatch_cost_per_unit": wh["dispatch_cost_per_unit"],
        }
        for wh in sc["warehouses"]
    ]

    opt_res = client.post(
        "/plan/optimize",
        json={
            "demand_estimates": [
                {
                    "location_id": e["location_id"],
                    "product_id": e["product_id"],
                    "forecast_demand": e["forecast_demand"],
                    "available_stock": e["available_stock"],
                    "shortage_gap": e["shortage_gap"],
                    "priority": next(l["priority"] for l in sc["locations"] if l["location_id"] == e["location_id"]),
                    "priority_weight": next(l["priority_weight"] for l in sc["locations"] if l["location_id"] == e["location_id"]),
                }
                for e in risk_data["estimates"]
            ],
            "warehouses": warehouses,
            "vehicles": [
                {
                    "vehicle_id": v["vehicle_id"],
                    "home_warehouse": v["home_warehouse"],
                    "effective_capacity": v["base_capacity"],
                    "winter_equipped": v["winter_equipped"],
                }
                for v in sc["vehicles"]
            ],
            "routes": routes,
            "route_constraints": {
                "max_route_hours": sc["route_constraints"]["max_route_hours"],
                "avoid_disrupted_routes_without_winter_gear": sc["route_constraints"]["avoid_disrupted_routes_without_winter_gear"],
                "vehicle_capacity_factor": sc["weather"]["vehicle_capacity_factor"],
                "disrupted_routes": [f"{rt['warehouse_id']}->{rt['location_id']}" for rt in routes if rt["disrupted"]],
                "min_priority_fulfillment_ratio": sc["route_constraints"].get("min_priority_fulfillment_ratio"),
            },
        },
    )
    assert opt_res.status_code == 200
    return risk_data, opt_res.json()


def test_health_and_scenario_endpoints() -> None:
    with TestClient(app) as client:
        health = client.get("/health")
        assert health.status_code == 200
        body = health.json()
        assert body["status"] == "ok"
        assert body["model_loaded"] is True

        listing = client.get("/scenarios")
        assert listing.status_code == 200
        ids = [s["scenario_id"] for s in listing.json()["scenarios"]]
        assert {"mild_baseline", "default_cold_snap", "extreme_blizzard_infeasible"}.issubset(ids)

        assert client.get("/scenarios/nonexistent_scenario").status_code == 404
        assert client.get("/scenarios/bad$id").status_code == 400


def test_three_core_scenarios_end_to_end() -> None:
    with TestClient(app) as client:
        # Scenario 1: Normal winter (mild_baseline)
        mild_risk, mild_opt = _run_scenario_workflow(client, "mild_baseline")
        assert mild_opt["solver_status"] == "optimal"
        assert mild_opt["proven_optimal"] is True
        assert mild_opt["demand_coverage_pct"] == 100.0
        assert mild_opt["unmet_demand"] == {}

        # Scenario 2: Severe cold snap (default_cold_snap)
        cold_risk, cold_opt = _run_scenario_workflow(client, "default_cold_snap")
        assert cold_risk["summary"]["total_forecast_demand"] > mild_risk["summary"]["total_forecast_demand"]
        assert cold_risk["summary"]["highest_risk_level"] == "High"
        assert cold_opt["total_allocated_units"] > 0.0
        assert cold_opt["proven_optimal"] is True

        # Scenario 3: Extreme supply shortage (extreme_blizzard_infeasible + tight stock)
        ext_risk, ext_opt = _run_scenario_workflow(client, "extreme_blizzard_infeasible", stock_scale=0.35)
        assert ext_risk["summary"]["total_shortage_gap"] > cold_risk["summary"]["total_shortage_gap"]
        assert ext_opt["solver_status"] in ("infeasible_service_targets", "optimal_with_unmet_demand")
        assert sum(ext_opt["unmet_demand"].values()) > 0.0
        assert len(ext_opt["binding_constraints"]) > 0


def test_aws_alert_and_snapshot_local_simulation_and_lambda_asgi() -> None:
    with TestClient(app) as client:
        aws_st = client.get("/aws/status")
        assert aws_st.status_code == 200
        assert "sns_ready" in aws_st.json()

        alert_res = client.post(
            "/alerts/test",
            json={"location_id": "Town C", "risk_level": "High", "shortage_gap": 140.0},
        )
        assert alert_res.status_code == 200
        alert_body = alert_res.json()
        assert alert_body["status"] in ("simulated", "sent")
        assert alert_body["data_source"] == "synthetic_demo"

        snap_res = client.post("/scenarios/default_cold_snap/snapshot")
        assert snap_res.status_code == 200
        assert snap_res.json()["status"] in ("simulated", "uploaded")

    # Verify AWS API Gateway v2 HTTP API event through Mangum ASGI lambda_handler
    apigw_event = {
        "version": "2.0",
        "routeKey": "GET /health",
        "rawPath": "/health",
        "rawQueryString": "",
        "headers": {"accept": "application/json"},
        "requestContext": {
            "http": {
                "method": "GET",
                "path": "/health",
                "protocol": "HTTP/1.1",
                "sourceIp": "127.0.0.1",
                "userAgent": "pytest",
            }
        },
        "isBase64Encoded": False,
    }
    resp = lambda_handler(apigw_event, None)
    assert resp["statusCode"] == 200
    assert '"model_loaded":true' in resp["body"].replace(" ", "")
