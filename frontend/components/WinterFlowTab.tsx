"use client";

import { useId } from "react";
import { AlertTriangle, ArrowRight } from "lucide-react";
import { formatProductName } from "@/lib/api";
import type { OptimizePlanResponse, ScenarioData, TownRollup } from "@/lib/types";
import { RiskRouteMap } from "./RiskRouteMap";

interface WinterFlowTabProps {
  planData: OptimizePlanResponse | null;
  scenario: ScenarioData | null;
  townRollups: TownRollup[];
  routeDisruptionActive: boolean;
  vehicleCapacityFactor: number;
  loading: boolean;
}

export function WinterFlowTab({
  planData,
  scenario,
  townRollups,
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
        Run WinterSignal risk &amp; optimization to generate an allocation matrix.
      </div>
    );
  }

  const unmetEntries = Object.entries(planData.unmet_demand ?? {});
  const totalUnmet =
    planData.total_unmet_demand ??
    unmetEntries.reduce((sum, [, val]) => sum + val, 0);
  const allocations = planData.allocations ?? [];
  const vehiclesUsed = planData.vehicles_used ?? [];

  const solverLabel =
    planData.solver_status === "optimal"
      ? "OR-Tools Optimal"
      : planData.solver_status === "feasible"
      ? "OR-Tools Feasible"
      : planData.solver_status === "infeasible"
      ? "OR-Tools Infeasible"
      : planData.solver_status === "stub_pending_ortools"
      ? "Preview allocation · OR-Tools integration ready"
      : planData.solver_status;

  const getRouteStatus = (warehouseId: string, locationId: string) => {
    const loc = (scenario?.locations ?? []).find(
      (l) => l.location_id === locationId
    );
    const route = loc?.warehouse_routes?.[warehouseId];
    if (!route) return { text: "Standard", disrupted: false };
    if (routeDisruptionActive && route.disrupted) {
      return {
        text: `Disrupted · ${route.distance_km} km`,
        disrupted: true,
      };
    }
    return {
      text: `Clear · ${route.distance_km} km`,
      disrupted: false,
    };
  };

  return (
    <div className="space-y-6">
      {/* Header & Solver Badge */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[10.5px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
            Constrained Allocation Engine
          </div>
          <h3 className="font-editorial text-[22px] leading-tight font-medium tracking-tight text-[#4C0519] mt-1">
            WinterFlow Dispatch Matrix
          </h3>
          <p className="text-[12px] text-[#7F5560] mt-0.5">{planData.notes}</p>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-sm border border-[#F3D1D7] bg-[#FDECEF] px-2.5 py-1 font-mono text-[11px] font-medium text-[#9F1239]">
          <span className="w-1.5 h-1.5 rounded-full bg-[#9F1239]" />
          {solverLabel}
        </span>
      </div>

      {/* Allocation Broadsheet Strip */}
      <div className="winter-card rounded-sm grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#EDC5CE]">
        <div className="px-5 py-4">
          <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
            Total Shipped Qty
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
            <span className="font-editorial text-[26px] leading-none font-medium text-[#4C0519]">
              {planData.total_allocated_units.toLocaleString(undefined, {
                maximumFractionDigits: 1,
              })}
            </span>
            <span className="font-mono text-[11px] text-[#7F5560]">units</span>
          </div>
        </div>

        <div className="px-5 py-4">
          <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
            Estimated Dispatch Cost
          </div>
          <div className="mt-1.5 font-editorial text-[26px] leading-none font-medium text-[#4C0519] tabular-nums">
            $
            {planData.total_estimated_cost.toLocaleString(undefined, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </div>
        </div>

        <div className="px-5 py-4">
          <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
            Active Fleet Vehicles
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {vehiclesUsed.length > 0 ? (
              vehiclesUsed.map((v) => (
                <span
                  key={v}
                  className="font-mono text-[11px] bg-[#FFF7F8] border border-[#F3D1D7] text-[#4C0519] px-2 py-0.5 rounded-sm"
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

      {/* Unmet Demand & Infeasibility Callout */}
      {unmetEntries.length > 0 ? (
        <div
          role="alert"
          className="bg-[#FFF1F2] border border-[#F3D1D7] border-l-2 border-l-[#E11D48] rounded-sm p-4"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-4 h-4 text-[#E11D48] shrink-0 mt-0.5" />
            <div className="space-y-2 flex-1">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h4 className="text-[12.5px] font-semibold text-[#9F1239]">
                  Unmet Demand &amp; Capacity Constraint Notice
                </h4>
                <span className="font-mono text-[11.5px] font-semibold text-[#E11D48] tabular-nums">
                  {totalUnmet.toLocaleString(undefined, {
                    maximumFractionDigits: 1,
                  })}{" "}
                  units unfulfilled
                </span>
              </div>
              <p className="text-[12px] text-[#4C0519]">
                Active fleet capacity ({Math.round(vehicleCapacityFactor * 100)}%)
                {routeDisruptionActive
                  ? " and disrupted corridor restrictions (WH-North → Town A blocked; winter-equipped vehicles only on disrupted lanes)"
                  : ""}{" "}
                prevent full shortfall coverage for the following items:
              </p>
              {planData.binding_constraints &&
                planData.binding_constraints.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 text-[11px] text-[#9F1239]">
                    {planData.binding_constraints.map((c, idx) => (
                      <span
                        key={idx}
                        className="rounded-sm bg-[#FDECEF] border border-[#F3D1D7] px-2 py-0.5 font-mono text-[10.5px]"
                      >
                        {c}
                      </span>
                    ))}
                  </div>
                )}
              <div className="flex flex-wrap gap-2 pt-0.5">
                {unmetEntries.map(([key, qty]) => {
                  const [loc, prod] = key.split(":");
                  return (
                    <span
                      key={key}
                      className="inline-flex items-center gap-1.5 rounded-sm bg-[#FFFFFF] border border-[#F3D1D7] px-2.5 py-1 text-[11.5px] text-[#4C0519] tabular-nums"
                    >
                      <span className="font-semibold">{loc}</span>
                      <span className="text-[#7F5560]">·</span>
                      <span>{formatProductName(prod ?? "")}</span>
                      <span className="font-mono font-semibold text-[#E11D48]">
                        -{qty.toFixed(1)} u
                      </span>
                    </span>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-[#FFFFFF] border border-[#F3D1D7] border-l-2 border-l-[#9F1239] rounded-sm px-4 py-3 text-[12px] text-[#4C0519]">
          All forecast shortfalls are covered within current warehouse stock and
          fleet capacity ({Math.round(vehicleCapacityFactor * 100)}% usable
          fleet).
        </div>
      )}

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
      <div className="winter-card rounded-sm overflow-hidden">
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
              <tr className="bg-[#FFF7F8] border-b border-[#F3D1D7] text-[10.5px] font-medium uppercase tracking-[0.12em] text-[#7F5560]">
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
              {allocations.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="py-6 px-4 text-center text-[12.5px] text-[#7F5560]"
                  >
                    No dispatches required — current town stock covers forecast
                    demand.
                  </td>
                </tr>
              ) : (
                allocations.map((alloc, idx) => {
                  const routeStatus = getRouteStatus(
                    alloc.warehouse_id,
                    alloc.location_id
                  );
                  return (
                    <tr
                      key={`${alloc.warehouse_id}-${alloc.location_id}-${alloc.product_id}-${idx}`}
                      className="hover:bg-[#FFF7F8]/70 transition-colors"
                    >
                      <th
                        scope="row"
                        className="py-3.5 px-4 font-semibold text-[#4C0519] whitespace-nowrap"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <span className="font-mono text-[12px] text-[#9F1239]">
                            {alloc.warehouse_id}
                          </span>
                          <ArrowRight className="w-3.5 h-3.5 text-[#7F5560]" />
                          <span>{alloc.location_id}</span>
                        </span>
                      </th>
                      <td className="py-3.5 px-4 text-[#4C0519] whitespace-nowrap">
                        {formatProductName(alloc.product_id)}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-[12px] text-[#7F5560] whitespace-nowrap">
                        {alloc.vehicle_id ?? "—"}
                      </td>
                      <td className="py-3.5 px-4 text-right font-semibold text-[#4C0519] tabular-nums whitespace-nowrap">
                        {alloc.allocated_units.toLocaleString(undefined, {
                          maximumFractionDigits: 1,
                        })}
                      </td>
                      <td className="py-3.5 px-4 text-right text-[#7F5560] tabular-nums whitespace-nowrap">
                        $
                        {alloc.estimated_cost.toLocaleString(undefined, {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-sm font-mono text-[10.5px] font-medium border ${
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
