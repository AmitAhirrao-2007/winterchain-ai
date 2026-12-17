"use client";

import type { OptimizePlanResponse, RiskEstimateResponse, TownRollup } from "@/lib/types";

interface KpiStripProps {
  riskData: RiskEstimateResponse | null;
  planData: OptimizePlanResponse | null;
  townRollups: TownRollup[];
  loading: boolean;
}

export function KpiStrip({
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

  const totalDemand = riskData?.summary.total_forecast_demand ?? 0;
  const unmetUnits = planData
    ? Object.values(planData.unmet_demand).reduce((s, v) => s + v, 0)
    : riskData?.summary.total_shortage_gap ?? 0;
  const fulfilledDemand = Math.max(0, totalDemand - unmetUnits);
  const coveragePct =
    totalDemand > 0 ? Math.min(100, (fulfilledDemand / totalDemand) * 100) : 100;

  const totalLocations = townRollups.length || 3;
  const highRiskCount = townRollups.filter((t) => t.risk_level === "High").length;

  return (
    <section
      aria-label="Key Performance Indicators"
      className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3"
    >
      {/* 1. Total Forecast Demand */}
      <div className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg p-4">
        <div className="text-[11.5px] font-medium uppercase tracking-wider text-[#7F5560]">
          Total Forecast Demand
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
          Across Town A, B, C &amp; 4 essentials
        </p>
      </div>

      {/* 2. Demand Coverage (%) */}
      <div className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg p-4">
        <div className="text-[11.5px] font-medium uppercase tracking-wider text-[#7F5560]">
          Demand Coverage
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

      {/* 3. Weighted Unmet Demand */}
      <div className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg p-4">
        <div className="text-[11.5px] font-medium uppercase tracking-wider text-[#7F5560]">
          Weighted Unmet Demand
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
          <span className="text-[12px] text-[#7F5560]">units short</span>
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
    </section>
  );
}
