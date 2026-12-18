import type {
  AlertTestResponse,
  AwsStatusResponse,
  FeatureContribution,
  HealthResponse,
  OptimizePlanResponse,
  PriorityLevel,
  RiskEstimateItem,
  RiskEstimateResponse,
  RiskLevel,
  ScenarioData,
  SnapshotUploadResponse,
  TownRollup,
  WhatIfControls,
} from "./types";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const API_BASE = API_URL.replace(/\/+$/, "");

const RISK_RANK: Record<RiskLevel, number> = {
  Low: 0,
  Medium: 1,
  High: 2,
};

export const PRODUCT_LABELS: Record<string, string> = {
  heating_oil: "Heating Oil",
  thermal_blankets: "Thermal Blankets",
  winter_rations: "Winter Rations",
  medicine_kits: "Medicine Kits",
};

export function formatProductName(productId: string): string {
  return (
    PRODUCT_LABELS[productId] ||
    productId
      .split("_")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ")
  );
}

export function deriveTemperatureC(coldSeverity: number): number {
  return Math.round((4.5 - 33.0 * coldSeverity) * 10) / 10;
}

export function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    cache: "no-store",
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`API ${res.status}: ${body || res.statusText}`);
  }
  return (await res.json()) as T;
}

export function getHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return fetchJson<HealthResponse>("/health", { signal });
}

export function getAwsStatus(): Promise<AwsStatusResponse> {
  return fetchJson<AwsStatusResponse>("/aws/status");
}

export function getScenario(
  scenarioId = "default_cold_snap",
  signal?: AbortSignal
): Promise<ScenarioData> {
  return fetchJson<ScenarioData>(
    `/scenarios/${encodeURIComponent(scenarioId)}`,
    { signal }
  );
}

export function saveScenarioSnapshot(
  scenarioId: string,
  payload: Record<string, unknown>
): Promise<SnapshotUploadResponse> {
  return fetchJson<SnapshotUploadResponse>(
    `/scenarios/${encodeURIComponent(scenarioId)}/snapshot`,
    {
      method: "POST",
      body: JSON.stringify({ payload }),
    }
  );
}

export function estimateRisk(
  scenario: ScenarioData,
  controls: WhatIfControls,
  signal?: AbortSignal
): Promise<RiskEstimateResponse> {
  const demandFactor = Math.max(0.1, controls.location_demand_factor);
  const items = (scenario.locations ?? []).flatMap((loc) =>
    (scenario.products ?? []).map((prod) => ({
      location_id: loc.location_id,
      product_id: prod,
      available_stock: loc.current_stock?.[prod] ?? 0,
      base_demand:
        Math.round((loc.base_demand?.[prod] ?? 50) * demandFactor * 100) / 100,
      lead_time_hours: controls.route_disruption_active
        ? loc.lead_time_hours
        : Math.max(4, Math.round(loc.lead_time_hours * 0.65 * 10) / 10),
    }))
  );

  return fetchJson<RiskEstimateResponse>("/risk/estimate", {
    method: "POST",
    signal,
    body: JSON.stringify({
      cold_severity: controls.cold_severity,
      fog_density: controls.fog_density,
      temperature_c: controls.temperature_c,
      route_disruption_active: controls.route_disruption_active,
      day_of_week: 4,
      is_weekend: false,
      items,
    }),
  });
}

export function optimizePlan(
  scenario: ScenarioData,
  estimates: RiskEstimateItem[],
  controls: WhatIfControls,
  signal?: AbortSignal
): Promise<OptimizePlanResponse> {
  const priorityMap = new Map<string, PriorityLevel>(
    (scenario.locations ?? []).map((l) => [l.location_id, l.priority])
  );
  const priorityWeightMap = new Map<string, number>(
    scenario.locations.map((l) => [l.location_id, l.priority_weight])
  );

  const stockFactor = Math.max(0, controls.warehouse_stock_factor);
  const closedSet = new Set(controls.closed_routes ?? []);
  const disruptedRoutes: string[] = [];
  const routes = (scenario.locations ?? []).flatMap((loc) =>
    Object.entries(loc.warehouse_routes ?? {}).map(([whId, route]) => {
      const routeKey = `${whId}->${loc.location_id}`;
      const isDisrupted = controls.route_disruption_active && Boolean(route?.disrupted);
      if (isDisrupted) {
        disruptedRoutes.push(routeKey);
      }
      return {
        warehouse_id: whId,
        location_id: loc.location_id,
        cost_per_unit: route.cost_per_unit,
        travel_time_hours: route.travel_time_hours,
        disrupted: isDisrupted,
        available: !closedSet.has(routeKey),
      };
    })
  );

  return fetchJson<OptimizePlanResponse>("/plan/optimize", {
    method: "POST",
    signal,
    body: JSON.stringify({
      demand_estimates: (estimates ?? []).map((e) => ({
        location_id: e.location_id,
        product_id: e.product_id,
        forecast_demand: e.forecast_demand,
        available_stock: e.available_stock,
        shortage_gap: e.shortage_gap,
        priority: priorityMap.get(e.location_id) ?? "Medium",
        priority_weight: priorityWeightMap.get(e.location_id),
      })),
      warehouses: (scenario.warehouses ?? []).map((wh) => ({
        warehouse_id: wh.warehouse_id,
        available_stock: Object.fromEntries(
          Object.entries(wh.available_stock ?? {}).map(([prod, qty]) => [
            prod,
            Math.round(qty * stockFactor * 100) / 100,
          ])
        ),
        dispatch_cost_per_unit: wh.dispatch_cost_per_unit,
      })),
      vehicles: (scenario.vehicles ?? []).map((v) => ({
        vehicle_id: v.vehicle_id,
        home_warehouse: v.home_warehouse,
        effective_capacity: v.base_capacity,
        winter_equipped: v.winter_equipped,
      })),
      routes,
      route_constraints: {
        max_route_hours: scenario.route_constraints?.max_route_hours ?? 8.0,
        avoid_disrupted_routes_without_winter_gear:
          scenario.route_constraints
            ?.avoid_disrupted_routes_without_winter_gear ?? true,
        vehicle_capacity_factor: controls.vehicle_capacity_factor,
        disrupted_routes: disruptedRoutes,
        min_priority_fulfillment_ratio:
          scenario.route_constraints.min_priority_fulfillment_ratio,
      },
    }),
  });
}

export function triggerDemoAlert(
  payload?: {
    location_id?: string;
    product_id?: string;
    risk_level?: RiskLevel;
    shortage_gap?: number;
    message?: string;
  },
  signal?: AbortSignal
): Promise<AlertTestResponse> {
  return fetchJson<AlertTestResponse>("/alerts/test", {
    method: "POST",
    signal,
    body: JSON.stringify(payload ?? {}),
  });
}

export function buildTownRollups(
  scenario: ScenarioData | null,
  estimates: RiskEstimateItem[],
  selectedProduct: string
): TownRollup[] {
  const safeEstimates = estimates ?? [];
  const filtered =
    selectedProduct === "all"
      ? safeEstimates
      : safeEstimates.filter((e) => e.product_id === selectedProduct);

  const locationOrder = scenario?.locations?.length
    ? scenario.locations.map((l) => l.location_id)
    : ["Town A", "Town B", "Town C"];
  const priorityMap = new Map<string, PriorityLevel>(
    (scenario?.locations ?? []).map((l) => [l.location_id, l.priority])
  );

  return locationOrder.map((locId) => {
    const rows = filtered.filter((e) => e.location_id === locId);
    const forecastDemand = rows.reduce(
      (sum, r) => sum + (Number.isFinite(r.forecast_demand) ? r.forecast_demand : 0),
      0
    );
    const availableStock = rows.reduce(
      (sum, r) => sum + (Number.isFinite(r.available_stock) ? r.available_stock : 0),
      0
    );
    const shortageGap = rows.reduce(
      (sum, r) => sum + (Number.isFinite(r.shortage_gap) ? r.shortage_gap : 0),
      0
    );

    let highestRisk: RiskLevel = "Low";
    let maxScore = 0;
    const factorSet = new Set<string>();
    const shapTotals = new Map<
      string,
      { label: string; valueSum: number; shapSum: number; count: number }
    >();

    for (const r of rows) {
      if (RISK_RANK[r.risk_level] > RISK_RANK[highestRisk]) {
        highestRisk = r.risk_level;
      }
      if (Number.isFinite(r.risk_score) && r.risk_score > maxScore) {
        maxScore = r.risk_score;
      }
      for (const f of r.main_factors ?? []) {
        if (!f.startsWith("Inventory shortfall") && !f.startsWith("Stock buffer")) {
          factorSet.add(f);
        }
      }
      for (const fc of r.feature_contributions ?? []) {
        const cur = shapTotals.get(fc.feature) ?? {
          label: fc.label,
          valueSum: 0,
          shapSum: 0,
          count: 0,
        };
        cur.valueSum += fc.feature_value;
        cur.shapSum += fc.shap_value;
        cur.count += 1;
        shapTotals.set(fc.feature, cur);
      }
    }

    if (shortageGap > 0) {
      factorSet.add(`Combined shortage gap of ${shortageGap.toFixed(0)} units`);
    } else if (rows.length > 0) {
      factorSet.add("On-hand inventory covers forecast demand");
    }

    const aggregatedContributions: FeatureContribution[] = Array.from(
      shapTotals.entries()
    )
      .map(([feature, agg]) => {
        const shapRounded = Math.round(agg.shapSum * 100) / 100;
        return {
          feature,
          label: agg.label,
          feature_value: Math.round((agg.valueSum / Math.max(agg.count, 1)) * 100) / 100,
          shap_value: shapRounded,
          direction: (shapRounded > 0.1
            ? "increases_demand"
            : shapRounded < -0.1
            ? "decreases_demand"
            : "neutral") as FeatureContribution["direction"],
        };
      })
      .sort((a, b) => Math.abs(b.shap_value) - Math.abs(a.shap_value));

    return {
      location_id: locId,
      priority: priorityMap.get(locId) ?? "Medium",
      forecast_demand: Math.round(forecastDemand * 10) / 10,
      available_stock: Math.round(availableStock * 10) / 10,
      shortage_gap: Math.round(shortageGap * 10) / 10,
      risk_score: Math.round(maxScore * 1000) / 1000,
      risk_level: highestRisk,
      main_factors: Array.from(factorSet).slice(0, 3),
      feature_contributions: aggregatedContributions,
    };
  });
}
