export type RiskLevel = "Low" | "Medium" | "High";
export type PriorityLevel = "High" | "Medium" | "Low";
export type ApprovalStatus = "pending" | "approved" | "rejected";

export interface HealthResponse {
  status: string;
  model_loaded: boolean;
  model_version: string;
  data_source: string;
  optimizer_engine?: string;
  aws_sns_ready?: boolean;
  aws_s3_ready?: boolean;
}

export interface AwsStatusResponse {
  data_source: string;
  region: string;
  credentials_configured: boolean;
  sns_topic_configured: boolean;
  sns_ready: boolean;
  s3_bucket_configured: boolean;
  s3_ready: boolean;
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

export interface FeatureContribution {
  feature: string;
  label: string;
  feature_value: number;
  shap_value: number;
  direction: "increases_demand" | "decreases_demand" | "neutral";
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
  feature_contributions?: FeatureContribution[];
}

export interface RiskEstimateResponse {
  data_source: string;
  model_version: string;
  uncertainty_std: number;
  explainability_method?: string;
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

export interface VehicleUtilizationItem {
  vehicle_id: string;
  home_warehouse: string;
  allocated_units: number;
  effective_capacity: number;
  utilization_pct: number;
  winter_equipped: boolean;
}

export interface ObjectiveBreakdown {
  weighted_unmet_penalty: number;
  delivery_cost: number;
  delivery_time_penalty: number;
  service_imbalance_penalty: number;
}

export interface OptimizePlanResponse {
  solver_status: string;
  solver_engine?: string;
  proven_optimal?: boolean;
  data_source: string;
  allocations: AllocationItem[];
  unmet_demand: Record<string, number>;
  total_allocated_units: number;
  total_estimated_cost: number;
  total_transit_unit_hours?: number;
  weighted_unmet_demand?: number;
  demand_coverage_pct?: number;
  vehicles_used: string[];
  vehicle_utilization?: VehicleUtilizationItem[];
  objective_value?: number;
  objective_weights?: Record<string, number>;
  objective_breakdown?: ObjectiveBreakdown;
  binding_constraints?: string[];
  notes: string;
  total_shipped?: number;
  total_unmet_demand?: number;
  total_delivery_cost?: number;
  capacity_violations?: number;
}

export interface AlertTestResponse {
  status: string;
  mode: string;
  sns_configured: boolean;
  credentials_configured: boolean;
  message_id?: string | null;
  timestamp: string;
  message: string;
  reason?: string | null;
  data_source: string;
  alert_payload?: Record<string, unknown>;
}

export interface SnapshotUploadResponse {
  status: string;
  mode: string;
  s3_configured: boolean;
  credentials_configured: boolean;
  s3_key: string;
  timestamp: string;
  message: string;
}

export interface WhatIfControls {
  cold_severity: number;
  fog_density: number;
  vehicle_capacity_factor: number;
  route_disruption_active: boolean;
  temperature_c: number;
  warehouse_stock_factor: number;
  location_demand_factor: number;
  closed_routes: string[];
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
  feature_contributions: FeatureContribution[];
}

export interface SimulationBaseline {
  demand_coverage_pct: number;
  total_forecast_demand: number;
  total_allocated_units: number;
  total_unmet_units: number;
  total_estimated_cost: number;
}
