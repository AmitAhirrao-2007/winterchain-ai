"use client";

import { useState } from "react";
import { Check, ChevronDown, ChevronRight } from "lucide-react";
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
  for (const alloc of planData.allocations ?? []) {
    if (alloc.vehicle_id) {
      vehicleLoads.set(
        alloc.vehicle_id,
        (vehicleLoads.get(alloc.vehicle_id) ?? 0) + alloc.allocated_units
      );
    }
    const key = `${alloc.warehouse_id}:${alloc.product_id}`;
    whProdLoads.set(key, (whProdLoads.get(key) ?? 0) + alloc.allocated_units);
  }

  for (const v of scenario.vehicles ?? []) {
    const load = vehicleLoads.get(v.vehicle_id) ?? 0;
    const limit = v.base_capacity * vehicleCapacityFactor;
    if (load > limit + 0.05) violations += 1;
  }

  for (const wh of scenario.warehouses ?? []) {
    for (const [prod, stock] of Object.entries(wh.available_stock ?? {})) {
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
    ? planData.total_unmet_demand ??
      Object.values(planData.unmet_demand ?? {}).reduce((s, v) => s + v, 0)
    : 0;

  const capacityViolations =
    planData?.capacity_violations ??
    countCapacityViolations(scenario, planData, controls.vehicle_capacity_factor);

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
    <div className="space-y-6">
      <div>
        <div className="text-[10.5px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
          Operational Governance
        </div>
        <h3 className="font-editorial text-[22px] leading-tight font-medium tracking-tight text-[#4C0519] mt-1">
          Human-in-the-Loop Approval &amp; Audit
        </h3>
        <p className="text-[12px] text-[#7F5560] mt-0.5">
          Operator sign-off and transparent scenario audit trail
        </p>
      </div>

      {/* Operator Review Broadsheet Ledger */}
      <div className="winter-card rounded-sm overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-[#F3D1D7]">
          <div className="space-y-0.5">
            <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
              Dispatch Sign-Off Review
            </div>
            <p className="text-[13px] font-medium text-[#9F1239]">
              WinterChain recommends; a human operator approves every dispatch.
            </p>
          </div>

          <button
            type="button"
            onClick={onToggleApprove}
            disabled={!planData}
            aria-pressed={Boolean(approvedAt)}
            className={`inline-flex items-center gap-2 rounded-sm px-4 py-2 text-[12.5px] font-semibold transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9F1239] ${
              approvedAt
                ? "bg-[#FDECEF] text-[#9F1239] border border-[#9F1239]"
                : "bg-[#4C0519] hover:bg-[#9F1239] text-[#FFFFFF]"
            }`}
          >
            <Check className="w-3.5 h-3.5" />
            {approvedAt
              ? "Approved · Revoke Sign-Off"
              : "Approve Recommended Dispatch"}
          </button>
        </div>

        {/* Summary Grid with Hairline Dividers */}
        <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#F3D1D7] text-[12.5px] tabular-nums">
          <div className="px-5 py-4 border-b border-[#F3D1D7]">
            <dt className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
              Forecast Demand
            </dt>
            <dd className="mt-1.5 font-editorial text-[24px] leading-none font-medium text-[#4C0519]">
              {(riskData?.summary.total_forecast_demand ?? 0).toLocaleString(
                undefined,
                { maximumFractionDigits: 1 }
              )}{" "}
              <span className="font-mono text-[11px] text-[#7F5560]">u</span>
            </dd>
          </div>

          <div className="px-5 py-4 border-b border-[#F3D1D7]">
            <dt className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
              Planned Allocation
            </dt>
            <dd className="mt-1.5 font-editorial text-[24px] leading-none font-medium text-[#4C0519]">
              {(planData?.total_allocated_units ?? 0).toLocaleString(undefined, {
                maximumFractionDigits: 1,
              })}{" "}
              <span className="font-mono text-[11px] text-[#7F5560]">
                u ({planData?.allocations?.length ?? 0} legs)
              </span>
            </dd>
          </div>

          <div className="px-5 py-4 border-b border-[#F3D1D7]">
            <dt className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
              Unmet Demand
            </dt>
            <dd
              className={`mt-1.5 font-editorial text-[24px] leading-none font-medium ${
                unmetTotal > 0 ? "text-[#E11D48]" : "text-[#9F1239]"
              }`}
            >
              {unmetTotal.toLocaleString(undefined, {
                maximumFractionDigits: 1,
              })}{" "}
              <span className="font-mono text-[11px] text-[#7F5560]">u</span>
            </dd>
          </div>

          <div className="px-5 py-4">
            <dt className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
              Scenario Response Time
            </dt>
            <dd className="mt-1.5 font-editorial text-[24px] leading-none font-medium text-[#9F1239]">
              {responseTimeMs !== null ? `${responseTimeMs} ms` : "—"}
            </dd>
          </div>

          <div className="px-5 py-4">
            <dt className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
              Capacity Violations
            </dt>
            <dd
              className={`mt-1.5 font-editorial text-[24px] leading-none font-medium ${
                capacityViolations > 0 ? "text-[#E11D48]" : "text-[#4C0519]"
              }`}
            >
              {capacityViolations}
            </dd>
          </div>

          <div className="px-5 py-4">
            <dt className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
              High-Risk Priority Towns
            </dt>
            <dd className="mt-1.5 text-[14px] font-semibold text-[#4C0519]">
              {highRiskTowns.length > 0 ? highRiskTowns.join(", ") : "None"}
            </dd>
          </div>
        </dl>

        {/* Approval Timestamp Banner */}
        <div
          role="status"
          aria-live="polite"
          className={`border-t border-[#F3D1D7] px-5 py-3 text-[12px] flex flex-wrap items-center justify-between gap-2 ${
            approvedAt
              ? "bg-[#FDECEF] text-[#4C0519]"
              : "bg-[#FFF7F8] text-[#7F5560]"
          }`}
        >
          <span>
            {approvedAt
              ? "Dispatch plan approved for operational execution."
              : "Pending operator review. Parameter adjustments automatically clear prior approval."}
          </span>
          <span className="font-mono text-[11px] tabular-nums text-[#9F1239]">
            {approvedAt ? `Approved at ${approvedAt}` : "Status: Unapproved"}
          </span>
        </div>
      </div>

      {/* Collapsible Scenario JSON Snapshot Viewer */}
      <div className="winter-card rounded-sm overflow-hidden">
        <button
          type="button"
          onClick={() => setSnapshotOpen((prev) => !prev)}
          aria-expanded={snapshotOpen}
          className="w-full flex items-center justify-between px-5 py-3.5 text-left hover:bg-[#FFF7F8] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#9F1239]"
        >
          <div>
            <div className="text-[12.5px] font-semibold text-[#4C0519]">
              Scenario JSON Snapshot Viewer
            </div>
            <div className="text-[11px] text-[#7F5560]">
              Read-only active scenario &amp; operational parameter payload
            </div>
          </div>
          <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-[#9F1239]">
            {snapshotOpen ? (
              <>
                Hide JSON <ChevronDown className="w-3.5 h-3.5" />
              </>
            ) : (
              <>
                Inspect JSON <ChevronRight className="w-3.5 h-3.5" />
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
