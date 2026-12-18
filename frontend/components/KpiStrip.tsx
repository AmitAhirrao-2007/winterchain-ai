"use client";

import type {
  OptimizePlanResponse,
  RiskEstimateResponse,
  ScenarioData,
  TownRollup,
  WhatIfControls,
} from "@/lib/types";

interface KpiStripProps {
  scenario: ScenarioData | null;
  controls: WhatIfControls;
  riskData: RiskEstimateResponse | null;
  planData: OptimizePlanResponse | null;
  townRollups: TownRollup[];
  loading: boolean;
}

export function KpiStrip({
  scenario,
  controls,
  riskData,
  planData,
  townRollups,
  loading,
}: KpiStripProps) {
  if (loading && !riskData) {
    return (
      <section
        aria-label="Key Performance Indicators"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3"
      >
        {[0, 1, 2, 3].map((idx) => (
          <div
            key={idx}
            className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg p-4 space-y-2.5"
          >
            <div className="h-3 w-28 rounded rose-skeleton" />
            <div className="h-7 w-24 rounded rose-skeleton" />
            <div className="h-2.5 w-32 rounded rose-skeleton" />
          </div>
        ))}
      </section>
    );
  }

  const totalWarehouses = scenario?.warehouses.length ?? 0;
  const totalLocations = townRollups.length || (scenario?.locations.length ?? 0);

  const warehouseInventory = (scenario?.warehouses ?? []).reduce(
    (sum, wh) =>
      sum +
      Object.values(wh.available_stock).reduce((s, qty) => s + qty, 0) *
        controls.warehouse_stock_factor,
    0
  );
  const localInventory = riskData?.summary.total_available_stock ?? 0;
  const totalAvailableInventory = Math.round(warehouseInventory + localInventory);

  const totalDemand = riskData?.summary.total_forecast_demand ?? 0;
  const unmetUnits = planData
    ? Object.values(planData.unmet_demand).reduce((s, v) => s + v, 0)
    : riskData?.summary.total_shortage_gap ?? 0;
  const weightedUnmet = planData?.weighted_unmet_demand ?? unmetUnits;
  const fulfilledDemand = Math.max(0, totalDemand - unmetUnits);
  const coveragePct =
    planData?.demand_coverage_pct ??
    (totalDemand > 0 ? Math.min(100, (fulfilledDemand / totalDemand) * 100) : 100);

  const highRiskCount = townRollups.filter((t) => t.risk_level === "High").length;

  return (
    <section aria-label="Network Overview and Key Performance Indicators" className="space-y-3">
      {/* Network Topology & Inventory Overview Strip */}
      <div className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-[12px]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
          <span>
            <span className="text-[#7F5560]">Warehouses:</span>{" "}
            <strong className="font-semibold text-[#4C0519]">
              {totalWarehouses}
            </strong>
          </span>
          <span className="text-[#F3D1D7]">|</span>
          <span>
            <span className="text-[#7F5560]">Locations:</span>{" "}
            <strong className="font-semibold text-[#4C0519]">
              {totalLocations}
            </strong>
          </span>
          <span className="text-[#F3D1D7]">|</span>
          <span>
            <span className="text-[#7F5560]">Total Available Inventory:</span>{" "}
            <strong className="font-semibold text-[#4C0519]">
              {totalAvailableInventory.toLocaleString()} u
            </strong>{" "}
            <span className="text-[11px] text-[#7F5560]">
              ({Math.round(warehouseInventory).toLocaleString()} depot +{" "}
              {Math.round(localInventory).toLocaleString()} local)
            </span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#7F5560] tabular-nums">
          <span className="rounded bg-[#FFF7F8] border border-[#F3D1D7] px-2 py-0.5">
            Cold {controls.cold_severity.toFixed(2)} ({controls.temperature_c.toFixed(1)}°C)
          </span>
          <span className="rounded bg-[#FFF7F8] border border-[#F3D1D7] px-2 py-0.5">
            Fog {controls.fog_density.toFixed(2)}
          </span>
          <span
            className={`rounded border px-2 py-0.5 font-medium ${
              controls.route_disruption_active
                ? "bg-[#FFF1F2] border-[#F3D1D7] text-[#E11D48]"
                : "bg-[#FDECEF] border-[#F3D1D7] text-[#9F1239]"
            }`}
          >
            Corridors: {controls.route_disruption_active ? "Disrupted" : "Clear"}
          </span>
        </div>
      </div>

      {/* 4 Primary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {/* 1. Estimated Demand */}
        <div className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg p-4">
          <div className="text-[11.5px] font-medium uppercase tracking-wider text-[#7F5560]">
            Estimated Demand
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
            <span className="text-[24px] font-bold tracking-tight text-[#4C0519]">
              {totalDemand.toLocaleString(undefined, {
                maximumFractionDigits: 0,
              })}
            </span>
            <span className="text-[12px] text-[#7F5560]">units</span>
          </div>
          <p className="mt-1 text-[11.5px] text-[#7F5560]">
            Across {totalLocations} locations &amp; {scenario?.products.length ?? 4} essentials
          </p>
        </div>

        {/* 2. Overall Demand Coverage (%) */}
        <div className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg p-4">
          <div className="text-[11.5px] font-medium uppercase tracking-wider text-[#7F5560]">
            Overall Demand Coverage
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
            <span className="text-[24px] font-bold tracking-tight text-[#9F1239]">
              {coveragePct.toFixed(1)}%
            </span>
          </div>
          <p className="mt-1 text-[11.5px] text-[#7F5560] tabular-nums">
            {fulfilledDemand.toLocaleString(undefined, {
              maximumFractionDigits: 0,
            })}{" "}
            /{" "}
            {totalDemand.toLocaleString(undefined, {
              maximumFractionDigits: 0,
            })}{" "}
            units fulfilled
          </p>
        </div>

        {/* 3. Unmet Demand */}
        <div className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg p-4">
          <div className="text-[11.5px] font-medium uppercase tracking-wider text-[#7F5560]">
            Unmet Demand
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
            <span
              className={`text-[24px] font-bold tracking-tight ${
                unmetUnits > 0 ? "text-[#E11D48]" : "text-[#4C0519]"
              }`}
            >
              {unmetUnits.toLocaleString(undefined, {
                maximumFractionDigits: 0,
              })}
            </span>
            <span className="text-[12px] text-[#7F5560]">
              units ({weightedUnmet.toFixed(0)} weighted)
            </span>
          </div>
          <p className="mt-1 text-[11.5px] text-[#7F5560] tabular-nums">
            Pre-dispatch gap:{" "}
            {(riskData?.summary.total_shortage_gap ?? 0).toLocaleString(undefined, {
              maximumFractionDigits: 0,
            })}{" "}
            units
          </p>
        </div>

        {/* 4. High-Risk Locations */}
        <div className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg p-4">
          <div className="text-[11.5px] font-medium uppercase tracking-wider text-[#7F5560]">
            High-Risk Locations
          </div>
          <div className="mt-1.5 flex items-baseline gap-1 tabular-nums">
            <span
              className={`text-[24px] font-bold tracking-tight ${
                highRiskCount > 0 ? "text-[#E11D48]" : "text-[#9F1239]"
              }`}
            >
              {highRiskCount}
            </span>
            <span className="text-[16px] font-semibold text-[#7F5560]">
              / {totalLocations}
            </span>
          </div>
          <p className="mt-1 text-[11.5px] text-[#7F5560]">
            {highRiskCount > 0
              ? "Immediate dispatch recommended"
              : "Within local stock threshold"}
          </p>
        </div>
      </div>
    </section>
  );
}
