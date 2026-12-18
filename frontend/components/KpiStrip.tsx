"use client";

import { useEffect, useRef, useState } from "react";
import { animate, motion } from "framer-motion";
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

function AnimatedNumber({
  value,
  decimals = 0,
  suffix = "",
}: {
  value: number;
  decimals?: number;
  suffix?: string;
}) {
  const [display, setDisplay] = useState<number>(value);
  const prevRef = useRef<number>(value);

  useEffect(() => {
    const start = prevRef.current;
    prevRef.current = value;
    if (Math.abs(start - value) < 1e-6) {
      return;
    }
    const controls = animate(start, value, {
      duration: 0.45,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (latest) => setDisplay(latest),
      onComplete: () => setDisplay(value),
    });
    return () => controls.stop();
  }, [value]);

  const formatted =
    decimals > 0
      ? display.toFixed(decimals)
      : Math.round(display).toLocaleString();

  return (
    <span>
      {formatted}
      {suffix}
    </span>
  );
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
        aria-label="Network Overview and Key Performance Indicators"
        className="winter-card rounded-sm grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#EDC5CE]"
      >
        {[0, 1, 2, 3].map((idx) => (
          <div key={idx} className="px-5 py-4 space-y-3">
            <div className="h-2.5 w-28 rounded-xs rose-skeleton" />
            <div className="h-8 w-24 rounded-xs rose-skeleton" />
            <div className="h-2.5 w-32 rounded-xs rose-skeleton" />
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
      Object.values(wh.available_stock ?? {}).reduce((s, qty) => s + qty, 0) *
        controls.warehouse_stock_factor,
    0
  );
  const localInventory = riskData?.summary?.total_available_stock ?? 0;
  const totalAvailableInventory = Math.round(warehouseInventory + localInventory);

  const totalDemand = riskData?.summary?.total_forecast_demand ?? 0;
  const unmetUnits = planData
    ? planData.total_unmet_demand ??
      Object.values(planData.unmet_demand ?? {}).reduce((s, v) => s + v, 0)
    : riskData?.summary?.total_shortage_gap ?? 0;
  const weightedUnmet = planData?.weighted_unmet_demand ?? unmetUnits;
  const fulfilledDemand = Math.max(0, totalDemand - unmetUnits);
  const coveragePct =
    planData?.demand_coverage_pct ??
    (totalDemand > 0 ? Math.min(100, (fulfilledDemand / totalDemand) * 100) : 100);

  const highRiskCount = townRollups.filter((t) => t.risk_level === "High").length;

  return (
    <section
      aria-label="Network Overview and Key Performance Indicators"
      className="space-y-3"
    >
      {/* Editorial Network & Telemetry Overview Strip */}
      <div className="winter-card rounded-sm px-4 py-2.5 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-[11.5px]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
          <span>
            <span className="text-[#7F5560]">Warehouses:</span>{" "}
            <strong className="font-semibold text-[#4C0519]">
              {totalWarehouses}
            </strong>
          </span>
          <span className="text-[#EDC5CE]">|</span>
          <span>
            <span className="text-[#7F5560]">Locations:</span>{" "}
            <strong className="font-semibold text-[#4C0519]">
              {totalLocations}
            </strong>
          </span>
          <span className="text-[#EDC5CE]">|</span>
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

        <div className="flex flex-wrap items-center gap-2 font-mono text-[10.5px] text-[#7F5560] tabular-nums">
          <span className="rounded-sm bg-[#FFF7F8] border border-[#EDC5CE] px-2 py-0.5">
            Cold {controls.cold_severity.toFixed(2)} ({controls.temperature_c.toFixed(1)}°C)
          </span>
          <span className="rounded-sm bg-[#FFF7F8] border border-[#EDC5CE] px-2 py-0.5">
            Fog {controls.fog_density.toFixed(2)}
          </span>
          <span
            className={`rounded-sm border px-2 py-0.5 font-medium ${
              controls.route_disruption_active
                ? "bg-[#FFF1F2] border-[#FDA4AF] text-[#E11D48]"
                : "bg-[#FDECEF] border-[#EDC5CE] text-[#9F1239]"
            }`}
          >
            Corridors: {controls.route_disruption_active ? "Disrupted" : "Clear"}
          </span>
        </div>
      </div>

      {/* Broadsheet 4-Column KPI Strip */}
      <div className="winter-card winter-card-interactive rounded-sm grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#EDC5CE]">
        {/* 1. Estimated Demand */}
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, delay: 0 }}
          className="px-5 py-4 transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#FFF7F8]/60"
        >
          <div className="text-[10.5px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
            Estimated Demand
          </div>
          <div className="mt-2 flex items-baseline gap-2 tabular-nums">
            <span className="font-editorial text-[34px] leading-none font-medium tracking-tight text-[#4C0519]">
              <AnimatedNumber value={totalDemand} />
            </span>
            <span className="font-mono text-[11px] uppercase tracking-wider text-[#7F5560]">
              units
            </span>
          </div>
          <p className="mt-2 text-[11.5px] text-[#7F5560]">
            Across {totalLocations} locations &amp; {scenario?.products.length ?? 4} essentials
          </p>
        </motion.div>

        {/* 2. Overall Demand Coverage (%) */}
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, delay: 0.04 }}
          className="px-5 py-4 transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#FFF7F8]/60"
        >
          <div className="text-[10.5px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
            Overall Demand Coverage
          </div>
          <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
            <span className="font-editorial text-[34px] leading-none font-medium tracking-tight text-[#4C0519]">
              <AnimatedNumber value={coveragePct} decimals={1} suffix="%" />
            </span>
          </div>
          <p className="mt-2 text-[11.5px] text-[#7F5560] tabular-nums">
            {fulfilledDemand.toLocaleString(undefined, {
              maximumFractionDigits: 0,
            })}{" "}
            of{" "}
            {totalDemand.toLocaleString(undefined, {
              maximumFractionDigits: 0,
            })}{" "}
            units fulfilled
          </p>
        </motion.div>

        {/* 3. Unmet Demand */}
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, delay: 0.08 }}
          className="px-5 py-4 transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#FFF7F8]/60"
        >
          <div className="text-[10.5px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
            Unmet Demand
          </div>
          <div className="mt-2 flex items-baseline gap-2 tabular-nums">
            <span
              className={`font-editorial text-[34px] leading-none font-medium tracking-tight ${
                unmetUnits > 0 ? "text-[#E11D48]" : "text-[#4C0519]"
              }`}
            >
              <AnimatedNumber value={unmetUnits} />
            </span>
            <span className="font-mono text-[11px] uppercase tracking-wider text-[#7F5560]">
              u ({Math.round(weightedUnmet)} w)
            </span>
          </div>
          <p className="mt-2 text-[11.5px] text-[#7F5560] tabular-nums">
            Pre-dispatch gap:{" "}
            {(riskData?.summary?.total_shortage_gap ?? 0).toLocaleString(
              undefined,
              { maximumFractionDigits: 0 }
            )}{" "}
            u
          </p>
        </motion.div>

        {/* 4. High-Risk Locations */}
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, delay: 0.12 }}
          className="px-5 py-4 transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#FFF7F8]/60"
        >
          <div className="text-[10.5px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
            High-Risk Locations
          </div>
          <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
            <span
              className={`font-editorial text-[34px] leading-none font-medium tracking-tight ${
                highRiskCount > 0 ? "text-[#E11D48]" : "text-[#4C0519]"
              }`}
            >
              <AnimatedNumber value={highRiskCount} />
            </span>
            <span className="font-mono text-[14px] font-medium text-[#7F5560]">
              / {totalLocations}
            </span>
          </div>
          <p className="mt-2 text-[11.5px] text-[#7F5560]">
            {highRiskCount > 0
              ? "Priority dispatch required"
              : "Within local stock threshold"}
          </p>
        </motion.div>
      </div>
    </section>
  );
}
