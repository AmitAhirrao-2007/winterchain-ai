"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, RefreshCw } from "lucide-react";
import {
  buildTownRollups,
  estimateRisk,
  getHealth,
  getScenario,
  isAbortError,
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
  const evalAbortRef = useRef<AbortController | null>(null);
  const evalSeqRef = useRef<number>(0);

  const beginRequest = useCallback(() => {
    evalAbortRef.current?.abort();
    const controller = new AbortController();
    evalAbortRef.current = controller;
    const seq = ++evalSeqRef.current;
    return { controller, seq };
  }, []);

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
      const { controller, seq } = beginRequest();
      setIsRunning(true);
      setBackendError(null);
      try {
        const t0 = performance.now();
        const riskRes = await estimateRisk(
          activeScenario,
          activeControls,
          controller.signal
        );
        const planRes = await optimizePlan(
          activeScenario,
          riskRes.estimates,
          activeControls,
          controller.signal
        );
        const elapsedMs = Math.round(performance.now() - t0);
        if (controller.signal.aborted || seq !== evalSeqRef.current) return;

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

        const healthRes = await getHealth(controller.signal).catch(() => null);
        if (controller.signal.aborted || seq !== evalSeqRef.current) return;
        if (healthRes) {
          setHealth(healthRes);
          setBackendOnline(healthRes.status === "ok");
        }
      } catch (err) {
        if (isAbortError(err) || seq !== evalSeqRef.current) return;
        setBackendOnline(false);
        setBackendError(
          err instanceof Error
            ? err.message
            : "Unable to reach WinterChain FastAPI backend."
        );
      } finally {
        if (seq === evalSeqRef.current) {
          setIsRunning(false);
        }
      }
    },
    [beginRequest]
  );

  const loadInitialData = useCallback(async (signal?: AbortSignal) => {
    const [healthRes, scenarioRes] = await Promise.all([
      getHealth(signal),
      getScenario("default_cold_snap", signal),
    ]);
    const initialControls: WhatIfControls = {
      cold_severity: scenarioRes.weather.cold_severity,
      fog_density: scenarioRes.weather.fog_density,
      vehicle_capacity_factor: scenarioRes.weather.vehicle_capacity_factor,
      route_disruption_active: scenarioRes.weather.route_disruption_active,
      temperature_c: scenarioRes.weather.temperature_c,
    };
    const t0 = performance.now();
    const riskRes = await estimateRisk(scenarioRes, initialControls, signal);
    const planRes = await optimizePlan(
      scenarioRes,
      riskRes.estimates,
      initialControls,
      signal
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
    const { controller, seq } = beginRequest();
    setInitialLoading(true);
    setBackendError(null);
    try {
      const data = await loadInitialData(controller.signal);
      if (controller.signal.aborted || seq !== evalSeqRef.current) return;
      setHealth(data.healthRes);
      setBackendOnline(data.healthRes.status === "ok");
      setScenario(data.scenarioRes);
      setActivePresetId("default_cold_snap");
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
      if (isAbortError(err) || seq !== evalSeqRef.current) return;
      setBackendOnline(false);
      setBackendError(
        err instanceof Error
          ? err.message
          : "Unable to connect to FastAPI backend."
      );
    } finally {
      if (seq === evalSeqRef.current) {
        setInitialLoading(false);
      }
    }
  }, [beginRequest, loadInitialData]);

  useEffect(() => {
    const { controller, seq } = beginRequest();
    loadInitialData(controller.signal)
      .then((data) => {
        if (controller.signal.aborted || seq !== evalSeqRef.current) return;
        setHealth(data.healthRes);
        setBackendOnline(data.healthRes.status === "ok");
        setScenario(data.scenarioRes);
        setActivePresetId("default_cold_snap");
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
        if (isAbortError(err) || seq !== evalSeqRef.current) return;
        setBackendOnline(false);
        setBackendError(
          err instanceof Error
            ? err.message
            : "Unable to connect to FastAPI backend."
        );
      })
      .finally(() => {
        if (seq === evalSeqRef.current) {
          setInitialLoading(false);
        }
      });
    return () => {
      controller.abort();
    };
  }, [beginRequest, loadInitialData]);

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
    const { controller, seq } = beginRequest();
    setActivePresetId(presetId);
    setIsSwitchingPreset(true);
    setIsRunning(true);
    setBackendError(null);
    setApprovedAt(null);
    setAlertFeedback(null);
    try {
      const nextScenario = await getScenario(presetId, controller.signal);
      if (controller.signal.aborted || seq !== evalSeqRef.current) return;

      const nextControls: WhatIfControls = {
        cold_severity: nextScenario.weather.cold_severity,
        fog_density: nextScenario.weather.fog_density,
        vehicle_capacity_factor: nextScenario.weather.vehicle_capacity_factor,
        route_disruption_active: nextScenario.weather.route_disruption_active,
        temperature_c: nextScenario.weather.temperature_c,
      };
      setScenario(nextScenario);
      setControls(nextControls);
      setDefaultControls(nextControls);

      const t0 = performance.now();
      const riskRes = await estimateRisk(
        nextScenario,
        nextControls,
        controller.signal
      );
      const planRes = await optimizePlan(
        nextScenario,
        riskRes.estimates,
        nextControls,
        controller.signal
      );
      const elapsedMs = Math.round(performance.now() - t0);
      if (controller.signal.aborted || seq !== evalSeqRef.current) return;

      setRiskData(riskRes);
      setPlanData(planRes);
      setEvaluatedControls(nextControls);
      setResponseTimeMs(elapsedMs);
      setLastUpdatedAt(
        new Date().toLocaleTimeString(undefined, {
          hour: "numeric",
          minute: "2-digit",
        })
      );
      setBackendOnline(true);
    } catch (err) {
      if (isAbortError(err) || seq !== evalSeqRef.current) return;
      setBackendOnline(false);
      setBackendError(
        err instanceof Error
          ? err.message
          : `Failed to load scenario preset '${presetId}'.`
      );
    } finally {
      if (seq === evalSeqRef.current) {
        setIsSwitchingPreset(false);
        setIsRunning(false);
      }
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
    <div className="min-h-screen flex flex-col winter-dot-canvas text-[#4C0519]">
      {/* Editorial Masthead with 3px Burgundy Top Accent Bar */}
      <header className="bg-[#FFFFFF] border-t-[3px] border-t-[#4C0519] border-b border-b-[#EDC5CE]">
        <div className="max-w-[1440px] mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <motion.div
              whileHover={{ rotate: 60 }}
              transition={{ type: "spring", stiffness: 170, damping: 18 }}
              className="shrink-0 cursor-pointer"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/winterchain-logo.svg"
                alt="WinterChain Logo"
                width={36}
                height={36}
                className="w-9 h-9 block"
              />
            </motion.div>
            <div className="flex items-baseline gap-3 min-w-0">
              <span className="font-editorial text-[22px] leading-none font-medium tracking-[-0.02em] text-[#4C0519]">
                WinterChain
              </span>
              <span className="hidden md:inline-block h-3.5 w-px bg-[#F3D1D7] self-center" />
              <span className="hidden md:inline text-[10px] font-medium uppercase tracking-[0.14em] text-[#7F5560] truncate">
                Cold-Snap Supply &amp; Risk Dispatch
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Live Backend Status Pill */}
            <span
              className={`inline-flex items-center gap-1.5 rounded-sm border px-2.5 py-1 text-[11px] font-medium ${
                backendOnline === false
                  ? "bg-[#FFF1F2] text-[#E11D48] border-[#F3D1D7]"
                  : "bg-[#FDECEF] text-[#9F1239] border-[#F3D1D7]"
              }`}
            >
              {backendOnline === true ? (
                <span className="relative flex h-2 w-2" aria-hidden="true">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                </span>
              ) : (
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    backendOnline === false ? "bg-[#E11D48]" : "bg-[#9F1239]"
                  }`}
                />
              )}
              {backendOnline === null
                ? "Checking API..."
                : backendOnline
                ? `API Online${health?.model_loaded ? "" : " (No Model)"}`
                : "API Offline"}
            </span>

            {/* Live Latency Pill */}
            <span className="inline-flex items-center rounded-sm border border-[#F3D1D7] bg-[#FFF7F8] px-2.5 py-1 font-mono text-[11px] font-medium text-[#4C0519] tabular-nums">
              Latency:{" "}
              {backendOnline === false || responseTimeMs === null
                ? "—"
                : `${responseTimeMs} ms`}
            </span>

            {/* Quiet Synthetic Demo Pill */}
            <span className="hidden sm:inline-flex items-center rounded-sm border border-[#F3D1D7] bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-medium text-[#7F5560]">
              Synthetic Demo Data
            </span>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <div className="max-w-[1440px] w-full mx-auto px-5 sm:px-8 py-6 flex-1 space-y-6">
        {/* Offline / Error Inline Banner */}
        {(backendOnline === false || backendError) && (
          <div
            role="alert"
            className="bg-[#FFF1F2] border border-[#F3D1D7] border-l-2 border-l-[#E11D48] rounded-sm px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2.5 text-[12.5px] text-[#4C0519]">
              <AlertCircle className="w-4 h-4 text-[#E11D48] shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold text-[#9F1239]">
                  Backend connection unavailable.{" "}
                </span>
                <span>
                  Start the FastAPI backend:{" "}
                  <code className="font-mono text-[11.5px] bg-[#FFFFFF] border border-[#F3D1D7] px-1.5 py-0.5 rounded-sm text-[#9F1239]">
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
              className="inline-flex items-center gap-1.5 rounded-sm bg-[#FFFFFF] hover:bg-[#FDECEF] border border-[#F3D1D7] px-3 py-1.5 text-[11.5px] font-medium text-[#9F1239] transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry Connection
            </button>
          </div>
        )}

        {/* 2-Column Architectural Workspace */}
        <div className="flex flex-col lg:flex-row gap-7 items-start">
          {/* Left Sticky Recessed Control Rail */}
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

          {/* Main Operational Canvas */}
          <main className="flex-1 min-w-0 w-full space-y-6">
            {/* Top Broadsheet KPI Strip */}
            <KpiStrip
              riskData={riskData}
              planData={planData}
              townRollups={townRollups}
              loading={initialLoading || isRunning}
            />

            {/* Sharp Underline Tabs & Content */}
            <section>
              <div
                role="tablist"
                aria-label="WinterChain operational views"
                className="flex items-center gap-8 overflow-x-auto border-b border-[#F3D1D7]"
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
                      className={`winter-tab relative shrink-0 pb-3 pt-1 text-[13px] tracking-tight transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9F1239] ${
                        isSelected
                          ? "text-[#9F1239] font-semibold"
                          : "text-[#7F5560] hover:text-[#4C0519] font-medium"
                      }`}
                    >
                      {tab.label}
                      {isSelected && (
                        <motion.span
                          layoutId="activeTab"
                          transition={{
                            type: "spring",
                            stiffness: 420,
                            damping: 34,
                          }}
                          className="absolute inset-x-0 -bottom-px h-[2px] bg-[#9F1239]"
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Animated Tab Panels */}
              <div className="pt-6">
                <AnimatePresence mode="wait">
                  {activeTab === "wintersignal" && (
                    <motion.div
                      key="wintersignal"
                      role="tabpanel"
                      aria-labelledby={`${baseId}-tab-wintersignal`}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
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
                    </motion.div>
                  )}

                  {activeTab === "winterflow" && (
                    <motion.div
                      key="winterflow"
                      role="tabpanel"
                      aria-labelledby={`${baseId}-tab-winterflow`}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                    >
                      <WinterFlowTab
                        planData={planData}
                        scenario={scenario}
                        townRollups={townRollups}
                        routeDisruptionActive={controls.route_disruption_active}
                        vehicleCapacityFactor={controls.vehicle_capacity_factor}
                        loading={initialLoading || isRunning}
                      />
                    </motion.div>
                  )}

                  {activeTab === "approval" && (
                    <motion.div
                      key="approval"
                      role="tabpanel"
                      aria-labelledby={`${baseId}-tab-approval`}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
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
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </section>
          </main>
        </div>
      </div>
    </div>
  );
}
