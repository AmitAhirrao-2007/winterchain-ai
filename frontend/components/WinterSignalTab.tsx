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
    <div className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-md px-3 py-2 text-[12px] text-[#4C0519]">
      <div className="font-semibold mb-1">{label}</div>
      <div className="space-y-1 tabular-nums">
        {payload.map((entry, idx) => (
          <div key={idx} className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5 text-[#7F5560]">
              <span
                className="inline-block w-2 h-2 rounded-xs"
                style={{ backgroundColor: entry.color }}
              />
              {entry.name}
            </span>
            <span className="font-semibold text-[#4C0519]">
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
        <div className="h-56 rounded-lg border border-[#F3D1D7] rose-skeleton" />
        <div className="h-64 rounded-lg border border-[#F3D1D7] rose-skeleton" />
      </div>
    );
  }

  const chartData = townRollups.map((t) => ({
    location: t.location_id,
    "Forecast Demand": t.forecast_demand,
    "Available Stock": t.available_stock,
  }));

  return (
    <div className="space-y-5">
      {/* Scope Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-[14px] font-semibold tracking-tight text-[#4C0519]">
            WinterSignal Demand &amp; Stockout Risk
          </h3>
          <p className="text-[12px] text-[#7F5560]">
            XGBoost demand surge forecast (residual uncertainty ±
            <span className="tabular-nums">{uncertaintyStd.toFixed(1)}</span>{" "}
            units) · Cold{" "}
            <span className="tabular-nums">{coldSeverity.toFixed(2)}</span> (
            <span className="tabular-nums">{temperatureC.toFixed(1)}°C</span>) ·
            Fog <span className="tabular-nums">{fogDensity.toFixed(2)}</span> ·{" "}
            {routeDisruptionActive ? "Route Disruption Active" : "Corridors Clear"}
          </p>
        </div>

        <div
          role="group"
          aria-label="Filter risk estimates by product"
          className="inline-flex flex-wrap items-center gap-1 rounded-md border border-[#F3D1D7] bg-[#FFF7F8] p-1"
        >
          <button
            type="button"
            onClick={() => onSelectProduct("all")}
            className={`px-2.5 py-1 rounded text-[11.5px] font-medium transition-colors cursor-pointer ${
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
              className={`px-2.5 py-1 rounded text-[11.5px] font-medium transition-colors cursor-pointer ${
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
      <div className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg overflow-hidden">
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
              <tr className="bg-[#FFF7F8] border-b border-[#F3D1D7] text-[11px] font-semibold uppercase tracking-wider text-[#7F5560]">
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
                  className="hover:bg-[#FFF7F8]/70 transition-colors"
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
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold border ${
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
      <div className="grid grid-cols-1 xl:grid-cols-5 gap-4">
        {/* Grouped Bar Chart */}
        <div className="xl:col-span-3 bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h4 className="text-[13.5px] font-semibold text-[#4C0519]">
                Forecast Demand vs. Available Stock
              </h4>
              <p className="text-[11.5px] text-[#7F5560]">
                Units per downstream town
              </p>
            </div>
            <div className="flex items-center gap-4 text-[11.5px] text-[#7F5560]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#9F1239]" />
                Forecast Demand
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#FDA4AF]" />
                Available Stock
              </span>
            </div>
          </div>

          <div className="h-[250px] w-full">
            <ResponsiveContainer width="100%" height="100%">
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
                  radius={[4, 4, 0, 0]}
                  maxBarSize={42}
                />
                <Bar
                  dataKey="Available Stock"
                  fill="#FDA4AF"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={42}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Minimalist Demand & Gap Breakdown */}
        <div className="xl:col-span-2 bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg p-5 flex flex-col justify-between">
          <div>
            <h4 className="text-[13.5px] font-semibold text-[#4C0519]">
              Demand &amp; Shortage Pressure
            </h4>
            <p className="text-[11.5px] text-[#7F5560] mb-4">
              Local stock coverage vs. unbuffered gap
            </p>

            <div className="space-y-4">
              {townRollups.map((row) => {
                const denom = Math.max(row.forecast_demand, row.available_stock, 1);
                const coveredUnits = Math.min(row.available_stock, row.forecast_demand);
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
                      <span className="tabular-nums text-[11.5px] text-[#7F5560]">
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
                      className="h-2.5 w-full rounded-full bg-[#FFF7F8] border border-[#F3D1D7] overflow-hidden flex"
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
              <span className="w-2 h-2 rounded-full bg-[#FDA4AF]" />
              Covered by stock
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#E11D48]" />
              Shortage gap
            </span>
          </div>
        </div>
      </div>

      {/* TreeSHAP Explainability Breakdown */}
      {(() => {
        const defaultTown =
          townRollups.find((t) => t.risk_level === "High")?.location_id ??
          townRollups[0]?.location_id ??
          "";
        const activeTownId =
          townRollups.some((t) => t.location_id === selectedShapTown)
            ? selectedShapTown
            : defaultTown;
        const activeTown = townRollups.find((t) => t.location_id === activeTownId);
        const contribs = (activeTown?.feature_contributions ?? []).slice(0, 7);
        const maxAbs = Math.max(
          1,
          ...contribs.map((c) => Math.abs(c.shap_value))
        );

        if (!activeTown || contribs.length === 0) return null;

        return (
          <div className="bg-[#FFFFFF] border border-[#F3D1D7] rounded-lg p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h4 className="text-[13.5px] font-semibold text-[#4C0519]">
                  Model Feature Attributions (XGBoost TreeSHAP)
                </h4>
                <p className="text-[11.5px] text-[#7F5560]">
                  Statistical associations with forecast demand for{" "}
                  <strong className="text-[#4C0519]">{activeTown.location_id}</strong>{" "}
                  — indicates model sensitivity, not causal proof.
                </p>
              </div>

              <div
                role="group"
                aria-label="Select town for TreeSHAP breakdown"
                className="inline-flex items-center gap-1 rounded-md border border-[#F3D1D7] bg-[#FFF7F8] p-1"
              >
                {townRollups.map((t) => (
                  <button
                    key={t.location_id}
                    type="button"
                    onClick={() => setSelectedShapTown(t.location_id)}
                    className={`px-2.5 py-1 rounded text-[11.5px] font-medium transition-colors cursor-pointer ${
                      activeTownId === t.location_id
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
              {contribs.map((c) => {
                const widthPct = Math.min(
                  100,
                  (Math.abs(c.shap_value) / maxAbs) * 100
                );
                const isPositive = c.shap_value >= 0;
                return (
                  <div key={c.feature} className="space-y-1">
                    <div className="flex items-baseline justify-between text-[12px] tabular-nums">
                      <span className="font-medium text-[#4C0519]">
                        {c.label}{" "}
                        <span className="text-[11px] font-normal text-[#7F5560]">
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
                    <div className="h-2 w-full rounded-full bg-[#FFF7F8] border border-[#F3D1D7] overflow-hidden">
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
        );
      })()}
    </div>
  );
}
