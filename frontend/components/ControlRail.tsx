"use client";

import { useId, type CSSProperties } from "react";
import { Bell, Play, RotateCcw } from "lucide-react";
import type { WhatIfControls } from "@/lib/types";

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
  alertFeedback: { ok: boolean; text: string } | null;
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
  const disruptionId = useId();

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

  return (
    <aside
      aria-label="Scenario and What-If Controls"
      className="w-full lg:w-[320px] shrink-0 lg:sticky lg:top-6 self-start"
    >
      <div className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg p-5">
        <div className="flex items-start justify-between gap-2 pb-4 border-b border-[#F3D1D7]">
          <div>
            <h2 className="text-[14px] font-semibold tracking-tight text-[#4C0519]">
              Scenario &amp; What-If Controls
            </h2>
            <p className="text-[12px] text-[#7F5560] mt-0.5">
              Adjust cold-snap stress parameters
            </p>
          </div>
          {canReset && (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#9F1239] hover:text-[#881337] px-2 py-1 rounded border border-[#F3D1D7] bg-[#FFF7F8] hover:bg-[#FDECEF] transition-colors cursor-pointer"
              title="Reset to default cold-snap scenario"
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>
          )}
        </div>

        <div className="space-y-5 pt-4">
          {/* Scenario Preset Switcher */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-[11.5px] font-semibold uppercase tracking-wider text-[#7F5560]">
                Scenario Presets
              </span>
              {isModifiedPreset && (
                <span className="inline-flex items-center rounded border border-[#F3D1D7] bg-[#FDECEF] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#9F1239]">
                  Custom
                </span>
              )}
            </div>
            <div
              role="group"
              aria-label="Scenario Presets"
              className="grid grid-cols-3 gap-1 rounded-md border border-[#F3D1D7] bg-[#FFF7F8] p-1"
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
                    className={`rounded px-1.5 py-1.5 text-[11px] font-semibold leading-tight text-center transition-colors cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#9F1239] ${
                      isActive
                        ? "bg-[#9F1239] text-[#FFFFFF]"
                        : "text-[#7F5560] hover:bg-[#FDECEF] hover:text-[#4C0519]"
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Cold Severity */}
          <div>
            <div className="flex items-baseline justify-between mb-1.5">
              <label
                htmlFor={coldId}
                className="text-[12.5px] font-medium text-[#4C0519]"
              >
                Cold Severity
              </label>
              <div className="flex items-center gap-2 tabular-nums">
                <span className="text-[11px] text-[#7F5560]">
                  {controls.temperature_c.toFixed(1)}°C
                </span>
                <span className="text-[12.5px] font-semibold text-[#9F1239] bg-[#FDECEF] px-1.5 py-0.5 rounded">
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
            <div className="flex justify-between text-[10.5px] text-[#7F5560] tabular-nums">
              <span>0.0 Mild</span>
              <span>0.5 Freeze</span>
              <span>1.0 Extreme</span>
            </div>
          </div>

          {/* Fog Density */}
          <div>
            <div className="flex items-baseline justify-between mb-1.5">
              <label
                htmlFor={fogId}
                className="text-[12.5px] font-medium text-[#4C0519]"
              >
                Fog Density
              </label>
              <span className="text-[12.5px] font-semibold text-[#9F1239] bg-[#FDECEF] px-1.5 py-0.5 rounded tabular-nums">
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
            <div className="flex justify-between text-[10.5px] text-[#7F5560] tabular-nums">
              <span>0.0 Clear</span>
              <span>0.5 Haze</span>
              <span>1.0 Dense</span>
            </div>
          </div>

          {/* Vehicle Capacity Factor */}
          <div>
            <div className="flex items-baseline justify-between mb-1.5">
              <label
                htmlFor={capacityId}
                className="text-[12.5px] font-medium text-[#4C0519]"
              >
                Vehicle Capacity Factor
              </label>
              <span className="text-[12.5px] font-semibold text-[#9F1239] bg-[#FDECEF] px-1.5 py-0.5 rounded tabular-nums">
                {Math.round(controls.vehicle_capacity_factor * 100)}% fleet
              </span>
            </div>
            <input
              id={capacityId}
              type="range"
              min={0.2}
              max={1}
              step={0.05}
              value={controls.vehicle_capacity_factor}
              aria-valuetext={`${Math.round(controls.vehicle_capacity_factor * 100)} percent usable fleet`}
              style={sliderStyle(controls.vehicle_capacity_factor, 0.2, 1)}
              onChange={(e) =>
                updateField(
                  "vehicle_capacity_factor",
                  parseFloat(e.target.value)
                )
              }
              className="winter-slider"
            />
            <div className="flex justify-between text-[10.5px] text-[#7F5560] tabular-nums">
              <span>20%</span>
              <span>60%</span>
              <span>100%</span>
            </div>
          </div>

          {/* Route Disruption Toggle */}
          <div className="pt-2 border-t border-[#F3D1D7]">
            <div className="flex items-center justify-between gap-3 py-1">
              <div>
                <label
                  htmlFor={disruptionId}
                  className="text-[12.5px] font-medium text-[#4C0519] cursor-pointer block"
                >
                  Route Disruption Active
                </label>
                <span className="text-[11px] text-[#7F5560]">
                  Restricts non-winterized corridors
                </span>
              </div>

              <div className="flex items-center gap-2">
                <span
                  className={`text-[11px] font-medium tabular-nums ${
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
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9F1239] ${
                    controls.route_disruption_active
                      ? "bg-[#E11D48] border-[#9F1239]"
                      : "bg-[#FECDD3] border-[#F3D1D7]"
                  }`}
                >
                  <span className="sr-only">Toggle route disruption</span>
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-[#FFFFFF] transition-transform ${
                      controls.route_disruption_active
                        ? "translate-x-5.5"
                        : "translate-x-1"
                    }`}
                  />
                </button>
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="space-y-2.5 pt-2 border-t border-[#F3D1D7]">
            {hasPendingChanges && (
              <div className="rounded bg-[#FDECEF] border border-[#F3D1D7] px-2.5 py-1.5 text-[11.5px] font-medium text-[#9F1239]">
                Parameters updated · Click Run Risk &amp; Optimize
              </div>
            )}

            <button
              type="button"
              onClick={onRun}
              disabled={isRunning}
              className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-[#9F1239] hover:bg-[#881337] disabled:opacity-55 disabled:cursor-not-allowed text-[#FFFFFF] text-[13px] font-semibold px-4 py-2.5 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9F1239]"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              {isRunning ? "Running..." : "Run Risk & Optimize"}
            </button>

            <div className="text-[11.5px] text-[#7F5560] text-center tabular-nums">
              {responseTimeMs !== null && lastUpdatedAt ? (
                <>
                  Recalculated in{" "}
                  <span className="font-bold text-[#9F1239]">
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
              className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-[#FFFFFF] hover:bg-[#FDECEF] border border-[#F3D1D7] text-[#9F1239] text-[12.5px] font-medium px-4 py-2 transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9F1239]"
            >
              <Bell className="w-3.5 h-3.5" />
              {isAlertSending ? "Sending Alert..." : "Trigger Demo Alert"}
            </button>

            {alertFeedback && (
              <div
                role="status"
                aria-live="polite"
                className={`rounded-md border px-3 py-2 text-[11.5px] leading-snug ${
                  alertFeedback.ok
                    ? "bg-[#FFF1F2] border-[#F3D1D7] border-l-2 border-l-[#9F1239] text-[#4C0519]"
                    : "bg-[#FFF1F2] border-[#F3D1D7] border-l-2 border-l-[#E11D48] text-[#9F1239]"
                }`}
              >
                {alertFeedback.text}
              </div>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
