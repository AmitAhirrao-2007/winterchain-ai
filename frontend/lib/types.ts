export type RiskLevel = "Low" | "Medium" | "High";
export type PriorityLevel = "High" | "Medium" | "Low";

export interface HealthResponse {
  status: string;
  model_loaded: boolean;
  model_version: string;
  data_source: string;
}

export interface WarehouseRoute {
  distance_km: number;
  cost_per_unit: number;
  travel_time_hours: number;
  disrupted: boolean;
}

export interface ScenarioWeather {
  cold_severity: number;
  fog_density: number;
  temperature_c: number;
  route_disruption_active: boolean;
  vehicle_capacity_factor: number;
}

export interface ScenarioWarehouse {
  warehouse_id: string;
  name: string;
  lat: number;
  lon: number;
  available_stock: Record<string, number>;
  dispatch_cost_per_unit: number;
}

export interface ScenarioLocation {
  location_id: string;
  name: string;
  priority: PriorityLevel;
  priority_weight: number;
  lat: number;
  lon: number;
  lead_time_hours: number;
  current_stock: Record<string, number>;
  base_demand: Record<string, number>;
  warehouse_routes: Record<string, WarehouseRoute>;
}

export interface ScenarioVehicle {
  vehicle_id: string;
  home_warehouse: string;
  base_capacity: number;
  effective_capacity: number;
  winter_equipped: boolean;
}

export interface ScenarioRouteConstraints {
  max_route_hours: number;
  min_priority_fulfillment_ratio?: Record<string, number>;
  avoid_disrupted_routes_without_winter_gear: boolean;
}

export interface ScenarioData {
  scenario_id: string;
  name: string;
  description: string;
  data_source: string;
  timestamp: string;
  products: string[];
  weather: ScenarioWeather;
  warehouses: ScenarioWarehouse[];
  locations: ScenarioLocation[];
  vehicles: ScenarioVehicle[];
  route_constraints: ScenarioRouteConstraints;
}

export interface RiskEstimateItem {
  location_id: string;
  product_id: string;
  forecast_demand: number;
  available_stock: number;
  shortage_gap: number;
  risk_score: number;
  risk_level: RiskLevel;
  main_factors: string[];
}

export interface RiskEstimateResponse {
  data_source: string;
  model_version: string;
  uncertainty_std: number;
  estimates: RiskEstimateItem[];
  summary: {
    locations_evaluated: number;
    total_forecast_demand: number;
    total_available_stock: number;
    total_shortage_gap: number;
    highest_risk_level: RiskLevel;
  };
}

export interface AllocationItem {
  warehouse_id: string;
  location_id: string;
  product_id: string;
  allocated_units: number;
  vehicle_id: string | null;
  estimated_cost: number;
}

export interface OptimizePlanResponse {
  solver_status: string;
  data_source: string;
  allocations: AllocationItem[];
  unmet_demand: Record<string, number>;
  total_allocated_units: number;
  total_estimated_cost: number;
  vehicles_used: string[];
  notes: string;
  total_shipped?: number;
  total_unmet_demand?: number;
  weighted_unmet_demand?: number;
  demand_coverage_pct?: number;
  total_delivery_cost?: number;
  capacity_violations?: number;
  binding_constraints?: string[];
}

export interface AlertTestResponse {
  status: string;
  message: string;
  data_source: string;
}

export interface WhatIfControls {
  cold_severity: number;
  fog_density: number;
  vehicle_capacity_factor: number;
  route_disruption_active: boolean;
  temperature_c: number;
}

export interface TownRollup {
  location_id: string;
  priority: PriorityLevel;
  forecast_demand: number;
  available_stock: number;
  shortage_gap: number;
  risk_score: number;
  risk_level: RiskLevel;
  main_factors: string[];
}
