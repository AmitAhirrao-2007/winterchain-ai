"use client";

import { useId, useState, type CSSProperties } from "react";
import { motion } from "framer-motion";
import type {
  OptimizePlanResponse,
  RiskLevel,
  ScenarioData,
  TownRollup,
} from "@/lib/types";

interface RiskRouteMapProps {
  scenario: ScenarioData | null;
  townRollups: TownRollup[];
  planData: OptimizePlanResponse | null;
  routeDisruptionActive: boolean;
  vehicleCapacityFactor: number;
  selectedProduct?: string;
  compact?: boolean;
}

interface TownCoords {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface WarehouseCoords {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const WAREHOUSE_NODES: WarehouseCoords[] = [
  { id: "WH-North", label: "North Ridge Depot", x: 40, y: 54, w: 152, h: 74 },
  {
    id: "WH-Central",
    label: "Central Valley Hub",
    x: 40,
    y: 212,
    w: 152,
    h: 74,
  },
];

const TOWN_NODES: TownCoords[] = [
  { id: "Town A", x: 528, y: 34, w: 146, h: 44 },
  { id: "Town B", x: 528, y: 142, w: 146, h: 44 },
  { id: "Town C", x: 528, y: 250, w: 146, h: 44 },
];

const RISK_NODE_STYLES: Record<
  RiskLevel,
  { fill: string; stroke: string; text: string; subText: string }
> = {
  Low: {
    fill: "#FDECEF",
    stroke: "#F3D1D7",
    text: "#9F1239",
    subText: "#9F1239",
  },
  Medium: {
    fill: "#FECDD3",
    stroke: "#FB7185",
    text: "#881337",
    subText: "#881337",
  },
  High: {
    fill: "#E11D48",
    stroke: "#9F1239",
    text: "#FFFFFF",
    subText: "#FFE4E8",
  },
};

function cubicBezierPoint(
  t: number,
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  p3: [number, number]
): [number, number] {
  const mt = 1 - t;
  const x =
    mt * mt * mt * p0[0] +
    3 * mt * mt * t * p1[0] +
    3 * mt * t * t * p2[0] +
    t * t * t * p3[0];
  const y =
    mt * mt * mt * p0[1] +
    3 * mt * mt * t * p1[1] +
    3 * mt * t * t * p2[1] +
    t * t * t * p3[1];
  return [x, y];
}

function pillParameterT(whId: string, townId: string): number {
  if (whId === "WH-North" && townId === "Town A") return 0.5;
  if (whId === "WH-North" && townId === "Town B") return 0.62;
  if (whId === "WH-North" && townId === "Town C") return 0.26;
  if (whId === "WH-Central" && townId === "Town A") return 0.24;
  if (whId === "WH-Central" && townId === "Town B") return 0.62;
  if (whId === "WH-Central" && townId === "Town C") return 0.5;
  return 0.5;
}

export function RiskRouteMap({
  scenario,
  townRollups,
  planData,
  routeDisruptionActive,
  vehicleCapacityFactor,
  selectedProduct = "all",
  compact = false,
}: RiskRouteMapProps) {
  const patternId = useId().replace(/:/g, "");
  const [hoveredTown, setHoveredTown] = useState<string | null>(null);
  const [hoveredWarehouse, setHoveredWarehouse] = useState<string | null>(null);
  const [pinnedTown, setPinnedTown] = useState<string | null>(null);
  const [disruptedTooltip, setDisruptedTooltip] = useState<boolean>(false);

  const rollupMap = new Map(townRollups.map((t) => [t.location_id, t]));
  const defaultFocusTown =
    townRollups.find((t) => t.risk_level === "High")?.location_id ??
    townRollups[0]?.location_id ??
    "Town A";
  const activeTownId = hoveredTown ?? pinnedTown;
  const hasSpotlight = hoveredWarehouse !== null || activeTownId !== null;
  const detailTownId = activeTownId ?? defaultFocusTown;
  const detailTown = rollupMap.get(detailTownId);

  // Sum allocated units per (warehouse -> location) lane
  const laneShipments = new Map<string, number>();
  for (const alloc of planData?.allocations ?? []) {
    if (selectedProduct !== "all" && alloc.product_id !== selectedProduct) {
      continue;
    }
    const qty = Number.isFinite(alloc.allocated_units) ? alloc.allocated_units : 0;
    const key = `${alloc.warehouse_id}->${alloc.location_id}`;
    laneShipments.set(key, (laneShipments.get(key) ?? 0) + qty);
  }
  const maxLaneShipment = Math.max(1, ...Array.from(laneShipments.values()));

  // Sum available warehouse stock
  const warehouseStockTotals = new Map<string, number>();
  for (const wh of scenario?.warehouses ?? []) {
    const stockMap = wh.available_stock ?? {};
    const total =
      selectedProduct === "all"
        ? Object.values(stockMap).reduce(
            (s, v) => s + (Number.isFinite(v) ? v : 0),
            0
          )
        : stockMap[selectedProduct] ?? 0;
    warehouseStockTotals.set(wh.warehouse_id, total);
  }

  // Build route definitions connecting 2 warehouses x 3 towns
  const routes = WAREHOUSE_NODES.flatMap((wh) =>
    TOWN_NODES.map((town) => {
      const start: [number, number] = [wh.x + wh.w, wh.y + wh.h / 2];
      const end: [number, number] = [town.x, town.y + town.h / 2];
      const dx = (end[0] - start[0]) * 0.48;
      const cp1: [number, number] = [start[0] + dx, start[1]];
      const cp2: [number, number] = [end[0] - dx, end[1]];
      const d = `M ${start[0]} ${start[1]} C ${cp1[0]} ${cp1[1]}, ${cp2[0]} ${cp2[1]}, ${end[0]} ${end[1]}`;

      const locMeta = (scenario?.locations ?? []).find(
        (l) => l.location_id === town.id
      );
      const scenarioRoute = locMeta?.warehouse_routes?.[wh.id];
      const isDisrupted =
        routeDisruptionActive &&
        (scenarioRoute ? scenarioRoute.disrupted : wh.id === "WH-North" && town.id === "Town A");

      const shippedUnits = laneShipments.get(`${wh.id}->${town.id}`) ?? 0;
      const t = pillParameterT(wh.id, town.id);
      const [midX, midY] = cubicBezierPoint(t, start, cp1, cp2, end);

      return {
        key: `${wh.id}->${town.id}`,
        whId: wh.id,
        townId: town.id,
        d,
        isDisrupted,
        isPrimaryDisrupted: wh.id === "WH-North" && town.id === "Town A" && isDisrupted,
        shippedUnits,
        midX,
        midY,
      };
    })
  );

  const capacityPct = Math.round(vehicleCapacityFactor * 100);

  return (
    <section
      aria-label="WinterChain Risk and Route Network Map"
      className="winter-card winter-card-interactive rounded-sm overflow-hidden"
    >
      {/* Card Header + Inline Legend */}
      <div className="px-5 py-3.5 border-b border-[#F3D1D7] flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#7F5560]">
            {compact ? "Corridor Topology" : "Network Risk & Flow"}
          </div>
          <h4 className="font-editorial text-[18px] leading-tight font-medium text-[#4C0519] mt-0.5">
            {compact
              ? "WinterFlow Corridor & Allocation Map"
              : "Corridor Risk & Supply Route Map"}
          </h4>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#7F5560]">
          {vehicleCapacityFactor < 1.0 && (
            <span className="inline-flex items-center rounded-sm border border-[#F3D1D7] bg-[#FFF1F2] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[#9F1239] tabular-nums">
              Fleet Capacity: {capacityPct}%
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-[1px] bg-[#FFF7F8] border border-[#9F1239]" />
            Warehouse
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-[2px] bg-[#FDECEF] border border-[#F3D1D7]" />
            Low
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-[2px] bg-[#FECDD3] border border-[#FB7185]" />
            Medium
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-[2px] bg-[#E11D48] border border-[#9F1239]" />
            High
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 border-t-2 border-dashed border-[#E11D48]" />
            Disrupted Lane
          </span>
        </div>
      </div>

      {/* Architectural SVG Canvas */}
      <div className="relative bg-[#FFFFFF] px-3 py-2">
        <svg
          viewBox="0 0 720 340"
          role="img"
          aria-label="Supply corridor map connecting WH-North and WH-Central to Town A, Town B, and Town C"
          className={`w-full h-auto block select-none ${
            compact ? "max-h-[265px]" : ""
          }`}
        >
          <defs>
            <pattern
              id={patternId}
              width="16"
              height="16"
              patternUnits="userSpaceOnUse"
            >
              <circle cx="2" cy="2" r="1" fill="#F3D1D7" fillOpacity="0.4" />
            </pattern>
          </defs>

          {/* Subtle dotted architectural background */}
          <rect width="720" height="340" fill={`url(#${patternId})`} />

          {/* Column Headers inside architectural grid */}
          <text
            x="40"
            y="24"
            fill="#7F5560"
            fontSize="10"
            fontWeight="600"
            letterSpacing="0.08em"
          >
            SUPPLY WAREHOUSES
          </text>
          <text
            x="528"
            y="20"
            fill="#7F5560"
            fontSize="10"
            fontWeight="600"
            letterSpacing="0.08em"
          >
            DOWNSTREAM TOWNS
          </text>

          {/* Curved Route Lanes */}
          <g>
            {routes.map((route) => {
              const isHighlighted =
                hoveredWarehouse !== null
                  ? hoveredWarehouse === route.whId
                  : activeTownId === route.townId;
              const isDimmed = hasSpotlight && !isHighlighted;
              const hasShipment = route.shippedUnits > 0;

              let strokeColor = "#F3D1D7";
              if (route.isDisrupted) {
                strokeColor = "#E11D48";
              } else if (isHighlighted) {
                strokeColor = "#9F1239";
              } else if (hasShipment) {
                strokeColor = "#FB7185";
              }

              const baseWidth = hasShipment
                ? 2.2 + (route.shippedUnits / maxLaneShipment) * 2.8
                : isHighlighted
                ? 2.4
                : route.isDisrupted
                ? 2.0
                : 1.5;
              const strokeWidth = isHighlighted ? baseWidth + 0.8 : baseWidth;

              // Scale dash flow speed with shipped volume (heavier = faster)
              const volumeRatio = hasShipment
                ? route.shippedUnits / maxLaneShipment
                : 0;
              const flowDuration = Math.max(0.85, 2.4 - volumeRatio * 1.45);

              return (
                <g
                  key={route.key}
                  style={{
                    opacity: isDimmed ? 0.15 : 1,
                    transition: "opacity 180ms ease",
                  }}
                >
                  {/* Base lane */}
                  <path
                    d={route.d}
                    fill="none"
                    stroke={strokeColor}
                    strokeOpacity={hasShipment && !route.isDisrupted ? 0.35 : 1}
                    strokeWidth={strokeWidth}
                    strokeDasharray={route.isDisrupted ? "6 4" : undefined}
                    strokeLinecap="round"
                  />

                  {/* Live flowing shipment dashes along active lanes */}
                  {hasShipment && !route.isDisrupted && (
                    <path
                      d={route.d}
                      fill="none"
                      stroke={isHighlighted ? "#9F1239" : "#E11D48"}
                      strokeOpacity={isHighlighted ? 0.95 : 0.72}
                      strokeWidth={Math.max(2.0, strokeWidth - 0.6)}
                      strokeDasharray="6 10"
                      strokeLinecap="round"
                      className="wc-flow-lane"
                      style={
                        {
                          "--flow-duration": `${flowDuration.toFixed(2)}s`,
                        } as CSSProperties
                      }
                    />
                  )}

                  {/* Shipped units midpoint pill when allocation data is present */}
                  {hasShipment && (
                    <g
                      transform={`translate(${route.midX}, ${
                        route.isPrimaryDisrupted ? route.midY + 13 : route.midY
                      })`}
                    >
                      <rect
                        x="-26"
                        y="-8.5"
                        width="52"
                        height="17"
                        rx="2"
                        fill="#FFFFFF"
                        stroke={isHighlighted ? "#9F1239" : "#F3D1D7"}
                        strokeWidth="1"
                      />
                      <text
                        x="0"
                        y="3.5"
                        textAnchor="middle"
                        fill={isHighlighted ? "#9F1239" : "#4C0519"}
                        fontSize="9.5"
                        fontWeight="600"
                        style={{
                          fontFamily: "var(--font-mono), monospace",
                          fontVariantNumeric: "tabular-nums",
                        }}
                      >
                        {Math.round(route.shippedUnits)} u
                      </text>
                    </g>
                  )}

                  {/* Primary disrupted lane pill with hover scale + reroute tooltip */}
                  {route.isPrimaryDisrupted && (
                    <motion.g
                      transform={`translate(${route.midX}, ${
                        hasShipment ? route.midY - 11 : route.midY
                      })`}
                      whileHover={{ scale: 1.06 }}
                      onMouseEnter={() => setDisruptedTooltip(true)}
                      onMouseLeave={() => setDisruptedTooltip(false)}
                      className="cursor-help"
                    >
                      <title>
                        Primary corridor blocked · Rerouting via WH-Central
                      </title>
                      <rect
                        x="-56"
                        y="-9"
                        width="112"
                        height="18"
                        rx="2"
                        fill="#FFFFFF"
                        stroke="#E11D48"
                        strokeWidth="1"
                      />
                      <text
                        x="0"
                        y="3.5"
                        textAnchor="middle"
                        fill="#E11D48"
                        fontSize="8.5"
                        fontWeight="700"
                        letterSpacing="0.08em"
                        style={{ fontFamily: "var(--font-mono), monospace" }}
                      >
                        ROUTE DISRUPTED
                      </text>
                      {disruptedTooltip && (
                        <g transform="translate(0, -22)">
                          <rect
                            x="-74"
                            y="-9"
                            width="148"
                            height="18"
                            rx="2"
                            fill="#4C0519"
                          />
                          <text
                            x="0"
                            y="3"
                            textAnchor="middle"
                            fill="#FFFFFF"
                            fontSize="8.5"
                            fontWeight="500"
                          >
                            Blocked · Rerouting via WH-Central
                          </text>
                        </g>
                      )}
                    </motion.g>
                  )}
                </g>
              );
            })}
          </g>

          {/* Left Column: Warehouse Nodes */}
          <g>
            {WAREHOUSE_NODES.map((wh) => {
              const stock = warehouseStockTotals.get(wh.id) ?? 0;
              const isWhHighlighted = hoveredWarehouse === wh.id;
              return (
                <g
                  key={wh.id}
                  tabIndex={0}
                  role="button"
                  aria-label={`${wh.id} (${wh.label}): ${stock.toFixed(
                    0
                  )} units stock`}
                  onMouseEnter={() => setHoveredWarehouse(wh.id)}
                  onMouseLeave={() => setHoveredWarehouse(null)}
                  onFocus={() => setHoveredWarehouse(wh.id)}
                  onBlur={() => setHoveredWarehouse(null)}
                  className="cursor-pointer focus:outline-none"
                >
                  {isWhHighlighted && (
                    <rect
                      x={wh.x - 3}
                      y={wh.y - 3}
                      width={wh.w + 6}
                      height={wh.h + 6}
                      rx="5"
                      fill="none"
                      stroke="#9F1239"
                      strokeWidth="1.25"
                    />
                  )}
                  <rect
                    x={wh.x}
                    y={wh.y}
                    width={wh.w}
                    height={wh.h}
                    rx="4"
                    fill={isWhHighlighted ? "#FDECEF" : "#FFF7F8"}
                    stroke="#9F1239"
                    strokeWidth={isWhHighlighted ? "1.75" : "1.25"}
                  />
                  <text
                    x={wh.x + 14}
                    y={wh.y + 24}
                    fill="#4C0519"
                    fontSize="13"
                    fontWeight="700"
                  >
                    {wh.id}
                  </text>
                  <text
                    x={wh.x + 14}
                    y={wh.y + 40}
                    fill="#7F5560"
                    fontSize="10.5"
                  >
                    {wh.label}
                  </text>
                  <rect
                    x={wh.x + 14}
                    y={wh.y + 48}
                    width="96"
                    height="17"
                    rx="2"
                    fill="#FFFFFF"
                    stroke="#F3D1D7"
                    strokeWidth="1"
                  />
                  <text
                    x={wh.x + 62}
                    y={wh.y + 59.5}
                    textAnchor="middle"
                    fill="#9F1239"
                    fontSize="9.5"
                    fontWeight="600"
                    style={{
                      fontFamily: "var(--font-mono), monospace",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {stock.toLocaleString(undefined, {
                      maximumFractionDigits: 0,
                    })}{" "}
                    u stock
                  </text>
                </g>
              );
            })}
          </g>

          {/* Right Column: Town Risk Nodes */}
          <g>
            {TOWN_NODES.map((town) => {
              const rollup = rollupMap.get(town.id);
              const riskLevel: RiskLevel = rollup?.risk_level ?? "Low";
              const palette = RISK_NODE_STYLES[riskLevel];
              const isSelected = activeTownId === town.id;
              const forecast = rollup?.forecast_demand ?? 0;
              const shortage = rollup?.shortage_gap ?? 0;

              return (
                <g
                  key={town.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`${town.id}: ${riskLevel} risk, forecast demand ${forecast.toFixed(
                    0
                  )} units, shortage gap ${shortage.toFixed(0)} units`}
                  aria-pressed={pinnedTown === town.id}
                  onMouseEnter={() => setHoveredTown(town.id)}
                  onMouseLeave={() => setHoveredTown(null)}
                  onFocus={() => setHoveredTown(town.id)}
                  onBlur={() => setHoveredTown(null)}
                  onClick={() =>
                    setPinnedTown((prev) => (prev === town.id ? null : town.id))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setPinnedTown((prev) =>
                        prev === town.id ? null : town.id
                      );
                    }
                  }}
                  className="cursor-pointer focus:outline-none"
                >
                  {/* Gentle pulsing warning ring on disrupted Town A + static ring on High-risk towns */}
                  {routeDisruptionActive && town.id === "Town A" ? (
                    <motion.rect
                      x={town.x - 6}
                      y={town.y - 6}
                      width={town.w + 12}
                      height={town.h + 12}
                      rx="6"
                      fill="none"
                      stroke="#E11D48"
                      strokeWidth="1.75"
                      animate={{ opacity: [0.22, 0.78, 0.22] }}
                      transition={{
                        duration: 2.2,
                        repeat: Infinity,
                        ease: "easeInOut",
                      }}
                    />
                  ) : (
                    riskLevel === "High" && (
                      <rect
                        x={town.x - 5}
                        y={town.y - 5}
                        width={town.w + 10}
                        height={town.h + 10}
                        rx="6"
                        fill="none"
                        stroke="#FECDD3"
                        strokeWidth="2"
                      />
                    )
                  )}

                  {/* Active hover/pin highlight ring */}
                  {isSelected && (
                    <rect
                      x={town.x - 3}
                      y={town.y - 3}
                      width={town.w + 6}
                      height={town.h + 6}
                      rx="5"
                      fill="none"
                      stroke="#9F1239"
                      strokeWidth="1.5"
                    />
                  )}

                  <rect
                    x={town.x}
                    y={town.y}
                    width={town.w}
                    height={town.h}
                    rx="4"
                    fill={palette.fill}
                    stroke={palette.stroke}
                    strokeWidth="1.25"
                  />

                  <text
                    x={town.x + 18}
                    y={town.y + 26}
                    fill={palette.text}
                    fontSize="12.5"
                    fontWeight="700"
                  >
                    {town.id}
                  </text>

                  <text
                    x={town.x + town.w - 16}
                    y={town.y + 25.5}
                    textAnchor="end"
                    fill={palette.subText}
                    fontSize="10"
                    fontWeight="700"
                    letterSpacing="0.04em"
                  >
                    {riskLevel.toUpperCase()}
                  </text>

                  {/* Live forecast_demand & shortage_gap directly under node */}
                  <text
                    x={town.x + town.w / 2}
                    y={town.y + town.h + 16}
                    textAnchor="middle"
                    fill="#4C0519"
                    fontSize="10.5"
                    fontWeight="600"
                    style={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    Forecast:{" "}
                    {forecast.toLocaleString(undefined, {
                      maximumFractionDigits: 0,
                    })}{" "}
                    u ·{" "}
                    <tspan fill={shortage > 0 ? "#E11D48" : "#9F1239"}>
                      {shortage > 0
                        ? `Gap: ${shortage.toLocaleString(undefined, {
                            maximumFractionDigits: 0,
                          })} u`
                        : "Covered"}
                    </tspan>
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </div>

      {/* Editorial Detail Strip */}
      <div className="border-t border-[#F3D1D7] bg-[#FFF7F8] px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-[12px]">
        {detailTown ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#4C0519] tabular-nums">
            <span className="font-bold text-[#9F1239]">
              {detailTown.location_id}
            </span>
            <span className="text-[#F3D1D7]">|</span>
            <span>
              Forecast Demand:{" "}
              <strong className="font-semibold">
                {detailTown.forecast_demand.toLocaleString(undefined, {
                  maximumFractionDigits: 1,
                })}
              </strong>{" "}
              u
            </span>
            <span className="text-[#F3D1D7]">|</span>
            <span>
              Available Stock:{" "}
              <strong className="font-semibold">
                {detailTown.available_stock.toLocaleString(undefined, {
                  maximumFractionDigits: 1,
                })}
              </strong>{" "}
              u
            </span>
            <span className="text-[#F3D1D7]">|</span>
            <span
              className={
                detailTown.shortage_gap > 0
                  ? "text-[#E11D48] font-semibold"
                  : "text-[#9F1239] font-medium"
              }
            >
              Shortage Gap:{" "}
              {detailTown.shortage_gap.toLocaleString(undefined, {
                maximumFractionDigits: 1,
              })}{" "}
              u
            </span>
            {(detailTown.main_factors ?? []).length > 0 && (
              <>
                <span className="text-[#F3D1D7]">|</span>
                <span className="text-[#7F5560]">
                  Main Factors:{" "}
                  {(detailTown.main_factors ?? []).slice(0, 2).join(" · ")}
                </span>
              </>
            )}
          </div>
        ) : (
          <span className="text-[#7F5560]">
            Run WinterSignal to inspect town-level corridor metrics.
          </span>
        )}

        {pinnedTown && (
          <button
            type="button"
            onClick={() => setPinnedTown(null)}
            className="text-[11px] font-medium text-[#9F1239] hover:text-[#881337] underline underline-offset-2 cursor-pointer"
          >
            Clear selection
          </button>
        )}
      </div>
    </section>
  );
}
