"use client";

import { useId } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, Truck } from "lucide-react";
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

  const unmetEntries = Object.entries(planData.unmet_demand);
  const totalUnmet = unmetEntries.reduce((sum, [, val]) => sum + val, 0);

  const isStub = planData.solver_status === "stub_pending_ortools";
  const solverLabel = isStub
    ? "Preview allocation · OR-Tools integration ready"
    : planData.solver_status;

  const getRouteStatus = (warehouseId: string, locationId: string) => {
    const loc = scenario?.locations.find((l) => l.location_id === locationId);
    const route = loc?.warehouse_routes[warehouseId];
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
    <div className="space-y-5">
      {/* Header & Solver Badge */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-[14px] font-semibold tracking-tight text-[#4C0519]">
            WinterFlow Dispatch Allocation Plan
          </h3>
          <p className="text-[12px] text-[#7F5560]">{planData.notes}</p>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#F3D1D7] bg-[#FDECEF] px-3 py-1 text-[11.5px] font-medium text-[#9F1239]">
          <span className="w-1.5 h-1.5 rounded-full bg-[#9F1239]" />
          {solverLabel}
        </span>
      </div>

      {/* Allocation Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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

      {/* Unmet Demand & Infeasibility Callout */}
      {unmetEntries.length > 0 ? (
        <div
          role="alert"
          className="bg-[#FFF1F2] border border-[#F3D1D7] border-l-4 border-l-[#E11D48] rounded-lg p-4"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-4 h-4 text-[#E11D48] shrink-0 mt-0.5" />
            <div className="space-y-2 flex-1">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h4 className="text-[13px] font-semibold text-[#9F1239]">
                  Unmet Demand &amp; Capacity Constraint Notice
                </h4>
                <span className="text-[12px] font-semibold text-[#E11D48] tabular-nums">
                  {totalUnmet.toLocaleString(undefined, {
                    maximumFractionDigits: 1,
                  })}{" "}
                  units unfulfilled
                </span>
              </div>
              <p className="text-[12px] text-[#4C0519]">
                Active fleet capacity ({Math.round(vehicleCapacityFactor * 100)}%)
                {routeDisruptionActive
                  ? " and disrupted corridor restrictions (winter-equipped vehicles only)"
                  : ""}{" "}
                prevent full shortfall coverage for the following items:
              </p>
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
                    No dispatches required — current town stock covers forecast
                    demand.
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
                      key={`${alloc.warehouse_id}-${alloc.location_id}-${alloc.product_id}-${idx}`}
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
