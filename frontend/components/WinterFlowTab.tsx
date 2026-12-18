"use client";

import { useId } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Gauge,
  Scale,
  Truck,
} from "lucide-react";
import { formatProductName } from "@/lib/api";
import type {
  OptimizePlanResponse,
  ScenarioData,
  SimulationBaseline,
  TownRollup,
} from "@/lib/types";
import { RiskRouteMap } from "./RiskRouteMap";

interface WinterFlowTabProps {
  planData: OptimizePlanResponse | null;
  scenario: ScenarioData | null;
  townRollups: TownRollup[];
  baselineRun: SimulationBaseline | null;
  routeDisruptionActive: boolean;
  vehicleCapacityFactor: number;
  loading: boolean;
}

function formatSolverLabel(planData: OptimizePlanResponse): string {
  const engine =
    planData.solver_engine === "ortools_glop_lp"
      ? "OR-Tools LP"
      : planData.solver_engine === "scipy_highs_lp_fallback"
      ? "HiGHS LP"
      : planData.solver_engine ?? "LP Solver";
  if (planData.solver_status === "optimal") {
    return `Proven Optimal · ${engine}`;
  }
  if (planData.solver_status === "infeasible_service_targets") {
    return `Service Target Breached · ${engine}`;
  }
  if (planData.solver_status === "optimal_with_unmet_demand") {
    return `Constrained Optimum · ${engine}`;
  }
  return `${planData.solver_status} · ${engine}`;
}

export function WinterFlowTab({
  planData,
  scenario,
  townRollups,
  baselineRun,
  routeDisruptionActive,
  vehicleCapacityFactor,
  loading,
}: WinterFlowTabProps) {
  const captionId = useId();

  if (loading && !planData) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-lg border border-[#F3D1D7] rose-skeleton" />
        <div className="h-64 rounded-lg border border-[#F3D1D7] rose-skeleton" />
      </div>
    );
  }

  if (!planData) {
    return (
      <div className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg p-6 text-[13px] text-[#7F5560]">
        Run simulation to generate an optimized WinterFlow allocation matrix.
      </div>
    );
  }

  const unmetEntries = Object.entries(planData.unmet_demand);
  const totalUnmet = unmetEntries.reduce((sum, [, val]) => sum + val, 0);
  const solverLabel = formatSolverLabel(planData);

  // Per-town Before (local stock only) vs After (local stock + WinterFlow allocation)
  const shippedByTown = new Map<string, number>();
  for (const alloc of planData.allocations) {
    shippedByTown.set(
      alloc.location_id,
      (shippedByTown.get(alloc.location_id) ?? 0) + alloc.allocated_units
    );
  }

  const getRouteStatus = (warehouseId: string, locationId: string) => {
    const loc = scenario?.locations.find((l) => l.location_id === locationId);
    const route = loc?.warehouse_routes[warehouseId];
    if (!route) return { text: "Standard", disrupted: false };
    if (routeDisruptionActive && route.disrupted) {
      return {
        text: `Disrupted · ${route.distance_km} km (${route.travel_time_hours}h)`,
        disrupted: true,
      };
    }
    return {
      text: `Clear · ${route.distance_km} km (${route.travel_time_hours}h)`,
      disrupted: false,
    };
  };

  const currentCoverage = planData.demand_coverage_pct ?? 100;
  const baselineDeltaPct = baselineRun
    ? currentCoverage - baselineRun.demand_coverage_pct
    : 0;

  return (
    <div className="space-y-5">
      {/* Header & Solver Badge */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-[14px] font-semibold tracking-tight text-[#4C0519]">
            WinterFlow Constrained Allocation Plan
          </h3>
          <p className="text-[12px] text-[#7F5560]">{planData.notes}</p>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] font-semibold ${
            planData.solver_status === "optimal"
              ? "border-[#F3D1D7] bg-[#FDECEF] text-[#9F1239]"
              : "border-[#FDA4AF] bg-[#FFF1F2] text-[#E11D48]"
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              planData.solver_status === "optimal" ? "bg-[#9F1239]" : "bg-[#E11D48]"
            }`}
          />
          {solverLabel}
        </span>
      </div>

      {/* Allocation Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg px-4 py-3">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[#7F5560]">
            Total Shipped Qty
          </div>
          <div className="mt-1 text-[20px] font-bold text-[#4C0519] tabular-nums">
            {planData.total_allocated_units.toLocaleString(undefined, {
              maximumFractionDigits: 1,
            })}{" "}
            <span className="text-[12px] font-normal text-[#7F5560]">units</span>
          </div>
        </div>

        <div className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg px-4 py-3">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[#7F5560]">
            Estimated Dispatch Cost
          </div>
          <div className="mt-1 text-[20px] font-bold text-[#4C0519] tabular-nums">
            $
            {planData.total_estimated_cost.toLocaleString(undefined, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </div>
        </div>

        <div className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg px-4 py-3">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[#7F5560]">
            Objective Value
          </div>
          <div className="mt-1 text-[20px] font-bold text-[#9F1239] tabular-nums">
            {(planData.objective_value ?? 0).toLocaleString(undefined, {
              maximumFractionDigits: 1,
            })}
          </div>
          <div className="text-[10.5px] text-[#7F5560] tabular-nums">
            {planData.proven_optimal ? "Proven LP global minimum" : "Solver bound"}
          </div>
        </div>

        <div className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg px-4 py-3">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[#7F5560]">
            Active Fleet Vehicles
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Truck className="w-4 h-4 text-[#9F1239]" />
            {planData.vehicles_used.length > 0 ? (
              planData.vehicles_used.map((v) => (
                <span
                  key={v}
                  className="font-mono text-[11.5px] bg-[#FFF7F8] border border-[#F3D1D7] text-[#4C0519] px-2 py-0.5 rounded"
                >
                  {v}
                </span>
              ))
            ) : (
              <span className="text-[12px] text-[#7F5560]">None dispatched</span>
            )}
          </div>
        </div>
      </div>

      {/* Unmet Demand & Binding Constraints Callout */}
      {unmetEntries.length > 0 || (planData.binding_constraints?.length ?? 0) > 0 ? (
        <div
          role={unmetEntries.length > 0 ? "alert" : undefined}
          className={`bg-[#FFF1F2] border border-[#F3D1D7] border-l-4 ${
            unmetEntries.length > 0 ? "border-l-[#E11D48]" : "border-l-[#9F1239]"
          } rounded-lg p-4`}
        >
          <div className="flex items-start gap-3">
            <AlertTriangle
              className={`w-4 h-4 shrink-0 mt-0.5 ${
                unmetEntries.length > 0 ? "text-[#E11D48]" : "text-[#9F1239]"
              }`}
            />
            <div className="space-y-2 flex-1">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h4 className="text-[13px] font-semibold text-[#9F1239]">
                  {unmetEntries.length > 0
                    ? "Unmet Demand & Binding Constraints"
                    : "Binding Operational Constraints"}
                </h4>
                {unmetEntries.length > 0 && (
                  <span className="text-[12px] font-semibold text-[#E11D48] tabular-nums">
                    {totalUnmet.toLocaleString(undefined, {
                      maximumFractionDigits: 1,
                    })}{" "}
                    units unfulfilled
                  </span>
                )}
              </div>

              {unmetEntries.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-0.5">
                  {unmetEntries.map(([key, qty]) => {
                    const [loc, prod] = key.split(":");
                    return (
                      <span
                        key={key}
                        className="inline-flex items-center gap-1.5 rounded bg-[#FFFFFF] border border-[#F3D1D7] px-2.5 py-1 text-[11.5px] text-[#4C0519] tabular-nums"
                      >
                        <span className="font-semibold">{loc}</span>
                        <span className="text-[#7F5560]">·</span>
                        <span>{formatProductName(prod ?? "")}</span>
                        <span className="font-semibold text-[#E11D48]">
                          -{qty.toFixed(1)} u
                        </span>
                      </span>
                    );
                  })}
                </div>
              )}

              {planData.binding_constraints && planData.binding_constraints.length > 0 && (
                <ul className="space-y-1 pt-1 text-[11.5px] text-[#4C0519]">
                  {planData.binding_constraints.map((bc, idx) => (
                    <li key={idx}>• {bc}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-[#FFFFFF] border border-[#F3D1D7] border-l-4 border-l-[#9F1239] rounded-lg px-4 py-3 flex items-center gap-2.5 text-[12.5px] text-[#4C0519]">
          <CheckCircle2 className="w-4 h-4 text-[#9F1239] shrink-0" />
          <span>
            All forecast shortfalls are covered within current warehouse stock
            and fleet capacity ({Math.round(vehicleCapacityFactor * 100)}%
            usable fleet).
          </span>
        </div>
      )}

      {/* Vehicle Utilization & Objective Breakdown */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* Vehicle Utilization */}
        <div className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg p-5">
          <div className="flex items-center gap-2 mb-3">
            <Gauge className="w-4 h-4 text-[#9F1239]" />
            <h4 className="text-[13.5px] font-semibold text-[#4C0519]">
              Fleet Vehicle Utilization
            </h4>
          </div>
          <div className="space-y-3">
            {(planData.vehicle_utilization ?? []).map((veh) => (
              <div key={veh.vehicle_id} className="space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] tabular-nums">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-[#4C0519]">
                      {veh.vehicle_id}
                    </span>
                    <span className="text-[11px] text-[#7F5560]">
                      ({veh.home_warehouse})
                    </span>
                    <span
                      className={`text-[10.5px] px-1.5 py-0.5 rounded border ${
                        veh.winter_equipped
                          ? "bg-[#FDECEF] text-[#9F1239] border-[#F3D1D7]"
                          : "bg-[#FFF7F8] text-[#7F5560] border-[#F3D1D7]"
                      }`}
                    >
                      {veh.winter_equipped ? "Winter-Equipped" : "Standard"}
                    </span>
                  </div>
                  <span className="font-semibold text-[#4C0519]">
                    {veh.allocated_units.toFixed(1)} /{" "}
                    {veh.effective_capacity.toFixed(1)} u (
                    {veh.utilization_pct.toFixed(0)}%)
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-[#FFF7F8] border border-[#F3D1D7] overflow-hidden">
                  <div
                    className={`h-full ${
                      veh.utilization_pct >= 99.5
                        ? "bg-[#E11D48]"
                        : "bg-[#9F1239]"
                    }`}
                    style={{
                      width: `${Math.min(100, veh.utilization_pct)}%`,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Optimization Objective & Before/After Coverage */}
        <div className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Scale className="w-4 h-4 text-[#9F1239]" />
              <h4 className="text-[13.5px] font-semibold text-[#4C0519]">
                Before / After Allocation Comparison
              </h4>
            </div>
            {baselineRun && Math.abs(baselineDeltaPct) >= 0.05 && (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-[#FDECEF] text-[#9F1239] border border-[#F3D1D7] tabular-nums">
                vs Baseline: {baselineDeltaPct >= 0 ? "+" : ""}
                {baselineDeltaPct.toFixed(1)}% coverage
              </span>
            )}
          </div>

          <div className="space-y-2.5">
            {townRollups.map((town) => {
              const demand = Math.max(town.forecast_demand, 1);
              const beforeCovered = Math.min(town.available_stock, town.forecast_demand);
              const shipped = shippedByTown.get(town.location_id) ?? 0;
              const afterCovered = Math.min(
                town.forecast_demand,
                beforeCovered + shipped
              );
              const beforePct = (beforeCovered / demand) * 100;
              const afterPct = (afterCovered / demand) * 100;
              return (
                <div key={town.location_id} className="space-y-1 text-[12px] tabular-nums">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#4C0519]">
                      {town.location_id}{" "}
                      <span className="text-[11px] font-normal text-[#7F5560]">
                        (+{shipped.toFixed(0)} u allocated)
                      </span>
                    </span>
                    <span>
                      <span className="text-[#7F5560]">
                        {beforePct.toFixed(0)}%
                      </span>{" "}
                      →{" "}
                      <strong className="text-[#9F1239]">
                        {afterPct.toFixed(0)}%
                      </strong>
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-[#FFF7F8] border border-[#F3D1D7] overflow-hidden flex">
                    <div
                      className="h-full bg-[#FDA4AF]"
                      style={{ width: `${Math.min(100, beforePct)}%` }}
                      title={`Pre-dispatch stock: ${beforePct.toFixed(1)}%`}
                    />
                    <div
                      className="h-full bg-[#9F1239]"
                      style={{
                        width: `${Math.max(0, Math.min(100 - beforePct, afterPct - beforePct))}%`,
                      }}
                      title={`WinterFlow allocation: +${(afterPct - beforePct).toFixed(1)}%`}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {planData.objective_breakdown && (
            <div className="pt-3 border-t border-[#F3D1D7] grid grid-cols-2 gap-2 text-[11px] tabular-nums">
              <div className="rounded bg-[#FFF7F8] border border-[#F3D1D7] px-2.5 py-1.5">
                <span className="text-[#7F5560] block">Unmet Penalty (w=1000·P)</span>
                <strong className="text-[#4C0519]">
                  {planData.objective_breakdown.weighted_unmet_penalty.toLocaleString()}
                </strong>
              </div>
              <div className="rounded bg-[#FFF7F8] border border-[#F3D1D7] px-2.5 py-1.5">
                <span className="text-[#7F5560] block">Delivery Cost (w=1.0)</span>
                <strong className="text-[#4C0519]">
                  ${planData.objective_breakdown.delivery_cost.toLocaleString()}
                </strong>
              </div>
              <div className="rounded bg-[#FFF7F8] border border-[#F3D1D7] px-2.5 py-1.5">
                <span className="text-[#7F5560] block">Transit Time (w=0.5)</span>
                <strong className="text-[#4C0519]">
                  {planData.objective_breakdown.delivery_time_penalty.toLocaleString()}
                </strong>
              </div>
              <div className="rounded bg-[#FFF7F8] border border-[#F3D1D7] px-2.5 py-1.5">
                <span className="text-[#7F5560] block">Imbalance (w=150)</span>
                <strong className="text-[#4C0519]">
                  {planData.objective_breakdown.service_imbalance_penalty.toLocaleString()}
                </strong>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Compact Corridor & Allocation Map Preview */}
      <RiskRouteMap
        scenario={scenario}
        townRollups={townRollups}
        planData={planData}
        routeDisruptionActive={routeDisruptionActive}
        vehicleCapacityFactor={vehicleCapacityFactor}
        compact
      />

      {/* Shipment Matrix Table */}
      <div className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg overflow-hidden">
        <div
          tabIndex={0}
          role="region"
          aria-labelledby={captionId}
          className="winter-table-region"
        >
          <table className="w-full text-left border-collapse min-w-[660px]">
            <caption id={captionId} className="sr-only">
              Warehouse to town dispatch allocation matrix
            </caption>
            <thead>
              <tr className="bg-[#FFF7F8] border-b border-[#F3D1D7] text-[11px] font-semibold uppercase tracking-wider text-[#7F5560]">
                <th scope="col" className="py-3 px-4">
                  From Warehouse → To Location
                </th>
                <th scope="col" className="py-3 px-4">
                  Product
                </th>
                <th scope="col" className="py-3 px-4">
                  Vehicle
                </th>
                <th scope="col" className="py-3 px-4 text-right">
                  Shipped Qty
                </th>
                <th scope="col" className="py-3 px-4 text-right">
                  Estimated Cost
                </th>
                <th scope="col" className="py-3 px-4">
                  Route Status
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F3D1D7] text-[13px]">
              {planData.allocations.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="py-6 px-4 text-center text-[12.5px] text-[#7F5560]"
                  >
                    No dispatches allocated —{" "}
                    {unmetEntries.length > 0
                      ? "all usable transport paths or stock limits are constrained."
                      : "current town stock covers forecast demand."}
                  </td>
                </tr>
              ) : (
                planData.allocations.map((alloc, idx) => {
                  const routeStatus = getRouteStatus(
                    alloc.warehouse_id,
                    alloc.location_id
                  );
                  return (
                    <tr
                      key={`${alloc.warehouse_id}-${alloc.location_id}-${alloc.product_id}-${alloc.vehicle_id}-${idx}`}
                      className="hover:bg-[#FFF7F8]/70 transition-colors"
                    >
                      <th
                        scope="row"
                        className="py-3 px-4 font-semibold text-[#4C0519] whitespace-nowrap"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <span className="font-mono text-[12px] text-[#9F1239]">
                            {alloc.warehouse_id}
                          </span>
                          <ArrowRight className="w-3.5 h-3.5 text-[#7F5560]" />
                          <span>{alloc.location_id}</span>
                        </span>
                      </th>
                      <td className="py-3 px-4 text-[#4C0519] whitespace-nowrap">
                        {formatProductName(alloc.product_id)}
                      </td>
                      <td className="py-3 px-4 font-mono text-[12px] text-[#7F5560] whitespace-nowrap">
                        {alloc.vehicle_id ?? "—"}
                      </td>
                      <td className="py-3 px-4 text-right font-semibold text-[#4C0519] tabular-nums whitespace-nowrap">
                        {alloc.allocated_units.toLocaleString(undefined, {
                          maximumFractionDigits: 1,
                        })}
                      </td>
                      <td className="py-3 px-4 text-right text-[#7F5560] tabular-nums whitespace-nowrap">
                        $
                        {alloc.estimated_cost.toLocaleString(undefined, {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                            routeStatus.disrupted
                              ? "bg-[#FECDD3] text-[#881337] border-[#FDA4AF]"
                              : "bg-[#FDECEF] text-[#9F1239] border-[#F3D1D7]"
                          }`}
                        >
                          {routeStatus.text}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
