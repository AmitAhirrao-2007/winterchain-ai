"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, RefreshCw, X } from "lucide-react";
import {
  buildTownRollups,
  estimateRisk,
  getAwsStatus,
  getHealth,
  getScenario,
  optimizePlan,
  saveScenarioSnapshot,
  triggerDemoAlert,
} from "@/lib/api";
import type {
  AlertTestResponse,
  ApprovalStatus,
  AwsStatusResponse,
  HealthResponse,
  OptimizePlanResponse,
  RiskEstimateResponse,
  ScenarioData,
  SimulationBaseline,
  SnapshotUploadResponse,
  WhatIfControls,
} from "@/lib/types";
import { ApprovalAuditTab } from "./ApprovalAuditTab";
import { ControlRail, type ScenarioPresetId } from "./ControlRail";
import { KpiStrip } from "./KpiStrip";
import { WinterFlowTab } from "./WinterFlowTab";
import { WinterSignalTab } from "./WinterSignalTab";

type TabId = "wintersignal" | "winterflow" | "approval";

const DEFAULT_CONTROLS: WhatIfControls = {
  cold_severity: 0.85,
  fog_density: 0.65,
  vehicle_capacity_factor: 0.7,
  route_disruption_active: true,
  temperature_c: -22.5,
  warehouse_stock_factor: 1.0,
  location_demand_factor: 1.0,
  closed_routes: [],
};

const TABS: Array<{ id: TabId; label: string }> = [
  { id: "wintersignal", label: "WinterSignal (Risk & Demand)" },
  { id: "winterflow", label: "WinterFlow (Allocation Plan)" },
  { id: "approval", label: "Approval & Alerts" },
];

function controlsEqual(a: WhatIfControls, b: WhatIfControls): boolean {
  return (
    a.cold_severity === b.cold_severity &&
    a.fog_density === b.fog_density &&
    a.vehicle_capacity_factor === b.vehicle_capacity_factor &&
    a.route_disruption_active === b.route_disruption_active &&
    a.warehouse_stock_factor === b.warehouse_stock_factor &&
    a.location_demand_factor === b.location_demand_factor &&
    a.closed_routes.length === b.closed_routes.length &&
    a.closed_routes.every((r, idx) => r === b.closed_routes[idx])
  );
}

function buildBaselineSnapshot(
  riskRes: RiskEstimateResponse,
  planRes: OptimizePlanResponse
): SimulationBaseline {
  const totalUnmet = Object.values(planRes.unmet_demand).reduce(
    (s, v) => s + v,
    0
  );
  return {
    demand_coverage_pct: planRes.demand_coverage_pct ?? 100,
    total_forecast_demand: riskRes.summary.total_forecast_demand,
    total_allocated_units: planRes.total_allocated_units,
    total_unmet_units: totalUnmet,
    total_estimated_cost: planRes.total_estimated_cost,
  };
}

export function WinterChainDashboard() {
  const baseId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [activeTab, setActiveTab] = useState<TabId>("wintersignal");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [awsStatus, setAwsStatus] = useState<AwsStatusResponse | null>(null);
  const [backendOnline, setBackendOnline] = useState<boolean | null>(null);
  const [backendError, setBackendError] = useState<string | null>(null);

  const [scenario, setScenario] = useState<ScenarioData | null>(null);
  const [activePresetId, setActivePresetId] =
    useState<ScenarioPresetId>("default_cold_snap");
  const [isSwitchingPreset, setIsSwitchingPreset] = useState<boolean>(false);
  const [controls, setControls] = useState<WhatIfControls>(DEFAULT_CONTROLS);
  const [defaultControls, setDefaultControls] =
    useState<WhatIfControls>(DEFAULT_CONTROLS);

  const [riskData, setRiskData] = useState<RiskEstimateResponse | null>(null);
  const [planData, setPlanData] = useState<OptimizePlanResponse | null>(null);
  const [baselineRun, setBaselineRun] = useState<SimulationBaseline | null>(
    null
  );
  const [selectedProduct, setSelectedProduct] = useState<string>("all");

  const [initialLoading, setInitialLoading] = useState<boolean>(true);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [isAlertSending, setIsAlertSending] = useState<boolean>(false);
  const [isSnapshotUploading, setIsSnapshotUploading] =
    useState<boolean>(false);
  const [alertFeedback, setAlertFeedback] = useState<{
    ok: boolean;
    text: string;
    mode?: string;
  } | null>(null);
  const [lastAlertResponse, setLastAlertResponse] =
    useState<AlertTestResponse | null>(null);
  const [lastSnapshotResponse, setLastSnapshotResponse] =
    useState<SnapshotUploadResponse | null>(null);

  const [approvalStatus, setApprovalStatus] =
    useState<ApprovalStatus>("pending");
  const [approvalTimestamp, setApprovalTimestamp] = useState<string | null>(
    null
  );
  const [rejectionReason, setRejectionReason] = useState<string>("");

  const [responseTimeMs, setResponseTimeMs] = useState<number | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [evaluatedControls, setEvaluatedControls] =
    useState<WhatIfControls>(DEFAULT_CONTROLS);

  const [toast, setToast] = useState<{
    ok: boolean;
    title: string;
    detail?: string;
  } | null>(null);

  const showToast = useCallback(
    (ok: boolean, title: string, detail?: string) => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
      setToast({ ok, title, detail });
      toastTimerRef.current = setTimeout(() => {
        setToast(null);
      }, 4500);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const runEvaluation = useCallback(
    async (
      activeScenario: ScenarioData,
      activeControls: WhatIfControls,
      options?: { setAsBaseline?: boolean; announce?: boolean }
    ) => {
      setIsRunning(true);
      setBackendError(null);
      try {
        const t0 = performance.now();
        const riskRes = await estimateRisk(activeScenario, activeControls);
        const planRes = await optimizePlan(
          activeScenario,
          riskRes.estimates,
          activeControls
        );
        const elapsedMs = Math.round(performance.now() - t0);

        setRiskData(riskRes);
        setPlanData(planRes);
        if (options?.setAsBaseline) {
          setBaselineRun(buildBaselineSnapshot(riskRes, planRes));
        }
        setEvaluatedControls(activeControls);
        setResponseTimeMs(elapsedMs);
        setLastUpdatedAt(
          new Date().toLocaleTimeString(undefined, {
            hour: "numeric",
            minute: "2-digit",
          })
        );
        setBackendOnline(true);

        if (options?.announce) {
          showToast(
            true,
            "Simulation recalculated",
            `${planRes.total_allocated_units.toFixed(
              0
            )} units allocated (${(planRes.demand_coverage_pct ?? 100).toFixed(
              1
            )}% coverage) in ${elapsedMs} ms`
          );
        }

        const [healthRes, awsRes] = await Promise.all([
          getHealth().catch(() => null),
          getAwsStatus().catch(() => null),
        ]);
        if (healthRes) {
          setHealth(healthRes);
          setBackendOnline(healthRes.status === "ok");
        }
        if (awsRes) {
          setAwsStatus(awsRes);
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "Unable to reach WinterChain FastAPI backend.";
        setBackendOnline(false);
        setBackendError(msg);
        showToast(false, "Simulation failed", msg);
      } finally {
        setIsRunning(false);
      }
    },
    [showToast]
  );

  const loadInitialData = useCallback(async () => {
    const [healthRes, scenarioRes, awsRes] = await Promise.all([
      getHealth(),
      getScenario("default_cold_snap"),
      getAwsStatus().catch(() => null),
    ]);
    const initialControls: WhatIfControls = {
      cold_severity: scenarioRes.weather.cold_severity,
      fog_density: scenarioRes.weather.fog_density,
      vehicle_capacity_factor: scenarioRes.weather.vehicle_capacity_factor,
      route_disruption_active: scenarioRes.weather.route_disruption_active,
      temperature_c: scenarioRes.weather.temperature_c,
      warehouse_stock_factor: 1.0,
      location_demand_factor: 1.0,
      closed_routes: [],
    };
    const t0 = performance.now();
    const riskRes = await estimateRisk(scenarioRes, initialControls);
    const planRes = await optimizePlan(
      scenarioRes,
      riskRes.estimates,
      initialControls
    );
    const elapsedMs = Math.round(performance.now() - t0);
    return {
      healthRes,
      awsRes,
      scenarioRes,
      initialControls,
      riskRes,
      planRes,
      elapsedMs,
    };
  }, []);

  const bootstrap = useCallback(async () => {
    setInitialLoading(true);
    setBackendError(null);
    try {
      const data = await loadInitialData();
      setHealth(data.healthRes);
      if (data.awsRes) setAwsStatus(data.awsRes);
      setBackendOnline(data.healthRes.status === "ok");
      setScenario(data.scenarioRes);
      setControls(data.initialControls);
      setDefaultControls(data.initialControls);
      setRiskData(data.riskRes);
      setPlanData(data.planRes);
      setBaselineRun(buildBaselineSnapshot(data.riskRes, data.planRes));
      setEvaluatedControls(data.initialControls);
      setResponseTimeMs(data.elapsedMs);
      setLastUpdatedAt(
        new Date().toLocaleTimeString(undefined, {
          hour: "numeric",
          minute: "2-digit",
        })
      );
    } catch (err) {
      setBackendOnline(false);
      setBackendError(
        err instanceof Error
          ? err.message
          : "Unable to connect to FastAPI backend."
      );
    } finally {
      setInitialLoading(false);
    }
  }, [loadInitialData]);

  useEffect(() => {
    let cancelled = false;
    loadInitialData()
      .then((data) => {
        if (cancelled) return;
        setHealth(data.healthRes);
        if (data.awsRes) setAwsStatus(data.awsRes);
        setBackendOnline(data.healthRes.status === "ok");
        setScenario(data.scenarioRes);
        setControls(data.initialControls);
        setDefaultControls(data.initialControls);
        setRiskData(data.riskRes);
        setPlanData(data.planRes);
        setBaselineRun(buildBaselineSnapshot(data.riskRes, data.planRes));
        setEvaluatedControls(data.initialControls);
        setResponseTimeMs(data.elapsedMs);
        setLastUpdatedAt(
          new Date().toLocaleTimeString(undefined, {
            hour: "numeric",
            minute: "2-digit",
          })
        );
        setBackendError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setBackendOnline(false);
        setBackendError(
          err instanceof Error
            ? err.message
            : "Unable to connect to FastAPI backend."
        );
      })
      .finally(() => {
        if (!cancelled) {
          setInitialLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [loadInitialData]);

  const clearApproval = () => {
    setApprovalStatus("pending");
    setApprovalTimestamp(null);
  };

  const handleControlsChange = (next: WhatIfControls) => {
    setControls(next);
    clearApproval();
  };

  const handleRun = async () => {
    if (!scenario) {
      await bootstrap();
      return;
    }
    clearApproval();
    await runEvaluation(scenario, controls, { announce: true });
  };

  const handleReset = async () => {
    setControls(defaultControls);
    clearApproval();
    if (scenario) {
      await runEvaluation(scenario, defaultControls, {
        setAsBaseline: true,
        announce: true,
      });
    }
  };

  const handleSelectPreset = async (presetId: ScenarioPresetId) => {
    setIsSwitchingPreset(true);
    setBackendError(null);
    clearApproval();
    setAlertFeedback(null);
    setLastAlertResponse(null);
    setLastSnapshotResponse(null);
    try {
      const nextScenario = await getScenario(presetId);
      const nextControls: WhatIfControls = {
        cold_severity: nextScenario.weather.cold_severity,
        fog_density: nextScenario.weather.fog_density,
        vehicle_capacity_factor: nextScenario.weather.vehicle_capacity_factor,
        route_disruption_active: nextScenario.weather.route_disruption_active,
        temperature_c: nextScenario.weather.temperature_c,
        warehouse_stock_factor: 1.0,
        location_demand_factor: 1.0,
        closed_routes: [],
      };
      setActivePresetId(presetId);
      setScenario(nextScenario);
      setControls(nextControls);
      setDefaultControls(nextControls);
      await runEvaluation(nextScenario, nextControls, {
        setAsBaseline: true,
        announce: true,
      });
    } catch (err) {
      setBackendOnline(false);
      setBackendError(
        err instanceof Error
          ? err.message
          : `Failed to load scenario preset '${presetId}'.`
      );
    } finally {
      setIsSwitchingPreset(false);
    }
  };

  const handleTriggerAlert = async () => {
    setIsAlertSending(true);
    setAlertFeedback(null);
    try {
      const topTown =
        townRollups.find((t) => t.risk_level === "High") ?? townRollups[0];
      const res = await triggerDemoAlert(
        topTown
          ? {
              location_id: topTown.location_id,
              risk_level: topTown.risk_level,
              shortage_gap: topTown.shortage_gap,
              message: `WinterChain alert check for ${topTown.location_id}`,
            }
          : undefined
      );
      setLastAlertResponse(res);
      setAlertFeedback({
        ok: res.status !== "error",
        text: res.message,
        mode: res.mode,
      });
      showToast(
        res.status !== "error",
        res.mode === "aws_sns" ? "AWS SNS alert published" : "Simulated alert logged",
        res.message
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Alert trigger failed.";
      setAlertFeedback({
        ok: false,
        text: `Alert failed: ${msg}`,
      });
      showToast(false, "Alert trigger failed", msg);
    } finally {
      setIsAlertSending(false);
    }
  };

  const handleSaveSnapshot = async (payload: Record<string, unknown>) => {
    if (!scenario) return;
    setIsSnapshotUploading(true);
    try {
      const res = await saveScenarioSnapshot(scenario.scenario_id, payload);
      setLastSnapshotResponse(res);
      showToast(
        res.status !== "error",
        res.mode === "aws_s3" ? "S3 snapshot uploaded" : "Snapshot check complete",
        res.message
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Snapshot upload failed.";
      showToast(false, "Snapshot upload failed", msg);
    } finally {
      setIsSnapshotUploading(false);
    }
  };

  const formatNow = () =>
    new Date().toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });

  const handleApprovePlan = () => {
    const ts = formatNow();
    setApprovalStatus("approved");
    setApprovalTimestamp(ts);
    showToast(
      true,
      "Dispatch plan approved",
      `Operator sign-off recorded at ${ts} (no autonomous dispatch).`
    );
  };

  const handleRejectPlan = () => {
    const ts = formatNow();
    setApprovalStatus("rejected");
    setApprovalTimestamp(ts);
    showToast(
      false,
      "Dispatch plan rejected",
      rejectionReason
        ? `Reason: ${rejectionReason}`
        : `Plan held for revision at ${ts}.`
    );
  };

  const townRollups = buildTownRollups(
    scenario,
    riskData?.estimates ?? [],
    selectedProduct
  );

  const canReset = !controlsEqual(controls, defaultControls);
  const hasPendingChanges = !controlsEqual(controls, evaluatedControls);

  const handleTabKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    index: number
  ) => {
    let nextIndex = index;
    if (e.key === "ArrowRight") {
      nextIndex = (index + 1) % TABS.length;
    } else if (e.key === "ArrowLeft") {
      nextIndex = (index - 1 + TABS.length) % TABS.length;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = TABS.length - 1;
    } else {
      return;
    }
    e.preventDefault();
    setActiveTab(TABS[nextIndex].id);
    tabRefs.current[nextIndex]?.focus();
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FFF7F8] text-[#4C0519]">
      {/* Accessible Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-4 right-4 z-50 max-w-sm rounded-lg border bg-[#FFFFFF] p-3.5 shadow-md border-l-4 ${
            toast.ok ? "border-l-[#9F1239]" : "border-l-[#E11D48]"
          } border-[#F3D1D7]`}
        >
          <div className="flex items-start gap-2.5">
            {toast.ok ? (
              <CheckCircle2 className="w-4 h-4 text-[#9F1239] shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 text-[#E11D48] shrink-0 mt-0.5" />
            )}
            <div className="flex-1 min-w-0">
              <div className="text-[12.5px] font-semibold text-[#4C0519]">
                {toast.title}
              </div>
              {toast.detail && (
                <div className="text-[11.5px] text-[#7F5560] mt-0.5 break-words">
                  {toast.detail}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dismiss notification"
              className="text-[#7F5560] hover:text-[#4C0519] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Slim Top Header */}
      <header className="bg-[#FFFFFF] border-b border-[#F3D1D7]">
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="shrink-0"
            >
              <rect
                x="3"
                y="3"
                width="18"
                height="18"
                rx="4"
                stroke="#9F1239"
                strokeWidth="1.75"
              />
              <path
                d="M12 6.5V17.5M6.5 12H17.5M8.2 8.2L15.8 15.8M15.8 8.2L8.2 15.8"
                stroke="#9F1239"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
            <div className="flex items-baseline gap-2.5">
              <span className="text-[16px] font-bold tracking-tight text-[#4C0519]">
                WinterChain
              </span>
              <span className="hidden sm:inline text-[12px] text-[#7F5560]">
                Cold-Snap Supply &amp; Risk Console
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-medium ${
                backendOnline === false
                  ? "bg-[#FFF1F2] text-[#E11D48] border-[#F3D1D7]"
                  : "bg-[#FDECEF] text-[#9F1239] border-[#F3D1D7]"
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  backendOnline === false ? "bg-[#E11D48]" : "bg-[#9F1239]"
                }`}
              />
              {backendOnline === null
                ? "Checking API..."
                : backendOnline
                ? `API Online${health?.model_loaded ? "" : " (No Model)"}`
                : "API Offline"}
            </span>

            <span className="inline-flex items-center rounded-full border border-[#F3D1D7] bg-[#FFF7F8] px-2.5 py-1 text-[11.5px] font-medium text-[#4C0519] tabular-nums">
              Latency:{" "}
              {backendOnline === false || responseTimeMs === null
                ? "—"
                : `${responseTimeMs} ms`}
            </span>

            <span className="hidden sm:inline-flex items-center rounded-full border border-[#F3D1D7] bg-[#FFF7F8] px-2.5 py-1 text-[11.5px] font-medium text-[#7F5560]">
              Synthetic Demo Data
            </span>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <div className="max-w-[1400px] w-full mx-auto px-4 sm:px-6 py-6 flex-1 space-y-5">
        {(backendOnline === false || backendError) && (
          <div
            role="alert"
            className="bg-[#FFF1F2] border border-[#F3D1D7] border-l-4 border-l-[#E11D48] rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2.5 text-[13px] text-[#4C0519]">
              <AlertCircle className="w-4 h-4 text-[#E11D48] shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold text-[#9F1239]">
                  Backend connection unavailable.{" "}
                </span>
                <span>
                  Start FastAPI in{" "}
                  <code className="font-mono text-[12px] bg-[#FFFFFF] border border-[#F3D1D7] px-1.5 py-0.5 rounded text-[#9F1239]">
                    backend/
                  </code>
                  :{" "}
                  <code className="font-mono text-[12px] bg-[#FFFFFF] border border-[#F3D1D7] px-1.5 py-0.5 rounded text-[#9F1239]">
                    uvicorn main:app --host 127.0.0.1 --port 8000 --reload
                  </code>
                </span>
                {backendError && (
                  <span className="block text-[11.5px] text-[#7F5560] mt-0.5">
                    {backendError}
                  </span>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => void bootstrap()}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#FFFFFF] hover:bg-[#FDECEF] border border-[#F3D1D7] px-3 py-1.5 text-[12px] font-medium text-[#9F1239] transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry Connection
            </button>
          </div>
        )}

        {/* 2-Column Workspace */}
        <div className="flex flex-col lg:flex-row gap-6 items-start">
          <ControlRail
            scenario={scenario}
            controls={controls}
            activePresetId={activePresetId}
            isModifiedPreset={canReset}
            isSwitchingPreset={isSwitchingPreset}
            onSelectPreset={(presetId) => void handleSelectPreset(presetId)}
            onChange={handleControlsChange}
            onRun={() => void handleRun()}
            onReset={() => void handleReset()}
            onTriggerAlert={() => void handleTriggerAlert()}
            isRunning={isRunning}
            isAlertSending={isAlertSending}
            alertFeedback={alertFeedback}
            canReset={canReset}
            hasPendingChanges={hasPendingChanges}
            responseTimeMs={responseTimeMs}
            lastUpdatedAt={lastUpdatedAt}
          />

          <main className="flex-1 min-w-0 w-full space-y-5">
            <KpiStrip
              scenario={scenario}
              controls={controls}
              riskData={riskData}
              planData={planData}
              townRollups={townRollups}
              loading={initialLoading || isRunning}
            />

            <section className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg">
              <div
                role="tablist"
                aria-label="WinterChain operational views"
                className="flex items-center gap-6 overflow-x-auto border-b border-[#F3D1D7] px-5"
              >
                {TABS.map((tab, idx) => {
                  const isSelected = activeTab === tab.id;
                  const tabDomId = `${baseId}-tab-${tab.id}`;
                  return (
                    <button
                      key={tab.id}
                      ref={(el) => {
                        tabRefs.current[idx] = el;
                      }}
                      id={tabDomId}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      tabIndex={isSelected ? 0 : -1}
                      onClick={() => setActiveTab(tab.id)}
                      onKeyDown={(e) => handleTabKeyDown(e, idx)}
                      className={`winter-tab shrink-0 py-3.5 text-[13px] font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#9F1239] ${
                        isSelected
                          ? "text-[#9F1239] font-semibold"
                          : "text-[#7F5560] hover:text-[#4C0519]"
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div className="p-5">
                <div
                  role="tabpanel"
                  aria-labelledby={`${baseId}-tab-wintersignal`}
                  hidden={activeTab !== "wintersignal"}
                >
                  <WinterSignalTab
                    scenario={scenario}
                    townRollups={townRollups}
                    planData={planData}
                    routeDisruptionActive={controls.route_disruption_active}
                    vehicleCapacityFactor={controls.vehicle_capacity_factor}
                    products={
                      scenario?.products ?? [
                        "thermal_blankets",
                        "heating_oil",
                        "winter_rations",
                        "medicine_kits",
                      ]
                    }
                    selectedProduct={selectedProduct}
                    onSelectProduct={setSelectedProduct}
                    uncertaintyStd={riskData?.uncertainty_std ?? 5.8}
                    coldSeverity={controls.cold_severity}
                    fogDensity={controls.fog_density}
                    temperatureC={controls.temperature_c}
                    loading={initialLoading || isRunning}
                  />
                </div>

                <div
                  role="tabpanel"
                  aria-labelledby={`${baseId}-tab-winterflow`}
                  hidden={activeTab !== "winterflow"}
                >
                  <WinterFlowTab
                    planData={planData}
                    scenario={scenario}
                    townRollups={townRollups}
                    baselineRun={baselineRun}
                    routeDisruptionActive={controls.route_disruption_active}
                    vehicleCapacityFactor={controls.vehicle_capacity_factor}
                    loading={initialLoading || isRunning}
                  />
                </div>

                <div
                  role="tabpanel"
                  aria-labelledby={`${baseId}-tab-approval`}
                  hidden={activeTab !== "approval"}
                >
                  <ApprovalAuditTab
                    scenario={scenario}
                    controls={controls}
                    riskData={riskData}
                    planData={planData}
                    townRollups={townRollups}
                    approvalStatus={approvalStatus}
                    approvalTimestamp={approvalTimestamp}
                    rejectionReason={rejectionReason}
                    onRejectionReasonChange={setRejectionReason}
                    onApprovePlan={handleApprovePlan}
                    onRejectPlan={handleRejectPlan}
                    onResetApproval={clearApproval}
                    responseTimeMs={responseTimeMs}
                    awsStatus={awsStatus}
                    lastAlertResponse={lastAlertResponse}
                    isAlertSending={isAlertSending}
                    onTriggerAlert={() => void handleTriggerAlert()}
                    lastSnapshotResponse={lastSnapshotResponse}
                    isSnapshotUploading={isSnapshotUploading}
                    onSaveSnapshot={(payload) => void handleSaveSnapshot(payload)}
                  />
                </div>
              </div>
            </section>
          </main>
        </div>
      </div>
    </div>
  );
}
