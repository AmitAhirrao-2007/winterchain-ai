"use client";

import { useId, useState, type CSSProperties } from "react";
import { motion } from "framer-motion";
import { Bell, ChevronDown, ChevronRight, Play, RotateCcw } from "lucide-react";
import type { ScenarioData, WhatIfControls } from "@/lib/types";

export type ScenarioPresetId =
  | "mild_baseline"
  | "default_cold_snap"
  | "extreme_blizzard_infeasible";

const PRESET_OPTIONS: Array<{ id: ScenarioPresetId; label: string }> = [
  { id: "mild_baseline", label: "Mild Baseline" },
  { id: "default_cold_snap", label: "Cold Snap" },
  { id: "extreme_blizzard_infeasible", label: "Blizzard Stress" },
];

interface ControlRailProps {
  scenario: ScenarioData | null;
  controls: WhatIfControls;
  activePresetId: ScenarioPresetId;
  isModifiedPreset: boolean;
  isSwitchingPreset: boolean;
  onSelectPreset: (presetId: ScenarioPresetId) => void;
  onChange: (next: WhatIfControls) => void;
  onRun: () => void;
  onReset: () => void;
  onTriggerAlert: () => void;
  isRunning: boolean;
  isAlertSending: boolean;
  alertFeedback: { ok: boolean; text: string; mode?: string } | null;
  canReset: boolean;
  hasPendingChanges: boolean;
  responseTimeMs: number | null;
  lastUpdatedAt: string | null;
}

function sliderStyle(value: number, min: number, max: number): CSSProperties {
  const pct = ((value - min) / Math.max(max - min, 0.0001)) * 100;
  return {
    "--slider-progress": `${Math.min(100, Math.max(0, pct))}%`,
  } as CSSProperties;
}

export function ControlRail({
  scenario,
  controls,
  activePresetId,
  isModifiedPreset,
  isSwitchingPreset,
  onSelectPreset,
  onChange,
  onRun,
  onReset,
  onTriggerAlert,
  isRunning,
  isAlertSending,
  alertFeedback,
  canReset,
  hasPendingChanges,
  responseTimeMs,
  lastUpdatedAt,
}: ControlRailProps) {
  const coldId = useId();
  const fogId = useId();
  const capacityId = useId();
  const warehouseStockId = useId();
  const locationDemandId = useId();
  const disruptionId = useId();
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const updateField = <K extends keyof WhatIfControls>(
    key: K,
    value: WhatIfControls[K]
  ) => {
    const next = { ...controls, [key]: value };
    if (key === "cold_severity" && typeof value === "number") {
      next.temperature_c = Math.round((4.5 - 33.0 * value) * 10) / 10;
    }
    onChange(next);
  };

  const toggleClosedRoute = (routeKey: string) => {
    const exists = controls.closed_routes.includes(routeKey);
    const nextClosed = exists
      ? controls.closed_routes.filter((r) => r !== routeKey)
      : [...controls.closed_routes, routeKey];
    updateField("closed_routes", nextClosed);
  };

  const allRoutes =
    scenario?.locations.flatMap((loc) =>
      Object.keys(loc.warehouse_routes ?? {}).map(
        (whId) => `${whId}->${loc.location_id}`
      )
    ) ?? [];

  return (
    <aside
      aria-label="Scenario and What-If Controls"
      className="w-full lg:w-[324px] shrink-0 lg:sticky lg:top-6 self-start"
    >
      <div className="bg-[#FFF7F8] border border-[#EBC0CA] rounded-sm p-4 shadow-[0_4px_20px_-4px_rgba(76,5,25,0.04),0_2px_6px_-1px_rgba(76,5,25,0.02)] space-y-3.5">
        <div className="flex items-start justify-between gap-2 pb-3 border-b border-[#EBC0CA]">
          <div>
            <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
              Scenario Simulator
            </div>
            <h2 className="font-editorial text-[20px] leading-tight font-medium tracking-tight text-[#4C0519] mt-1">
              Scenario &amp; What-If
            </h2>
          </div>
          {canReset && (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#9F1239] hover:text-[#4C0519] px-2 py-1 rounded-sm border border-[#EDC5CE] bg-[#FFFFFF] hover:bg-[#FDECEF] transition-colors cursor-pointer"
              title="Reset to active preset defaults"
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>
          )}
        </div>

        {/* Sub-Card 1: Precision 3-Preset Toggle */}
        <div className="bg-[#FFFFFF] border border-[#EDC5CE] rounded-sm p-3.5">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
              Scenario Presets
            </span>
            <div className="flex items-center gap-1.5">
              {isSwitchingPreset && (
                <span className="font-mono text-[10px] text-[#7F5560]">
                  Loading...
                </span>
              )}
              {isModifiedPreset && (
                <span className="inline-flex items-center rounded-sm border border-[#EDC5CE] bg-[#FFF7F8] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#9F1239]">
                  Custom
                </span>
              )}
            </div>
          </div>
          <div
            role="group"
            aria-label="Scenario Presets"
            className="grid grid-cols-3 gap-0.5 rounded-sm border border-[#EDC5CE] bg-[#FFF7F8] p-0.5"
          >
            {PRESET_OPTIONS.map((preset) => {
              const isActive = activePresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={isSwitchingPreset || isRunning}
                  aria-pressed={isActive}
                  onClick={() => onSelectPreset(preset.id)}
                  className={`relative rounded-[2px] px-1.5 py-1.5 text-[11px] font-medium leading-tight text-center transition-colors cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#9F1239] ${
                    isActive
                      ? "text-[#FFFFFF]"
                      : "text-[#7F5560] hover:bg-[#FDECEF] hover:text-[#4C0519]"
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="activePreset"
                      transition={{
                        type: "spring",
                        stiffness: 440,
                        damping: 34,
                      }}
                      className="absolute inset-0 rounded-[2px] bg-[#9F1239]"
                    />
                  )}
                  <span className="relative z-10">{preset.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Sub-Card 2: Weather & Fleet Sliders */}
        <div className="bg-[#FFFFFF] border border-[#EDC5CE] rounded-sm p-3.5 space-y-4">
          {/* Cold Severity */}
          <div>
            <div className="flex items-baseline justify-between mb-1">
              <label
                htmlFor={coldId}
                className="text-[12px] font-medium text-[#4C0519]"
              >
                Cold Severity
              </label>
              <div className="flex items-center gap-1.5 font-mono tabular-nums">
                <span className="text-[10.5px] text-[#7F5560]">
                  {controls.temperature_c.toFixed(1)}°C
                </span>
                <span className="text-[11.5px] font-semibold text-[#9F1239] bg-[#FFF7F8] border border-[#EDC5CE] px-1.5 py-0.5 rounded-sm">
                  {controls.cold_severity.toFixed(2)}
                </span>
              </div>
            </div>
            <input
              id={coldId}
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={controls.cold_severity}
              aria-valuetext={`${controls.cold_severity.toFixed(2)}, ${controls.temperature_c.toFixed(1)} degrees Celsius`}
              style={sliderStyle(controls.cold_severity, 0, 1)}
              onChange={(e) =>
                updateField("cold_severity", parseFloat(e.target.value))
              }
              className="winter-slider"
            />
            <div className="flex justify-between font-mono text-[9.5px] text-[#7F5560] tabular-nums">
              <span>0.0 Mild</span>
              <span>0.5 Freeze</span>
              <span>1.0 Extreme</span>
            </div>
          </div>

          {/* Fog Density */}
          <div>
            <div className="flex items-baseline justify-between mb-1">
              <label
                htmlFor={fogId}
                className="text-[12px] font-medium text-[#4C0519]"
              >
                Fog Density
              </label>
              <span className="font-mono text-[11.5px] font-semibold text-[#9F1239] bg-[#FFF7F8] border border-[#EDC5CE] px-1.5 py-0.5 rounded-sm tabular-nums">
                {controls.fog_density.toFixed(2)}
              </span>
            </div>
            <input
              id={fogId}
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={controls.fog_density}
              aria-valuetext={`${controls.fog_density.toFixed(2)} fog density`}
              style={sliderStyle(controls.fog_density, 0, 1)}
              onChange={(e) =>
                updateField("fog_density", parseFloat(e.target.value))
              }
              className="winter-slider"
            />
            <div className="flex justify-between font-mono text-[9.5px] text-[#7F5560] tabular-nums">
              <span>0.0 Clear</span>
              <span>0.5 Haze</span>
              <span>1.0 Dense</span>
            </div>
          </div>

          {/* Vehicle Capacity Factor */}
          <div>
            <div className="flex items-baseline justify-between mb-1">
              <label
                htmlFor={capacityId}
                className="text-[12px] font-medium text-[#4C0519]"
              >
                Vehicle Capacity
              </label>
              <span className="font-mono text-[11.5px] font-semibold text-[#9F1239] bg-[#FFF7F8] border border-[#EDC5CE] px-1.5 py-0.5 rounded-sm tabular-nums">
                {Math.round(controls.vehicle_capacity_factor * 100)}% fleet
              </span>
            </div>
            <input
              id={capacityId}
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={controls.vehicle_capacity_factor}
              aria-valuetext={`${Math.round(controls.vehicle_capacity_factor * 100)} percent usable fleet`}
              style={sliderStyle(controls.vehicle_capacity_factor, 0, 1)}
              onChange={(e) =>
                updateField(
                  "vehicle_capacity_factor",
                  parseFloat(e.target.value)
                )
              }
              className="winter-slider"
            />
            <div className="flex justify-between font-mono text-[9.5px] text-[#7F5560] tabular-nums">
              <span>0%</span>
              <span>50%</span>
              <span>100%</span>
            </div>
          </div>

          {/* Route Disruption Toggle */}
          <div className="pt-2 border-t border-[#F3D1D7] flex items-center justify-between gap-3">
            <div>
              <label
                htmlFor={disruptionId}
                className="text-[12px] font-medium text-[#4C0519] cursor-pointer block"
              >
                Route Disruption Active
              </label>
              <span className="text-[10.5px] text-[#7F5560]">
                Restricts non-winterized corridors
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span
                className={`font-mono text-[10.5px] font-medium tabular-nums ${
                  controls.route_disruption_active
                    ? "text-[#E11D48]"
                    : "text-[#7F5560]"
                }`}
              >
                {controls.route_disruption_active ? "Active" : "Clear"}
              </span>
              <button
                id={disruptionId}
                type="button"
                role="switch"
                aria-checked={controls.route_disruption_active}
                onClick={() =>
                  updateField(
                    "route_disruption_active",
                    !controls.route_disruption_active
                  )
                }
                className={`relative inline-flex h-5.5 w-10 shrink-0 items-center rounded-full border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9F1239] ${
                  controls.route_disruption_active
                    ? "bg-[#E11D48] border-[#9F1239]"
                    : "bg-[#FECDD3] border-[#F3D1D7]"
                }`}
              >
                <span className="sr-only">Toggle route disruption</span>
                <span
                  className={`inline-block h-3.5 w-3.5 rounded-full bg-[#FFFFFF] transition-transform ${
                    controls.route_disruption_active
                      ? "translate-x-5"
                      : "translate-x-1"
                  }`}
                />
              </button>
            </div>
          </div>
        </div>

        {/* Sub-Card 3: Inventory, Demand & Corridor Overrides */}
        <div className="bg-[#FFFFFF] border border-[#EDC5CE] rounded-sm p-3.5">
          <button
            type="button"
            onClick={() => setAdvancedOpen((prev) => !prev)}
            aria-expanded={advancedOpen}
            className="w-full flex items-center justify-between text-[11.5px] font-semibold text-[#9F1239] hover:text-[#4C0519] cursor-pointer"
          >
            <span>Inventory, Demand &amp; Corridor Overrides</span>
            {advancedOpen ? (
              <ChevronDown className="w-4 h-4" />
            ) : (
              <ChevronRight className="w-4 h-4" />
            )}
          </button>

          {advancedOpen && (
            <div className="mt-3 space-y-3.5 pt-3 border-t border-[#F3D1D7]">
              <div>
                <div className="flex items-baseline justify-between mb-1">
                  <label
                    htmlFor={warehouseStockId}
                    className="text-[11.5px] font-medium text-[#4C0519]"
                  >
                    Warehouse Inventory
                  </label>
                  <span className="font-mono text-[11px] font-semibold text-[#9F1239] bg-[#FFF7F8] border border-[#EDC5CE] px-1.5 py-0.5 rounded-sm tabular-nums">
                    {Math.round(controls.warehouse_stock_factor * 100)}%
                  </span>
                </div>
                <input
                  id={warehouseStockId}
                  type="range"
                  min={0}
                  max={2}
                  step={0.1}
                  value={controls.warehouse_stock_factor}
                  style={sliderStyle(controls.warehouse_stock_factor, 0, 2)}
                  onChange={(e) =>
                    updateField(
                      "warehouse_stock_factor",
                      parseFloat(e.target.value)
                    )
                  }
                  className="winter-slider"
                />
                <div className="flex justify-between font-mono text-[9.5px] text-[#7F5560] tabular-nums">
                  <span>0% Empty</span>
                  <span>100% Base</span>
                  <span>200%</span>
                </div>
              </div>

              <div>
                <div className="flex items-baseline justify-between mb-1">
                  <label
                    htmlFor={locationDemandId}
                    className="text-[11.5px] font-medium text-[#4C0519]"
                  >
                    Location Demand Scale
                  </label>
                  <span className="font-mono text-[11px] font-semibold text-[#9F1239] bg-[#FFF7F8] border border-[#EDC5CE] px-1.5 py-0.5 rounded-sm tabular-nums">
                    {Math.round(controls.location_demand_factor * 100)}%
                  </span>
                </div>
                <input
                  id={locationDemandId}
                  type="range"
                  min={0.5}
                  max={1.8}
                  step={0.05}
                  value={controls.location_demand_factor}
                  style={sliderStyle(controls.location_demand_factor, 0.5, 1.8)}
                  onChange={(e) =>
                    updateField(
                      "location_demand_factor",
                      parseFloat(e.target.value)
                    )
                  }
                  className="winter-slider"
                />
                <div className="flex justify-between font-mono text-[9.5px] text-[#7F5560] tabular-nums">
                  <span>50%</span>
                  <span>100% Base</span>
                  <span>180%</span>
                </div>
              </div>

              {allRoutes.length > 0 && (
                <div>
                  <div className="text-[11px] font-medium text-[#4C0519] mb-1.5">
                    Corridor Closures (Hard Block)
                  </div>
                  <div className="grid grid-cols-1 gap-1">
                    {allRoutes.map((routeKey) => {
                      const isClosed =
                        controls.closed_routes.includes(routeKey);
                      return (
                        <label
                          key={routeKey}
                          className="flex items-center justify-between rounded-sm border border-[#EDC5CE] bg-[#FFF7F8] px-2.5 py-1 text-[11px] cursor-pointer hover:bg-[#FDECEF]"
                        >
                          <span className="font-mono text-[#4C0519]">
                            {routeKey}
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span
                              className={
                                isClosed
                                  ? "text-[#E11D48] font-semibold"
                                  : "text-[#7F5560]"
                              }
                            >
                              {isClosed ? "Closed" : "Open"}
                            </span>
                            <input
                              type="checkbox"
                              checked={isClosed}
                              onChange={() => toggleClosedRoute(routeKey)}
                              className="accent-[#9F1239] cursor-pointer"
                            />
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sub-Card 4: Action Controls */}
        <div className="bg-[#FFFFFF] border border-[#EDC5CE] rounded-sm p-3.5 space-y-2.5">
          {hasPendingChanges && (
            <div className="rounded-sm bg-[#FFF1F2] border border-[#EDC5CE] px-2.5 py-1.5 text-[11px] font-medium text-[#9F1239]">
              Parameters updated · Click Run Simulation
            </div>
          )}

          <button
            type="button"
            onClick={onRun}
            disabled={isRunning}
            className={`relative overflow-hidden w-full inline-flex items-center justify-center gap-2 rounded-sm bg-[#9F1239] hover:bg-[#881337] disabled:opacity-70 text-[#FFFFFF] text-[12.5px] font-semibold px-4 py-2.5 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9F1239] ${
              isRunning ? "wc-btn-shimmer" : ""
            }`}
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            {isRunning ? "Running Simulation..." : "Run Simulation"}
          </button>

          <div className="font-mono text-[10.5px] text-[#7F5560] text-center tabular-nums">
            {responseTimeMs !== null && lastUpdatedAt ? (
              <>
                Recalculated in{" "}
                <span className="font-semibold text-[#9F1239]">
                  {responseTimeMs} ms
                </span>
                {" · "}
                {lastUpdatedAt}
              </>
            ) : (
              "Ready to run"
            )}
          </div>

          <button
            type="button"
            onClick={onTriggerAlert}
            disabled={isAlertSending}
            className="w-full inline-flex items-center justify-center gap-2 rounded-sm bg-[#FFFFFF] hover:bg-[#FDECEF] border border-[#EDC5CE] text-[#9F1239] text-[12px] font-medium px-4 py-2 transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9F1239]"
          >
            <Bell className="w-3.5 h-3.5" />
            {isAlertSending ? "Sending Alert..." : "Trigger Demo Alert"}
          </button>

          {alertFeedback && (
            <div
              role="status"
              aria-live="polite"
              className={`rounded-sm border px-3 py-2 text-[11px] leading-snug ${
                alertFeedback.ok
                  ? "bg-[#FFF1F2] border-[#EDC5CE] border-l-2 border-l-[#9F1239] text-[#4C0519]"
                  : "bg-[#FFF1F2] border-[#EDC5CE] border-l-2 border-l-[#E11D48] text-[#9F1239]"
              }`}
            >
              {alertFeedback.mode && (
                <span className="inline-block mr-1.5 font-mono text-[10px] uppercase px-1.5 py-0.5 rounded-sm bg-[#FDECEF] text-[#9F1239] border border-[#EDC5CE]">
                  {alertFeedback.mode === "aws_sns"
                    ? "AWS SNS Live"
                    : "Simulated Alert"}
                </span>
              )}
              {alertFeedback.text}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
