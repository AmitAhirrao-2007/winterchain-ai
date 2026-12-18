"use client";

import { useEffect, useRef, useState } from "react";
import { animate, motion } from "framer-motion";
import type {
  OptimizePlanResponse,
  RiskEstimateResponse,
  TownRollup,
} from "@/lib/types";

interface KpiStripProps {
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
  riskData,
  planData,
  townRollups,
  loading,
}: KpiStripProps) {
  if (loading && !riskData) {
    return (
      <section
        aria-label="Key Performance Indicators"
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

  const totalDemand = riskData?.summary?.total_forecast_demand ?? 0;
  const unmetUnits = planData
    ? planData.total_unmet_demand ??
      Object.values(planData.unmet_demand ?? {}).reduce((s, v) => s + v, 0)
    : riskData?.summary?.total_shortage_gap ?? 0;
  const fulfilledDemand = Math.max(0, totalDemand - unmetUnits);
  const coveragePct =
    totalDemand > 0 ? Math.min(100, (fulfilledDemand / totalDemand) * 100) : 100;

  const totalLocations = townRollups.length || 3;
  const highRiskCount = townRollups.filter((t) => t.risk_level === "High").length;

  return (
    <section
      aria-label="Key Performance Indicators"
      className="winter-card winter-card-interactive rounded-sm grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#EDC5CE]"
    >
      {/* 1. Total Forecast Demand */}
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: 0 }}
        className="px-5 py-4 transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#FFF7F8]/60"
      >
        <div className="text-[10.5px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
          Total Forecast Demand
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
          Aggregated across Town A, B &amp; C
        </p>
      </motion.div>

      {/* 2. Demand Coverage (%) */}
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: 0.04 }}
        className="px-5 py-4 transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#FFF7F8]/60"
      >
        <div className="text-[10.5px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
          Demand Coverage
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

      {/* 3. Weighted Unmet Demand */}
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: 0.08 }}
        className="px-5 py-4 transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#FFF7F8]/60"
      >
        <div className="text-[10.5px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
          Weighted Unmet Demand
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
            short
          </span>
        </div>
        <p className="mt-2 text-[11.5px] text-[#7F5560] tabular-nums">
          Pre-dispatch gap:{" "}
          {(riskData?.summary?.total_shortage_gap ?? 0).toLocaleString(
            undefined,
            {
              maximumFractionDigits: 0,
            }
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
    </section>
  );
}
