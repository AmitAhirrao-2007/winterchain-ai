"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import {
  buildTownRollups,
  estimateRisk,
  getHealth,
  getScenario,
  optimizePlan,
  triggerDemoAlert,
} from "@/lib/api";
import type {
  HealthResponse,
  OptimizePlanResponse,
  RiskEstimateResponse,
  ScenarioData,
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
};

const TABS: Array<{ id: TabId; label: string }> = [
  { id: "wintersignal", label: "WinterSignal (Risk & Demand)" },
  { id: "winterflow", label: "WinterFlow (Allocation Plan)" },
  { id: "approval", label: "Approval & Audit" },
];

export function WinterChainDashboard() {
  const baseId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const [activeTab, setActiveTab] = useState<TabId>("wintersignal");
  const [health, setHealth] = useState<HealthResponse | null>(null);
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
  const [selectedProduct, setSelectedProduct] = useState<string>("all");

  const [initialLoading, setInitialLoading] = useState<boolean>(true);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [isAlertSending, setIsAlertSending] = useState<boolean>(false);
  const [alertFeedback, setAlertFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [approvedAt, setApprovedAt] = useState<string | null>(null);
  const [responseTimeMs, setResponseTimeMs] = useState<number | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [evaluatedControls, setEvaluatedControls] =
    useState<WhatIfControls>(DEFAULT_CONTROLS);

  const runEvaluation = useCallback(
    async (activeScenario: ScenarioData, activeControls: WhatIfControls) => {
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
        setEvaluatedControls(activeControls);
        setResponseTimeMs(elapsedMs);
        setLastUpdatedAt(
          new Date().toLocaleTimeString(undefined, {
            hour: "numeric",
            minute: "2-digit",
          })
        );
        setBackendOnline(true);

        const healthRes = await getHealth().catch(() => null);
        if (healthRes) {
          setHealth(healthRes);
          setBackendOnline(healthRes.status === "ok");
        }
      } catch (err) {
        setBackendOnline(false);
        setBackendError(
          err instanceof Error
            ? err.message
            : "Unable to reach WinterChain FastAPI backend."
        );
      } finally {
        setIsRunning(false);
      }
    },
    []
  );

  const loadInitialData = useCallback(async () => {
    const [healthRes, scenarioRes] = await Promise.all([
      getHealth(),
      getScenario("default_cold_snap"),
    ]);
    const initialControls: WhatIfControls = {
      cold_severity: scenarioRes.weather.cold_severity,
      fog_density: scenarioRes.weather.fog_density,
      vehicle_capacity_factor: scenarioRes.weather.vehicle_capacity_factor,
      route_disruption_active: scenarioRes.weather.route_disruption_active,
      temperature_c: scenarioRes.weather.temperature_c,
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
      setBackendOnline(data.healthRes.status === "ok");
      setScenario(data.scenarioRes);
      setControls(data.initialControls);
      setDefaultControls(data.initialControls);
      setRiskData(data.riskRes);
      setPlanData(data.planRes);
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
        setBackendOnline(data.healthRes.status === "ok");
        setScenario(data.scenarioRes);
        setControls(data.initialControls);
        setDefaultControls(data.initialControls);
        setRiskData(data.riskRes);
        setPlanData(data.planRes);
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

  const handleControlsChange = (next: WhatIfControls) => {
    setControls(next);
    setApprovedAt(null);
  };

  const handleRun = async () => {
    if (!scenario) {
      await bootstrap();
      return;
    }
    setApprovedAt(null);
    await runEvaluation(scenario, controls);
  };

  const handleReset = async () => {
    setControls(defaultControls);
    setApprovedAt(null);
    if (scenario) {
      await runEvaluation(scenario, defaultControls);
    }
  };

  const handleSelectPreset = async (presetId: ScenarioPresetId) => {
    setIsSwitchingPreset(true);
    setBackendError(null);
    setApprovedAt(null);
    setAlertFeedback(null);
    try {
      const nextScenario = await getScenario(presetId);
      const nextControls: WhatIfControls = {
        cold_severity: nextScenario.weather.cold_severity,
        fog_density: nextScenario.weather.fog_density,
        vehicle_capacity_factor: nextScenario.weather.vehicle_capacity_factor,
        route_disruption_active: nextScenario.weather.route_disruption_active,
        temperature_c: nextScenario.weather.temperature_c,
      };
      setActivePresetId(presetId);
      setScenario(nextScenario);
      setControls(nextControls);
      setDefaultControls(nextControls);
      await runEvaluation(nextScenario, nextControls);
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
      const topTown = townRollups.find((t) => t.risk_level === "High") ?? townRollups[0];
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
      setAlertFeedback({
        ok: true,
        text: `${res.message} (${res.status})`,
      });
    } catch (err) {
      setAlertFeedback({
        ok: false,
        text:
          err instanceof Error
            ? `Alert failed: ${err.message}`
            : "Alert trigger failed.",
      });
    } finally {
      setIsAlertSending(false);
    }
  };

  const handleToggleApprove = () => {
    if (approvedAt) {
      setApprovedAt(null);
      return;
    }
    const now = new Date();
    setApprovedAt(
      now.toLocaleString(undefined, {
        year: "numeric",
        month: "short",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    );
  };

  const townRollups = buildTownRollups(
    scenario,
    riskData?.estimates ?? [],
    selectedProduct
  );

  const canReset =
    controls.cold_severity !== defaultControls.cold_severity ||
    controls.fog_density !== defaultControls.fog_density ||
    controls.vehicle_capacity_factor !==
      defaultControls.vehicle_capacity_factor ||
    controls.route_disruption_active !==
      defaultControls.route_disruption_active;

  const hasPendingChanges =
    controls.cold_severity !== evaluatedControls.cold_severity ||
    controls.fog_density !== evaluatedControls.fog_density ||
    controls.vehicle_capacity_factor !==
      evaluatedControls.vehicle_capacity_factor ||
    controls.route_disruption_active !==
      evaluatedControls.route_disruption_active;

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
      {/* Slim Top Header */}
      <header className="bg-[#FFFFFF] border-b border-[#F3D1D7]">
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {/* Crisp geometric brand mark */}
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
            {/* Live Backend Status Pill */}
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

            {/* Live Latency Pill */}
            <span className="inline-flex items-center rounded-full border border-[#F3D1D7] bg-[#FFF7F8] px-2.5 py-1 text-[11.5px] font-medium text-[#4C0519] tabular-nums">
              Latency:{" "}
              {backendOnline === false || responseTimeMs === null
                ? "—"
                : `${responseTimeMs} ms`}
            </span>

            {/* Quiet Synthetic Demo Pill */}
            <span className="hidden xs:inline-flex sm:inline-flex items-center rounded-full border border-[#F3D1D7] bg-[#FFF7F8] px-2.5 py-1 text-[11.5px] font-medium text-[#7F5560]">
              Synthetic Demo Data
            </span>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <div className="max-w-[1400px] w-full mx-auto px-4 sm:px-6 py-6 flex-1 space-y-5">
        {/* Offline / Error Inline Banner */}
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
                  Start the FastAPI backend:{" "}
                  <code className="font-mono text-[12px] bg-[#FFFFFF] border border-[#F3D1D7] px-1.5 py-0.5 rounded text-[#9F1239]">
                    uvicorn backend.main:app --reload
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
          {/* Left Sticky Control Rail */}
          <ControlRail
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

          {/* Main Operational Column */}
          <main className="flex-1 min-w-0 w-full space-y-5">
            {/* Top 4 KPI Summary Cards */}
            <KpiStrip
              riskData={riskData}
              planData={planData}
              townRollups={townRollups}
              loading={initialLoading || isRunning}
            />

            {/* Underline Tabs & Panels */}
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

              {/* Tab Panels */}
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
                    approvedAt={approvedAt}
                    responseTimeMs={responseTimeMs}
                    onToggleApprove={handleToggleApprove}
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
