"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Bell,
  Check,
  ChevronDown,
  ChevronRight,
  CloudUpload,
  ShieldCheck,
  X,
} from "lucide-react";
import { formatProductName } from "@/lib/api";
import type {
  AlertTestResponse,
  ApprovalStatus,
  AwsStatusResponse,
  OptimizePlanResponse,
  RiskEstimateResponse,
  ScenarioData,
  SnapshotUploadResponse,
  TownRollup,
  WhatIfControls,
} from "@/lib/types";

interface ApprovalAuditTabProps {
  scenario: ScenarioData | null;
  controls: WhatIfControls;
  riskData: RiskEstimateResponse | null;
  planData: OptimizePlanResponse | null;
  townRollups: TownRollup[];
  approvalStatus: ApprovalStatus;
  approvalTimestamp: string | null;
  rejectionReason: string;
  onRejectionReasonChange: (reason: string) => void;
  onApprovePlan: () => void;
  onRejectPlan: () => void;
  onResetApproval: () => void;
  responseTimeMs: number | null;
  awsStatus: AwsStatusResponse | null;
  lastAlertResponse: AlertTestResponse | null;
  isAlertSending: boolean;
  onTriggerAlert: () => void;
  lastSnapshotResponse: SnapshotUploadResponse | null;
  isSnapshotUploading: boolean;
  onSaveSnapshot: (payload: Record<string, unknown>) => void;
}

function countCapacityViolations(
  scenario: ScenarioData | null,
  planData: OptimizePlanResponse | null,
  controls: WhatIfControls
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
    const limit = v.base_capacity * controls.vehicle_capacity_factor;
    if (load > limit + 0.05) violations += 1;
  }

  for (const wh of scenario.warehouses ?? []) {
    for (const [prod, stock] of Object.entries(wh.available_stock ?? {})) {
      const load = whProdLoads.get(`${wh.warehouse_id}:${prod}`) ?? 0;
      const limit = stock * controls.warehouse_stock_factor;
      if (load > limit + 0.05) violations += 1;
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
  approvalStatus,
  approvalTimestamp,
  rejectionReason,
  onRejectionReasonChange,
  onApprovePlan,
  onRejectPlan,
  onResetApproval,
  responseTimeMs,
  awsStatus,
  lastAlertResponse,
  isAlertSending,
  onTriggerAlert,
  lastSnapshotResponse,
  isSnapshotUploading,
  onSaveSnapshot,
}: ApprovalAuditTabProps) {
  const [snapshotOpen, setSnapshotOpen] = useState(false);

  const highRiskTowns = townRollups
    .filter((t) => t.risk_level === "High")
    .map((t) => t.location_id);

  const thresholdBreaches = (riskData?.estimates ?? []).filter(
    (e) => e.risk_level === "High" || e.risk_level === "Medium"
  );

  const unmetTotal = planData
    ? planData.total_unmet_demand ??
      Object.values(planData.unmet_demand ?? {}).reduce((s, v) => s + v, 0)
    : 0;

  const capacityViolations = countCapacityViolations(
    scenario,
    planData,
    controls
  );

  const activePayloadSnapshot: Record<string, unknown> = {
    scenario_id: scenario?.scenario_id ?? "default_cold_snap",
    data_source: scenario?.data_source ?? "synthetic_demo",
    active_controls: controls,
    risk_summary: riskData?.summary ?? null,
    optimization_summary: planData
      ? {
          solver_status: planData.solver_status,
          solver_engine: planData.solver_engine,
          proven_optimal: planData.proven_optimal,
          total_allocated_units: planData.total_allocated_units,
          total_estimated_cost: planData.total_estimated_cost,
          unmet_demand: planData.unmet_demand,
        }
      : null,
    approval_decision: {
      status: approvalStatus,
      timestamp: approvalTimestamp,
      rejection_reason: approvalStatus === "rejected" ? rejectionReason : null,
    },
  };

  return (
    <div className="space-y-6">
      <div>
        <div className="text-[10.5px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
          Governance &amp; Alerting
        </div>
        <h3 className="font-editorial text-[22px] leading-tight font-medium tracking-tight text-[#4C0519] mt-1">
          Human-in-the-Loop Approval Center &amp; Threshold Alerts
        </h3>
        <p className="text-[12px] text-[#7F5560] mt-0.5">
          Explicit operator review, shortage breach monitoring, and AWS SNS / S3 integration status
        </p>
      </div>

      {/* Operator Review Card */}
      <div className="winter-card rounded-sm p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#EDC5CE]">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-[13px] font-semibold text-[#4C0519]">
              <ShieldCheck className="w-4 h-4 text-[#9F1239]" />
              Dispatch Sign-Off Review
              {planData && (
                <span className="font-mono text-[10.5px] font-medium px-2 py-0.5 rounded-sm bg-[#FFF7F8] border border-[#EDC5CE] text-[#9F1239]">
                  {planData.solver_status}
                </span>
              )}
            </div>
            <p className="text-[12.5px] font-medium text-[#9F1239]">
              Decision support only: WinterChain never triggers autonomous dispatch.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onApprovePlan}
              disabled={!planData}
              aria-pressed={approvalStatus === "approved"}
              className={`inline-flex items-center gap-1.5 rounded-sm px-3.5 py-2 text-[12.5px] font-semibold transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9F1239] ${
                approvalStatus === "approved"
                  ? "bg-[#9F1239] text-[#FFFFFF] border border-[#9F1239]"
                  : "bg-[#9F1239] hover:bg-[#881337] text-[#FFFFFF]"
              }`}
            >
              <Check className="w-4 h-4" />
              {approvalStatus === "approved" ? "Plan Approved" : "Approve Plan"}
            </button>

            <button
              type="button"
              onClick={onRejectPlan}
              disabled={!planData}
              aria-pressed={approvalStatus === "rejected"}
              className={`inline-flex items-center gap-1.5 rounded-sm px-3.5 py-2 text-[12.5px] font-semibold border transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9F1239] ${
                approvalStatus === "rejected"
                  ? "bg-[#E11D48] text-[#FFFFFF] border-[#E11D48]"
                  : "bg-[#FFFFFF] hover:bg-[#FFF1F2] text-[#E11D48] border-[#FDA4AF]"
              }`}
            >
              <X className="w-4 h-4" />
              {approvalStatus === "rejected" ? "Plan Rejected" : "Reject Plan"}
            </button>

            {approvalStatus !== "pending" && (
              <button
                type="button"
                onClick={onResetApproval}
                className="inline-flex items-center rounded-sm px-2.5 py-2 text-[12px] font-medium text-[#7F5560] hover:text-[#4C0519] border border-[#EDC5CE] bg-[#FFF7F8] hover:bg-[#FDECEF] cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Optional operator note for rejection / audit */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <label
            htmlFor="operator-audit-note"
            className="text-[11.5px] font-medium text-[#7F5560] shrink-0"
          >
            Operator Review Note:
          </label>
          <input
            id="operator-audit-note"
            type="text"
            value={rejectionReason}
            onChange={(e) => onRejectionReasonChange(e.target.value)}
            placeholder="Optional note or rejection reason (e.g., await winterized truck TRK-05)"
            className="flex-1 rounded-sm border border-[#EDC5CE] bg-[#FFF7F8] px-3 py-1.5 text-[12px] text-[#4C0519] placeholder:text-[#7F5560]/60 focus:outline-2 focus:outline-[#9F1239]"
          />
        </div>

        {/* Summary Grid */}
        <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-[12.5px] tabular-nums">
          <div>
            <dt className="text-[10.5px] uppercase tracking-[0.12em] text-[#7F5560]">
              Forecast Demand
            </dt>
            <dd className="mt-1 font-editorial text-[20px] font-medium text-[#4C0519]">
              {(riskData?.summary?.total_forecast_demand ?? 0).toLocaleString(
                undefined,
                { maximumFractionDigits: 1 }
              )}{" "}
              <span className="font-mono text-[11px] text-[#7F5560]">units</span>
            </dd>
          </div>

          <div>
            <dt className="text-[10.5px] uppercase tracking-[0.12em] text-[#7F5560]">
              Proposed Allocation
            </dt>
            <dd className="mt-1 font-editorial text-[20px] font-medium text-[#4C0519]">
              {(planData?.total_allocated_units ?? 0).toLocaleString(undefined, {
                maximumFractionDigits: 1,
              })}{" "}
              <span className="font-mono text-[11px] text-[#7F5560]">
                u ({planData?.allocations?.length ?? 0} legs)
              </span>
            </dd>
          </div>

          <div>
            <dt className="text-[10.5px] uppercase tracking-[0.12em] text-[#7F5560]">
              Unmet Demand
            </dt>
            <dd
              className={`mt-1 font-editorial text-[20px] font-medium ${
                unmetTotal > 0 ? "text-[#E11D48]" : "text-[#9F1239]"
              }`}
            >
              {unmetTotal.toLocaleString(undefined, {
                maximumFractionDigits: 1,
              })}{" "}
              <span className="font-mono text-[11px] text-[#7F5560]">units</span>
            </dd>
          </div>

          <div>
            <dt className="text-[10.5px] uppercase tracking-[0.12em] text-[#7F5560]">
              Scenario Response Time
            </dt>
            <dd className="mt-1 font-mono text-[15px] font-semibold text-[#9F1239]">
              {responseTimeMs !== null ? `${responseTimeMs} ms` : "—"}
            </dd>
          </div>

          <div>
            <dt className="text-[10.5px] uppercase tracking-[0.12em] text-[#7F5560]">
              Capacity Violations
            </dt>
            <dd
              className={`mt-1 font-mono text-[15px] font-semibold ${
                capacityViolations > 0 ? "text-[#E11D48]" : "text-[#4C0519]"
              }`}
            >
              {capacityViolations}
            </dd>
          </div>

          <div>
            <dt className="text-[10.5px] uppercase tracking-[0.12em] text-[#7F5560]">
              High-Risk Priority Towns
            </dt>
            <dd className="mt-1 text-[13.5px] font-semibold text-[#4C0519]">
              {highRiskTowns.length > 0 ? highRiskTowns.join(", ") : "None"}
            </dd>
          </div>
        </dl>

        {/* Approval Timestamp Banner */}
        <div
          role="status"
          aria-live="polite"
          className={`rounded-sm border px-3.5 py-2.5 text-[12px] flex flex-wrap items-center justify-between gap-2 ${
            approvalStatus === "approved"
              ? "bg-[#FDECEF] border-[#9F1239] text-[#4C0519]"
              : approvalStatus === "rejected"
              ? "bg-[#FFF1F2] border-[#E11D48] text-[#9F1239]"
              : "bg-[#FFF7F8] border-[#EDC5CE] text-[#7F5560]"
          }`}
        >
          <span>
            {approvalStatus === "approved"
              ? "Plan approved by operator for dispatch preparation (manual release required)."
              : approvalStatus === "rejected"
              ? `Plan rejected by operator${
                  rejectionReason ? `: ${rejectionReason}` : "."
                }`
              : "Pending operator review. Parameter adjustments automatically reset approval status."}
          </span>
          <span className="font-mono text-[11px] tabular-nums text-[#9F1239]">
            {approvalStatus === "approved" && approvalTimestamp
              ? `Approved at ${approvalTimestamp}`
              : approvalStatus === "rejected" && approvalTimestamp
              ? `Rejected at ${approvalTimestamp}`
              : "Status: Pending"}
          </span>
        </div>
      </div>

      {/* Threshold Breaches & AWS SNS / S3 Alerts Section */}
      <div className="winter-card rounded-sm p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#EDC5CE]">
          <div>
            <div className="inline-flex items-center gap-2 text-[13.5px] font-semibold text-[#4C0519]">
              <AlertTriangle className="w-4 h-4 text-[#E11D48]" />
              Shortage Threshold Breaches &amp; AWS SNS Alerts
            </div>
            <p className="text-[11.5px] text-[#7F5560] mt-0.5">
              AWS SNS:{" "}
              <strong className="text-[#4C0519]">
                {awsStatus?.sns_ready
                  ? "Configured (Live SNS)"
                  : "Local Simulation Mode (credentials/topic not set)"}
              </strong>{" "}
              · AWS S3:{" "}
              <strong className="text-[#4C0519]">
                {awsStatus?.s3_ready ? "Ready" : "Local Snapshot Only"}
              </strong>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onTriggerAlert}
              disabled={isAlertSending}
              className="inline-flex items-center gap-1.5 rounded-sm bg-[#9F1239] hover:bg-[#881337] disabled:opacity-55 text-[#FFFFFF] text-[12px] font-semibold px-3 py-1.5 cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5" />
              {isAlertSending ? "Sending..." : "Test Threshold Alert"}
            </button>

            <button
              type="button"
              onClick={() => onSaveSnapshot(activePayloadSnapshot)}
              disabled={isSnapshotUploading}
              className="inline-flex items-center gap-1.5 rounded-sm bg-[#FFFFFF] hover:bg-[#FDECEF] border border-[#EDC5CE] text-[#9F1239] text-[12px] font-medium px-3 py-1.5 cursor-pointer disabled:opacity-55"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              {isSnapshotUploading ? "Saving..." : "Sync S3 Snapshot"}
            </button>
          </div>
        </div>

        {thresholdBreaches.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {thresholdBreaches.map((item) => (
              <span
                key={`${item.location_id}-${item.product_id}`}
                className={`inline-flex items-center gap-1.5 rounded-sm border px-2.5 py-1 text-[11.5px] tabular-nums ${
                  item.risk_level === "High"
                    ? "bg-[#FFF1F2] border-[#FDA4AF] text-[#9F1239]"
                    : "bg-[#FFF7F8] border-[#EDC5CE] text-[#4C0519]"
                }`}
              >
                <span className="font-semibold">{item.location_id}</span>
                <span className="text-[#7F5560]">·</span>
                <span>{formatProductName(item.product_id)}</span>
                <span
                  className={`font-mono font-semibold ${
                    item.risk_level === "High" ? "text-[#E11D48]" : "text-[#9F1239]"
                  }`}
                >
                  {item.risk_level} ({item.shortage_gap.toFixed(0)} u gap)
                </span>
              </span>
            ))}
          </div>
        ) : (
          <p className="text-[12px] text-[#7F5560]">
            No shortage threshold breaches detected under current scenario parameters.
          </p>
        )}

        {lastAlertResponse && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-sm border border-[#EDC5CE] bg-[#FFF7F8] p-3 text-[12px] space-y-1"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-[#4C0519]">
                Latest Alert Response
              </span>
              <span
                className={`font-mono text-[10.5px] uppercase px-2 py-0.5 rounded-sm border ${
                  lastAlertResponse.mode === "aws_sns"
                    ? "bg-[#9F1239] text-[#FFFFFF] border-[#9F1239]"
                    : "bg-[#FDECEF] text-[#9F1239] border-[#EDC5CE]"
                }`}
              >
                {lastAlertResponse.mode === "aws_sns"
                  ? "LIVE AWS SNS"
                  : "SIMULATED (LOCAL)"}
              </span>
            </div>
            <p className="text-[#4C0519]">{lastAlertResponse.message}</p>
            {lastAlertResponse.reason && (
              <p className="text-[11px] text-[#7F5560]">
                Detail: {lastAlertResponse.reason}
              </p>
            )}
          </div>
        )}

        {lastSnapshotResponse && (
          <div className="rounded-sm border border-[#EDC5CE] bg-[#FFF7F8] px-3 py-2 text-[11.5px] text-[#4C0519] flex flex-wrap items-center justify-between gap-2">
            <span>{lastSnapshotResponse.message}</span>
            <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded-sm bg-[#FDECEF] text-[#9F1239] border border-[#EDC5CE]">
              {lastSnapshotResponse.mode}
            </span>
          </div>
        )}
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
            <div className="text-[13px] font-semibold text-[#4C0519]">
              Scenario JSON Snapshot Viewer
            </div>
            <div className="text-[11.5px] text-[#7F5560]">
              Read-only active scenario, optimization &amp; approval audit payload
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
          <div className="border-t border-[#EDC5CE] bg-[#FFF7F8] p-4">
            <pre className="font-mono text-[11.5px] leading-relaxed text-[#4C0519] overflow-x-auto max-h-[420px] tabular-nums">
              {JSON.stringify(activePayloadSnapshot, null, 2)}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
