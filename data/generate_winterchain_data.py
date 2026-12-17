"""Generate synthetic chronological winter demand & stockout risk dataset.

Produces 15,000 chronologically ordered rows (1,250 3-hour steps across
3 locations and 4 essential products) saved to data/winterchain_training_data.csv.
"""

from datetime import datetime, timedelta
from pathlib import Path
import numpy as np
import pandas as pd


LOCATIONS = ["Town A", "Town B", "Town C"]
PRODUCTS = ["thermal_blankets", "heating_oil", "winter_rations", "medicine_kits"]

BASE_DEMAND_MAP = {
    "Town A": {
        "thermal_blankets": 140.0,
        "heating_oil": 210.0,
        "winter_rations": 165.0,
        "medicine_kits": 65.0,
    },
    "Town B": {
        "thermal_blankets": 110.0,
        "heating_oil": 150.0,
        "winter_rations": 130.0,
        "medicine_kits": 50.0,
    },
    "Town C": {
        "thermal_blankets": 130.0,
        "heating_oil": 195.0,
        "winter_rations": 150.0,
        "medicine_kits": 60.0,
    },
}

LOCATION_PARAMS = {
    "Town A": {"cold_offset": 0.04, "base_lead_time": 10.0, "disruption_bias": 0.08},
    "Town B": {"cold_offset": -0.04, "base_lead_time": 6.0, "disruption_bias": -0.08},
    "Town C": {"cold_offset": 0.07, "base_lead_time": 13.5, "disruption_bias": 0.14},
}

PRODUCT_COLD_WEIGHT = {
    "thermal_blankets": 0.34,
    "heating_oil": 0.42,
    "winter_rations": 0.20,
    "medicine_kits": 0.28,
}


def classify_risk(forecast_demand: float, available_stock: float) -> str:
    """Derive Low / Medium / High stockout risk level from shortage gap ratio."""
    shortage_gap = max(0.0, forecast_demand - available_stock)
    if shortage_gap <= 0.0:
        return "Low"
    shortage_ratio = shortage_gap / max(forecast_demand, 1.0)
    if shortage_ratio <= 0.22:
        return "Medium"
    return "High"


def generate_dataset(output_path: Path) -> pd.DataFrame:
    """Generate 15,000 chronological winter supply-chain records."""
    np.random.seed(42)

    num_steps = 1250  # 1250 * 3 locations * 4 products = 15,000 rows
    start_dt = datetime(2025, 11, 1, 0, 0, 0)

    # Regional weather state with AR(1) cold-snap persistence + recurring winter fronts
    regional_cold = np.zeros(num_steps)
    regional_fog = np.zeros(num_steps)
    cold_state = 0.35
    fog_state = 0.25

    for t in range(num_steps):
        # Recurring winter wave (5 storm cycles over the season so train/val/test all see cold snaps)
        cycle = 0.20 * np.sin(2.0 * np.pi * t / 250.0) + 0.10 * np.cos(2.0 * np.pi * t / 120.0)
        shock = np.random.normal(0.0, 0.08)
        cold_state = 0.90 * cold_state + 0.10 * (0.45 + cycle) + shock
        regional_cold[t] = float(np.clip(cold_state, 0.02, 0.98))

        fog_shock = np.random.normal(0.0, 0.10)
        fog_state = 0.82 * fog_state + 0.18 * (0.30 + 0.25 * regional_cold[t]) + fog_shock
        regional_fog[t] = float(np.clip(fog_state, 0.0, 0.98))

    rows = []
    # Track inventory replenishment cycle per (location, product)
    stock_multiplier = {
        (loc, prod): np.random.uniform(1.25, 2.15)
        for loc in LOCATIONS
        for prod in PRODUCTS
    }

    for t in range(num_steps):
        ts = start_dt + timedelta(hours=3 * t)
        day_of_week = ts.weekday()
        is_weekend = 1 if day_of_week >= 5 else 0

        for loc in LOCATIONS:
            lp = LOCATION_PARAMS[loc]
            cold_severity = float(
                np.clip(regional_cold[t] + lp["cold_offset"] + np.random.normal(0.0, 0.03), 0.0, 1.0)
            )
            fog_density = float(
                np.clip(regional_fog[t] + np.random.normal(0.0, 0.05), 0.0, 1.0)
            )
            temperature_c = float(
                np.round(4.5 - 33.0 * cold_severity + np.random.normal(0.0, 1.4), 2)
            )

            disruption_prob = float(
                np.clip(
                    0.55 * (cold_severity ** 1.6)
                    + 0.30 * (fog_density ** 1.3)
                    + lp["disruption_bias"]
                    - 0.12,
                    0.02,
                    0.95,
                )
            )
            route_disruption_active = int(np.random.random() < disruption_prob)

            lead_time_hours = float(
                np.round(
                    max(
                        2.0,
                        lp["base_lead_time"]
                        + route_disruption_active * np.random.uniform(4.0, 9.0)
                        + 3.5 * fog_density
                        + np.random.normal(0.0, 0.8),
                    ),
                    2,
                )
            )

            for prod in PRODUCTS:
                nominal_base = BASE_DEMAND_MAP[loc][prod]
                base_demand = float(
                    np.round(
                        nominal_base
                        * (1.0 + 0.04 * is_weekend + np.random.normal(0.0, 0.06)),
                        2,
                    )
                )
                base_demand = max(15.0, base_demand)

                # Replenishment & depletion dynamics for available_stock
                sm = stock_multiplier[(loc, prod)]
                if t % 10 == 0 and route_disruption_active == 0:
                    # Periodic restock
                    sm = np.random.uniform(1.35, 2.35)
                else:
                    depletion = 0.035 + 0.05 * cold_severity + 0.03 * route_disruption_active
                    sm = max(0.65, sm - depletion + np.random.normal(0.01, 0.035))
                stock_multiplier[(loc, prod)] = sm

                available_stock = float(
                    np.round(max(10.0, base_demand * sm + np.random.normal(0.0, 0.05 * base_demand)), 2)
                )

                # Non-linear cold-weather demand surge (strictly increasing in cold_severity)
                cold_surge = (
                    0.25 * cold_severity
                    + 0.80 * (cold_severity ** 2.2)
                    + PRODUCT_COLD_WEIGHT[prod] / (1.0 + np.exp(-10.0 * (cold_severity - 0.58)))
                )
                disruption_hoarding = route_disruption_active * (0.14 + 0.10 * cold_severity)
                fog_delay_factor = 0.05 * fog_density
                temp_chill_bonus = 0.04 * float(np.clip((-temperature_c - 4.0) / 26.0, 0.0, 1.2))
                weekend_factor = 0.06 * is_weekend
                lead_time_buffer = 0.04 * float(np.clip((lead_time_hours - 8.0) / 16.0, 0.0, 1.0))

                mean_demand = base_demand * (
                    1.0
                    + cold_surge
                    + disruption_hoarding
                    + fog_delay_factor
                    + temp_chill_bonus
                    + weekend_factor
                    + lead_time_buffer
                )
                gaussian_noise = np.random.normal(0.0, 0.035 * base_demand)
                forecast_demand = float(np.round(max(1.0, mean_demand + gaussian_noise), 2))

                shortage_gap = float(np.round(max(0.0, forecast_demand - available_stock), 2))
                risk_level = classify_risk(forecast_demand, available_stock)

                rows.append(
                    {
                        "timestamp": ts.isoformat(),
                        "location_id": loc,
                        "product_id": prod,
                        "cold_severity": round(cold_severity, 4),
                        "fog_density": round(fog_density, 4),
                        "temperature_c": temperature_c,
                        "available_stock": available_stock,
                        "base_demand": base_demand,
                        "lead_time_hours": lead_time_hours,
                        "route_disruption_active": route_disruption_active,
                        "day_of_week": day_of_week,
                        "is_weekend": is_weekend,
                        "forecast_demand": forecast_demand,
                        "shortage_gap": shortage_gap,
                        "risk_level": risk_level,
                    }
                )

    df = pd.DataFrame(rows)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(output_path, index=False)
    return df


def main() -> None:
    data_dir = Path(__file__).resolve().parent
    output_path = data_dir / "winterchain_training_data.csv"
    df = generate_dataset(output_path)

    print("=== WinterChain Synthetic Dataset Summary ===")
    print(f"Saved path         : {output_path}")
    print(f"Total rows         : {len(df):,}")
    print(f"Time span          : {df['timestamp'].iloc[0]} -> {df['timestamp'].iloc[-1]}")
    print(f"Locations          : {sorted(df['location_id'].unique().tolist())}")
    print(f"Products           : {sorted(df['product_id'].unique().tolist())}")
    print("\n--- Numeric Feature & Target Stats ---")
    summary_cols = [
        "cold_severity",
        "fog_density",
        "temperature_c",
        "available_stock",
        "base_demand",
        "lead_time_hours",
        "forecast_demand",
        "shortage_gap",
    ]
    print(df[summary_cols].describe().round(3).to_string())
    print("\n--- Risk Level Distribution ---")
    risk_counts = df["risk_level"].value_counts()
    risk_pct = (df["risk_level"].value_counts(normalize=True) * 100).round(2)
    for level in ["Low", "Medium", "High"]:
        print(f"  {level:<6}: {risk_counts.get(level, 0):>5} ({risk_pct.get(level, 0.0):>5.2f}%)")


if __name__ == "__main__":
    main()
