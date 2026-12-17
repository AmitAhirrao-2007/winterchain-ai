"use client";

import { useState } from "react";
import { Check, ChevronDown, ChevronRight, ShieldCheck } from "lucide-react";
import type {
  OptimizePlanResponse,
  RiskEstimateResponse,
  ScenarioData,
  TownRollup,
  WhatIfControls,
} from "@/lib/types";

interface ApprovalAuditTabProps {
  scenario: ScenarioData | null;
  controls: WhatIfControls;
  riskData: RiskEstimateResponse | null;
  planData: OptimizePlanResponse | null;
  townRollups: TownRollup[];
  approvedAt: string | null;
  responseTimeMs: number | null;
  onToggleApprove: () => void;
}

function countCapacityViolations(
  scenario: ScenarioData | null,
  planData: OptimizePlanResponse | null,
  vehicleCapacityFactor: number
): number {
  if (!scenario || !planData) return 0;
  let violations = 0;

  const vehicleLoads = new Map<string, number>();
  const whProdLoads = new Map<string, number>();
  for (const alloc of planData.allocations) {
    if (alloc.vehicle_id) {
      vehicleLoads.set(
        alloc.vehicle_id,
        (vehicleLoads.get(alloc.vehicle_id) ?? 0) + alloc.allocated_units
      );
    }
    const key = `${alloc.warehouse_id}:${alloc.product_id}`;
    whProdLoads.set(key, (whProdLoads.get(key) ?? 0) + alloc.allocated_units);
  }

  for (const v of scenario.vehicles) {
    const load = vehicleLoads.get(v.vehicle_id) ?? 0;
    const limit = v.base_capacity * vehicleCapacityFactor;
    if (load > limit + 0.05) violations += 1;
  }

  for (const wh of scenario.warehouses) {
    for (const [prod, stock] of Object.entries(wh.available_stock)) {
      const load = whProdLoads.get(`${wh.warehouse_id}:${prod}`) ?? 0;
      if (load > stock + 0.05) violations += 1;
    }
  }

  return violations;
}

export function ApprovalAuditTab({
  scenario,
  controls,
  riskData,
  planData,
  townRollups,
  approvedAt,
  responseTimeMs,
  onToggleApprove,
}: ApprovalAuditTabProps) {
  const [snapshotOpen, setSnapshotOpen] = useState(false);

  const highRiskTowns = townRollups
    .filter((t) => t.risk_level === "High")
    .map((t) => t.location_id);

  const unmetTotal = planData
    ? Object.values(planData.unmet_demand).reduce((s, v) => s + v, 0)
    : 0;

  const capacityViolations = countCapacityViolations(
    scenario,
    planData,
    controls.vehicle_capacity_factor
  );

  const activePayloadSnapshot = {
    scenario_id: scenario?.scenario_id ?? "default_cold_snap",
    data_source: scenario?.data_source ?? "synthetic_demo",
    active_controls: controls,
    warehouses: scenario?.warehouses ?? [],
    locations: scenario?.locations ?? [],
    vehicles: scenario?.vehicles ?? [],
    route_constraints: scenario?.route_constraints ?? {},
  };

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-[14px] font-semibold tracking-tight text-[#4C0519]">
          Human-in-the-Loop Approval &amp; Audit
        </h3>
        <p className="text-[12px] text-[#7F5560]">
          Operator sign-off and transparent scenario audit trail
        </p>
      </div>

      {/* Operator Review Card */}
      <div className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#F3D1D7]">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-[13px] font-semibold text-[#4C0519]">
              <ShieldCheck className="w-4 h-4 text-[#9F1239]" />
              Dispatch Sign-Off Review
            </div>
            <p className="text-[12.5px] font-medium text-[#9F1239]">
              WinterChain recommends; a human operator approves every dispatch.
            </p>
          </div>

          <button
            type="button"
            onClick={onToggleApprove}
            disabled={!planData}
            aria-pressed={Boolean(approvedAt)}
            className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-[13px] font-semibold transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9F1239] ${
              approvedAt
                ? "bg-[#FDECEF] text-[#9F1239] border border-[#9F1239]"
                : "bg-[#9F1239] hover:bg-[#881337] text-[#FFFFFF]"
            }`}
          >
            <Check className="w-4 h-4" />
            {approvedAt
              ? "Approved · Revoke Sign-Off"
              : "Approve Recommended Dispatch"}
          </button>
        </div>

        {/* Summary Grid */}
        <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-[12.5px] tabular-nums">
          <div>
            <dt className="text-[11px] uppercase tracking-wider text-[#7F5560]">
              Forecast Demand
            </dt>
            <dd className="mt-1 text-[16px] font-semibold text-[#4C0519]">
              {(riskData?.summary.total_forecast_demand ?? 0).toLocaleString(
                undefined,
                { maximumFractionDigits: 1 }
              )}{" "}
              units
            </dd>
          </div>

          <div>
            <dt className="text-[11px] uppercase tracking-wider text-[#7F5560]">
              Planned Allocation
            </dt>
            <dd className="mt-1 text-[16px] font-semibold text-[#4C0519]">
              {(planData?.total_allocated_units ?? 0).toLocaleString(undefined, {
                maximumFractionDigits: 1,
              })}{" "}
              units ({planData?.allocations.length ?? 0} legs)
            </dd>
          </div>

          <div>
            <dt className="text-[11px] uppercase tracking-wider text-[#7F5560]">
              Unmet Demand
            </dt>
            <dd
              className={`mt-1 text-[16px] font-semibold ${
                unmetTotal > 0 ? "text-[#E11D48]" : "text-[#9F1239]"
              }`}
            >
              {unmetTotal.toLocaleString(undefined, {
                maximumFractionDigits: 1,
              })}{" "}
              units
            </dd>
          </div>

          <div>
            <dt className="text-[11px] uppercase tracking-wider text-[#7F5560]">
              Scenario Response Time
            </dt>
            <dd className="mt-1 text-[16px] font-semibold text-[#9F1239]">
              {responseTimeMs !== null ? `${responseTimeMs} ms` : "—"}
            </dd>
          </div>

          <div>
            <dt className="text-[11px] uppercase tracking-wider text-[#7F5560]">
              Capacity Violations
            </dt>
            <dd
              className={`mt-1 text-[16px] font-semibold ${
                capacityViolations > 0 ? "text-[#E11D48]" : "text-[#4C0519]"
              }`}
            >
              {capacityViolations}
            </dd>
          </div>

          <div>
            <dt className="text-[11px] uppercase tracking-wider text-[#7F5560]">
              High-Risk Priority Towns
            </dt>
            <dd className="mt-1 text-[14px] font-semibold text-[#4C0519]">
              {highRiskTowns.length > 0 ? highRiskTowns.join(", ") : "None"}
            </dd>
          </div>
        </dl>

        {/* Approval Timestamp Banner */}
        <div
          role="status"
          aria-live="polite"
          className={`rounded-md border px-3.5 py-2.5 text-[12px] flex flex-wrap items-center justify-between gap-2 ${
            approvedAt
              ? "bg-[#FDECEF] border-[#F3D1D7] text-[#4C0519]"
              : "bg-[#FFF7F8] border-[#F3D1D7] text-[#7F5560]"
          }`}
        >
          <span>
            {approvedAt
              ? "Dispatch plan approved for operational execution."
              : "Pending operator review. Parameter adjustments automatically clear prior approval."}
          </span>
          <span className="font-mono text-[11.5px] tabular-nums text-[#9F1239]">
            {approvedAt ? `Approved at ${approvedAt}` : "Status: Unapproved"}
          </span>
        </div>
      </div>

      {/* Collapsible Scenario JSON Snapshot Viewer */}
      <div className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg overflow-hidden">
        <button
          type="button"
          onClick={() => setSnapshotOpen((prev) => !prev)}
          aria-expanded={snapshotOpen}
          className="w-full flex items-center justify-between px-5 py-3.5 text-left hover:bg-[#FFF7F8] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#9F1239]"
        >
          <div>
            <div className="text-[13px] font-semibold text-[#4C0519]">
              Scenario JSON Snapshot Viewer
            </div>
            <div className="text-[11.5px] text-[#7F5560]">
              Read-only active scenario &amp; operational parameter payload
            </div>
          </div>
          <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[#9F1239]">
            {snapshotOpen ? (
              <>
                Hide JSON <ChevronDown className="w-4 h-4" />
              </>
            ) : (
              <>
                Inspect JSON <ChevronRight className="w-4 h-4" />
              </>
            )}
          </span>
        </button>

        {snapshotOpen && (
          <div className="border-t border-[#F3D1D7] bg-[#FFF7F8] p-4">
            <pre className="font-mono text-[11.5px] leading-relaxed text-[#4C0519] overflow-x-auto max-h-[420px] tabular-nums">
              {JSON.stringify(activePayloadSnapshot, null, 2)}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
