"use client";

import { useId, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatProductName } from "@/lib/api";
import type {
  OptimizePlanResponse,
  RiskLevel,
  ScenarioData,
  TownRollup,
} from "@/lib/types";
import { RiskRouteMap } from "./RiskRouteMap";

interface WinterSignalTabProps {
  scenario: ScenarioData | null;
  townRollups: TownRollup[];
  planData: OptimizePlanResponse | null;
  routeDisruptionActive: boolean;
  vehicleCapacityFactor: number;
  products: string[];
  selectedProduct: string;
  onSelectProduct: (productId: string) => void;
  uncertaintyStd: number;
  coldSeverity: number;
  fogDensity: number;
  temperatureC: number;
  loading: boolean;
}

const RISK_BADGE_STYLES: Record<RiskLevel, string> = {
  Low: "bg-[#FDECEF] text-[#9F1239] border-[#F3D1D7]",
  Medium: "bg-[#FECDD3] text-[#881337] border-[#FDA4AF]",
  High: "bg-[#E11D48] text-[#FFFFFF] border-[#E11D48]",
};

interface ChartTooltipProps {
  active?: boolean;
  label?: string;
  payload?: Array<{
    name?: string;
    value?: number;
    color?: string;
  }>;
}

function CustomChartTooltip({ active, payload, label }: ChartTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="bg-[#FFFFFF] border border-[#EDC5CE] rounded-sm px-3 py-2 text-[12px] text-[#4C0519] shadow-sm">
      <div className="font-semibold mb-1">{label}</div>
      <div className="space-y-1 tabular-nums">
        {payload.map((entry, idx) => (
          <div key={idx} className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5 text-[#7F5560]">
              <span
                className="inline-block w-2 h-2 rounded-[1px]"
                style={{ backgroundColor: entry.color }}
              />
              {entry.name}
            </span>
            <span className="font-mono font-semibold text-[#4C0519]">
              {Number(entry.value ?? 0).toLocaleString(undefined, {
                maximumFractionDigits: 1,
              })}{" "}
              u
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function WinterSignalTab({
  scenario,
  townRollups,
  planData,
  routeDisruptionActive,
  vehicleCapacityFactor,
  products,
  selectedProduct,
  onSelectProduct,
  uncertaintyStd,
  coldSeverity,
  fogDensity,
  temperatureC,
  loading,
}: WinterSignalTabProps) {
  const tableCaptionId = useId();
  const [selectedShapTown, setSelectedShapTown] = useState<string>("");

  if (loading && townRollups.length === 0) {
    return (
      <div className="space-y-4">
        <div className="h-56 rounded-sm border border-[#EDC5CE] rose-skeleton" />
        <div className="h-64 rounded-sm border border-[#EDC5CE] rose-skeleton" />
      </div>
    );
  }

  const chartData = townRollups.map((t) => ({
    location: t.location_id,
    "Forecast Demand": t.forecast_demand,
    "Available Stock": t.available_stock,
  }));

  const defaultShapTown =
    townRollups.find((t) => t.risk_level === "High")?.location_id ??
    townRollups[0]?.location_id ??
    "";
  const activeShapTownId = townRollups.some(
    (t) => t.location_id === selectedShapTown
  )
    ? selectedShapTown
    : defaultShapTown;
  const activeShapTown = townRollups.find(
    (t) => t.location_id === activeShapTownId
  );
  const shapContribs = (activeShapTown?.feature_contributions ?? []).slice(
    0,
    7
  );
  const maxAbsShap = Math.max(
    1,
    ...shapContribs.map((c) => Math.abs(c.shap_value))
  );

  return (
    <div className="space-y-6">
      {/* Scope Filter Bar */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[10.5px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
            ML Demand &amp; Risk Intelligence
          </div>
          <h3 className="font-editorial text-[22px] leading-tight font-medium tracking-tight text-[#4C0519] mt-1">
            WinterSignal Demand &amp; Stockout Risk
          </h3>
          <p className="text-[12px] text-[#7F5560] mt-0.5 tabular-nums">
            XGBoost demand surge forecast (residual uncertainty ±
            {uncertaintyStd.toFixed(1)} u) · Cold {coldSeverity.toFixed(2)} (
            {temperatureC.toFixed(1)}°C) · Fog {fogDensity.toFixed(2)} ·{" "}
            {routeDisruptionActive ? "Route Disruption Active" : "Corridors Clear"}
          </p>
        </div>

        <div
          role="group"
          aria-label="Filter risk estimates by product"
          className="inline-flex flex-wrap items-center gap-0.5 rounded-sm border border-[#EDC5CE] bg-[#FFF7F8] p-0.5"
        >
          <button
            type="button"
            onClick={() => onSelectProduct("all")}
            className={`px-2.5 py-1 rounded-[2px] text-[11.5px] font-medium transition-colors cursor-pointer ${
              selectedProduct === "all"
                ? "bg-[#9F1239] text-[#FFFFFF]"
                : "text-[#7F5560] hover:text-[#4C0519] hover:bg-[#FDECEF]"
            }`}
          >
            All Products
          </button>
          {products.map((prod) => (
            <button
              key={prod}
              type="button"
              onClick={() => onSelectProduct(prod)}
              className={`px-2.5 py-1 rounded-[2px] text-[11.5px] font-medium transition-colors cursor-pointer ${
                selectedProduct === prod
                  ? "bg-[#9F1239] text-[#FFFFFF]"
                  : "text-[#7F5560] hover:text-[#4C0519] hover:bg-[#FDECEF]"
              }`}
            >
              {formatProductName(prod)}
            </button>
          ))}
        </div>
      </div>

      {/* Town Risk Table */}
      <div className="winter-card rounded-sm overflow-hidden">
        <div
          tabIndex={0}
          role="region"
          aria-labelledby={tableCaptionId}
          className="winter-table-region"
        >
          <table className="w-full text-left border-collapse min-w-[680px]">
            <caption id={tableCaptionId} className="sr-only">
              Town-level demand forecast and stockout risk assessment
            </caption>
            <thead>
              <tr className="bg-[#FFF7F8] border-b border-[#EDC5CE] text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#7F5560]">
                <th scope="col" className="py-3 px-4">
                  Location
                </th>
                <th scope="col" className="py-3 px-4 text-right">
                  Forecast Demand
                </th>
                <th scope="col" className="py-3 px-4 text-right">
                  Available Stock
                </th>
                <th scope="col" className="py-3 px-4 text-right">
                  Shortage Gap
                </th>
                <th scope="col" className="py-3 px-4 text-right">
                  Risk Score
                </th>
                <th scope="col" className="py-3 px-4">
                  Risk Level
                </th>
                <th scope="col" className="py-3 px-4">
                  Main Factors
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F3D1D7] text-[13px]">
              {townRollups.map((row) => (
                <tr
                  key={row.location_id}
                  className="hover:bg-[#FFF7F8]/80 transition-colors"
                >
                  <th
                    scope="row"
                    className="py-3.5 px-4 font-semibold text-[#4C0519] whitespace-nowrap"
                  >
                    <div>{row.location_id}</div>
                    <div className="text-[11px] font-normal text-[#7F5560]">
                      {row.priority} priority
                    </div>
                  </th>
                  <td className="py-3.5 px-4 text-right font-semibold text-[#4C0519] tabular-nums whitespace-nowrap">
                    {row.forecast_demand.toLocaleString(undefined, {
                      maximumFractionDigits: 1,
                    })}
                  </td>
                  <td className="py-3.5 px-4 text-right text-[#7F5560] tabular-nums whitespace-nowrap">
                    {row.available_stock.toLocaleString(undefined, {
                      maximumFractionDigits: 1,
                    })}
                  </td>
                  <td
                    className={`py-3.5 px-4 text-right font-semibold tabular-nums whitespace-nowrap ${
                      row.shortage_gap > 0 ? "text-[#E11D48]" : "text-[#7F5560]"
                    }`}
                  >
                    {row.shortage_gap > 0
                      ? `-${row.shortage_gap.toLocaleString(undefined, {
                          maximumFractionDigits: 1,
                        })}`
                      : "0"}
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono text-[12px] text-[#4C0519] tabular-nums whitespace-nowrap">
                    {row.risk_score.toFixed(2)}
                  </td>
                  <td className="py-3.5 px-4 whitespace-nowrap">
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-sm text-[11px] font-semibold border ${
                        RISK_BADGE_STYLES[row.risk_level]
                      }`}
                    >
                      {row.risk_level}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-[12px] text-[#7F5560] max-w-[300px]">
                    <ul className="space-y-0.5">
                      {row.main_factors.map((factor, idx) => (
                        <li key={idx} className="leading-snug">
                          • {factor}
                        </li>
                      ))}
                    </ul>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Interactive SVG Risk & Route Map */}
      <RiskRouteMap
        scenario={scenario}
        townRollups={townRollups}
        planData={planData}
        routeDisruptionActive={routeDisruptionActive}
        vehicleCapacityFactor={vehicleCapacityFactor}
        selectedProduct={selectedProduct}
      />

      {/* Charts Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-5 gap-5">
        {/* Grouped Bar Chart */}
        <div className="xl:col-span-3 winter-card winter-card-interactive rounded-sm p-5 hover:-translate-y-0.5">
          <div className="flex flex-wrap items-end justify-between gap-2 mb-4 pb-3 border-b border-[#F3D1D7]">
            <div>
              <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
                Comparative Volume
              </div>
              <h4 className="font-editorial text-[18px] leading-tight font-medium text-[#4C0519] mt-0.5">
                Forecast Demand vs. Available Stock
              </h4>
            </div>
            <div className="flex items-center gap-4 text-[11px] text-[#7F5560]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-[1px] bg-[#9F1239]" />
                Forecast Demand
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-[1px] bg-[#FDA4AF]" />
                Available Stock
              </span>
            </div>
          </div>

          <div className="h-[240px] w-full min-w-0">
            <ResponsiveContainer width="100%" height={240} minWidth={0}>
              <BarChart
                data={chartData}
                margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
                barGap={6}
              >
                <CartesianGrid
                  stroke="#FDECEF"
                  strokeDasharray="3 3"
                  vertical={false}
                />
                <XAxis
                  dataKey="location"
                  tick={{ fill: "#7F5560", fontSize: 12 }}
                  axisLine={{ stroke: "#F3D1D7" }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: "#7F5560", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={48}
                />
                <Tooltip
                  cursor={{ fill: "#FFF7F8" }}
                  content={<CustomChartTooltip />}
                />
                <Bar
                  dataKey="Forecast Demand"
                  fill="#9F1239"
                  radius={[2, 2, 0, 0]}
                  maxBarSize={40}
                />
                <Bar
                  dataKey="Available Stock"
                  fill="#FDA4AF"
                  radius={[2, 2, 0, 0]}
                  maxBarSize={40}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Minimalist Demand & Gap Breakdown */}
        <div className="xl:col-span-2 winter-card winter-card-interactive rounded-sm p-5 flex flex-col justify-between hover:-translate-y-0.5">
          <div>
            <div className="pb-3 mb-4 border-b border-[#F3D1D7]">
              <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
                Coverage Pressure
              </div>
              <h4 className="font-editorial text-[18px] leading-tight font-medium text-[#4C0519] mt-0.5">
                Demand &amp; Shortage Split
              </h4>
            </div>

            <div className="space-y-4">
              {townRollups.map((row) => {
                const denom = Math.max(
                  row.forecast_demand,
                  row.available_stock,
                  1
                );
                const coveredUnits = Math.min(
                  row.available_stock,
                  row.forecast_demand
                );
                const coveredPct = (coveredUnits / denom) * 100;
                const gapPct = (row.shortage_gap / denom) * 100;
                const shortagePctOfDemand =
                  row.forecast_demand > 0
                    ? (row.shortage_gap / row.forecast_demand) * 100
                    : 0;

                return (
                  <div key={row.location_id} className="space-y-1.5">
                    <div className="flex items-baseline justify-between text-[12px]">
                      <span className="font-semibold text-[#4C0519]">
                        {row.location_id}
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-[#7F5560]">
                        {row.shortage_gap > 0 ? (
                          <span className="text-[#E11D48] font-semibold">
                            {shortagePctOfDemand.toFixed(0)}% deficit (
                            {row.shortage_gap.toFixed(0)} u)
                          </span>
                        ) : (
                          <span className="text-[#9F1239] font-medium">
                            100% covered
                          </span>
                        )}
                      </span>
                    </div>

                    <div
                      className="h-2 w-full rounded-[1px] bg-[#FFF7F8] border border-[#F3D1D7] overflow-hidden flex"
                      aria-label={`${row.location_id}: ${coveredUnits.toFixed(
                        0
                      )} covered, ${row.shortage_gap.toFixed(0)} short`}
                    >
                      <div
                        className="h-full bg-[#FDA4AF]"
                        style={{ width: `${Math.min(100, coveredPct)}%` }}
                      />
                      {row.shortage_gap > 0 && (
                        <div
                          className={`h-full ${
                            row.risk_level === "High"
                              ? "bg-[#E11D48]"
                              : "bg-[#FB7185]"
                          }`}
                          style={{
                            width: `${Math.min(100 - coveredPct, gapPct)}%`,
                          }}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-5 pt-3 border-t border-[#F3D1D7] flex items-center justify-between text-[11px] text-[#7F5560]">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-[1px] bg-[#FDA4AF]" />
              Covered by stock
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-[1px] bg-[#E11D48]" />
              Shortage gap
            </span>
          </div>
        </div>
      </div>

      {/* TreeSHAP Feature Attribution Card */}
      {activeShapTown && shapContribs.length > 0 && (
        <div className="winter-card rounded-sm p-5">
          <div className="flex flex-wrap items-end justify-between gap-3 mb-4 pb-3 border-b border-[#F3D1D7]">
            <div>
              <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
                Explainability (Non-Causal Association)
              </div>
              <h4 className="font-editorial text-[18px] leading-tight font-medium text-[#4C0519] mt-0.5">
                Model Feature Attributions (XGBoost TreeSHAP)
              </h4>
              <p className="text-[11.5px] text-[#7F5560] mt-0.5">
                Statistical associations with forecast demand for{" "}
                <strong className="text-[#4C0519]">
                  {activeShapTown.location_id}
                </strong>{" "}
                — indicates model sensitivity, not causal proof.
              </p>
            </div>

            <div
              role="group"
              aria-label="Select town for TreeSHAP breakdown"
              className="inline-flex items-center gap-0.5 rounded-sm border border-[#EDC5CE] bg-[#FFF7F8] p-0.5"
            >
              {townRollups.map((t) => (
                <button
                  key={t.location_id}
                  type="button"
                  onClick={() => setSelectedShapTown(t.location_id)}
                  className={`px-2.5 py-1 rounded-[2px] text-[11.5px] font-medium transition-colors cursor-pointer ${
                    activeShapTownId === t.location_id
                      ? "bg-[#9F1239] text-[#FFFFFF]"
                      : "text-[#7F5560] hover:text-[#4C0519] hover:bg-[#FDECEF]"
                  }`}
                >
                  {t.location_id}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2.5">
            {shapContribs.map((c) => {
              const widthPct = Math.min(
                100,
                (Math.abs(c.shap_value) / maxAbsShap) * 100
              );
              const isPositive = c.shap_value >= 0;
              return (
                <div key={c.feature} className="space-y-1">
                  <div className="flex items-baseline justify-between text-[12px] tabular-nums">
                    <span className="font-medium text-[#4C0519]">
                      {c.label}{" "}
                      <span className="font-mono text-[10.5px] font-normal text-[#7F5560]">
                        ({c.feature_value})
                      </span>
                    </span>
                    <span
                      className={`font-mono text-[11.5px] font-semibold ${
                        isPositive ? "text-[#E11D48]" : "text-[#9F1239]"
                      }`}
                    >
                      {isPositive ? "+" : ""}
                      {c.shap_value.toFixed(1)} u
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-[1px] bg-[#FFF7F8] border border-[#F3D1D7] overflow-hidden">
                    <div
                      className={`h-full ${
                        isPositive ? "bg-[#E11D48]" : "bg-[#FDA4AF]"
                      }`}
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
