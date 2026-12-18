import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTownRollups,
  deriveTemperatureC,
  formatProductName,
} from "../lib/api.ts";

test("deriveTemperatureC matches WinterSignal generator formula", () => {
  assert.equal(deriveTemperatureC(0.0), 4.5);
  assert.equal(deriveTemperatureC(0.5), -12.0);
  assert.equal(deriveTemperatureC(0.85), -23.5);
});

test("formatProductName formats known and unknown product IDs", () => {
  assert.equal(formatProductName("heating_oil"), "Heating Oil");
  assert.equal(formatProductName("thermal_blankets"), "Thermal Blankets");
  assert.equal(formatProductName("snow_chains"), "Snow Chains");
});

test("buildTownRollups aggregates demand, stock, risk, and TreeSHAP contributions", () => {
  const scenario = {
    scenario_id: "test",
    name: "Test",
    description: "Test",
    data_source: "synthetic_demo",
    timestamp: "2026-01-16T06:00:00Z",
    products: ["heating_oil", "medicine_kits"],
    weather: {
      cold_severity: 0.85,
      fog_density: 0.65,
      temperature_c: -22.5,
      route_disruption_active: true,
      vehicle_capacity_factor: 0.7,
    },
    warehouses: [],
    locations: [
      {
        location_id: "Town A",
        name: "Town A",
        priority: "High",
        priority_weight: 3,
        lat: 46.7,
        lon: -88.4,
        lead_time_hours: 14,
        current_stock: { heating_oil: 100, medicine_kits: 40 },
        base_demand: { heating_oil: 210, medicine_kits: 65 },
        warehouse_routes: {},
      },
      {
        location_id: "Town B",
        name: "Town B",
        priority: "Medium",
        priority_weight: 2,
        lat: 46.1,
        lon: -86.9,
        lead_time_hours: 8,
        current_stock: { heating_oil: 240, medicine_kits: 90 },
        base_demand: { heating_oil: 150, medicine_kits: 50 },
        warehouse_routes: {},
      },
    ],
    vehicles: [],
    route_constraints: {
      max_route_hours: 8,
      avoid_disrupted_routes_without_winter_gear: true,
    },
  };

  const estimates = [
    {
      location_id: "Town A",
      product_id: "heating_oil",
      forecast_demand: 350,
      available_stock: 100,
      shortage_gap: 250,
      risk_score: 0.92,
      risk_level: "High",
      main_factors: ["Cold Severity (0.85) associated with +90.0 u model forecast shift"],
      feature_contributions: [
        {
          feature: "cold_severity",
          label: "Cold Severity",
          feature_value: 0.85,
          shap_value: 90.0,
          direction: "increases_demand",
        },
      ],
    },
    {
      location_id: "Town A",
      product_id: "medicine_kits",
      forecast_demand: 100,
      available_stock: 40,
      shortage_gap: 60,
      risk_score: 0.81,
      risk_level: "High",
      main_factors: ["Cold Severity (0.85) associated with +20.0 u model forecast shift"],
      feature_contributions: [
        {
          feature: "cold_severity",
          label: "Cold Severity",
          feature_value: 0.85,
          shap_value: 20.0,
          direction: "increases_demand",
        },
      ],
    },
    {
      location_id: "Town B",
      product_id: "heating_oil",
      forecast_demand: 200,
      available_stock: 240,
      shortage_gap: 0,
      risk_score: 0.12,
      risk_level: "Low",
      main_factors: [],
      feature_contributions: [],
    },
  ];

  const allRollups = buildTownRollups(scenario, estimates, "all");
  assert.equal(allRollups.length, 2);
  assert.equal(allRollups[0].location_id, "Town A");
  assert.equal(allRollups[0].forecast_demand, 450);
  assert.equal(allRollups[0].shortage_gap, 310);
  assert.equal(allRollups[0].risk_level, "High");
  assert.equal(allRollups[0].feature_contributions[0].shap_value, 110);

  const medRollup = buildTownRollups(scenario, estimates, "medicine_kits");
  assert.equal(medRollup[0].forecast_demand, 100);
});
