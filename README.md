# WinterChain

**AI-assisted winter supply resilience platform** built for **AWS Winter Hacks 2026**.

WinterChain converts winter weather and operational signals into explainable, location-level demand and stockout-risk estimates (**WinterSignal**), then feeds those outputs directly into a constraint-aware inventory allocation Linear Program (**WinterFlow**) with human-in-the-loop operator approval and AWS SNS alerting.

---

## 1. Project Overview

WinterChain connects three tightly integrated layers:

1. **WinterSignal (ML Demand & Risk Intelligence):** Predicts location- and product-level winter demand surges using an **XGBoost** regressor (`wintersignal-xgb-v1`) trained on 15,000 chronological synthetic records, paired with exact **TreeSHAP** feature attributions (`pred_contribs=True`) and shortage-ratio risk classification (`Low`, `Medium`, `High`).
2. **WinterFlow (Constrained Optimization):** Solves an exact Linear Program in **Google OR-Tools** (`pywraplp` GLOP, with SciPy HiGHS LP fallback) to allocate limited warehouse inventory across downstream towns while strictly honoring warehouse stock, vehicle capacity, and route availability constraints.
3. **Human-in-the-Loop Approval & Alerts:** Operators review proposed plans, inspect binding constraints and unmet demand, explicitly **Approve** or **Reject** dispatch recommendations (no autonomous dispatching), and test shortage threshold alerts via **AWS SNS** (or transparent local simulation when AWS credentials are unconfigured).

---

## 2. Problem Statement

During severe winter storms and cold snaps, heating oil, thermal blankets, winter rations, and medicine kits experience sharp non-linear demand surges at the exact moment freezing fog and highway closures reduce usable fleet capacity. Uncoordinated manual dispatching risks starving high-priority towns or violating vehicle/corridor limits. WinterChain provides a fast, explainable decision-support loop from demand forecasting to constrained optimization and operator sign-off.

---

## 3. Architecture

```text
Next.js App Router (frontend/)
  │  Scenario Simulator · Overview KPIs · Risk Map · TreeSHAP · Approval & Alerts
  ▼ HTTP/JSON (NEXT_PUBLIC_API_URL)
FastAPI Backend (backend/main.py  |  AWS Lambda ASGI: backend/lambda_handler.py)
  ├── WinterSignal  ──► XGBoost Regressor + TreeSHAP (wintersignal_model.json)
  ├── WinterFlow    ──► Google OR-Tools LP Optimizer (winterflow_optimizer.py)
  └── AWS Adapter   ──► boto3 SNS Threshold Alerts & S3 Snapshots (aws_integration.py)
```

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4, Recharts, Lucide React |
| **Backend & ML** | FastAPI, Pydantic v2, XGBoost 3.4 (native TreeSHAP), scikit-learn, Pandas, NumPy |
| **Optimization** | Google OR-Tools 9.15 (`pywraplp` GLOP LP), SciPy HiGHS LP fallback |
| **AWS Infrastructure** | AWS Amplify (`amplify.yml`), API Gateway + Lambda (`infra/template.yaml` + `Mangum`), S3, SNS |

---

## 4. WinterSignal Explanation

WinterSignal (`POST /risk/estimate`) takes scenario weather telemetry (`cold_severity`, `fog_density`, `temperature_c`, `route_disruption_active`) and per-location product baselines (`available_stock`, `base_demand`, `lead_time_hours`), runs batch inference with `wintersignal_model.json`, and derives:

- `forecast_demand`: Clamped `>= 1.0`, rounded to 2 decimal places.
- `shortage_gap`: `max(0.0, forecast_demand - available_stock)`.
- `risk_level`: `Low` (`shortage_gap == 0`), `Medium` (`0 < shortage_gap / forecast_demand <= 0.22`), or `High` (`> 0.22`).
- `risk_score`: Normalized score in `[0.02, 1.00]`.
- `feature_contributions` & `main_factors`: Exact **XGBoost TreeSHAP** attributions (`pred_contribs=True` at `best_iteration`), presented strictly as statistical model associations rather than causal claims.

---

## 5. WinterFlow Explanation

WinterFlow (`POST /plan/optimize`, implemented in `backend/winterflow_optimizer.py`) consumes WinterSignal's demand and shortage estimates directly and solves an exact Linear Program (`ortools_glop_lp` primary, `scipy_highs_lp_fallback` when native OR-Tools DLLs are restricted). It returns:

- Proven global LP optimum (`proven_optimal: true`) and objective breakdown.
- Warehouse-to-location-via-vehicle dispatch legs (`allocations`).
- Per-vehicle utilization (`allocated_units / effective_capacity`).
- Unmet demand (`location_id:product_id -> units`) and human-readable `binding_constraints` (exhausted warehouse inventory, 100%-utilized vehicles, blocked/non-winterized routes, or breached priority targets).

---

## 6. ML Methodology

- **Model:** `xgboost.XGBRegressor` (`n_estimators=1000`, `learning_rate=0.05`, `max_depth=5`, `subsample=0.85`, `colsample_bytree=0.85`, `reg_lambda=1.5`, `early_stopping_rounds=50`, `random_state=42`).
- **Monotonicity Constraints:** `+1` monotonic constraint enforced on `cold_severity` and `base_demand` so increasing cold severity strictly increases forecast demand (`0.0 -> 240.21`, `0.5 -> 306.21`, `0.9 -> 477.78` for Town A / `heating_oil`).
- **Leakage Prevention:** Features exclude `shortage_gap` and `risk_level`. Train, validation, and holdout test sets are split strictly by chronological timestamp boundaries with zero shared timestamps across splits.

---

## 7. Dataset Generation

`data/generate_winterchain_data.py` generates **15,000** chronologically ordered rows (`2025-11-01T00:00:00` to `2026-04-06T03:00:00`, 1,250 3-hour steps × 3 towns × 4 products) saved to `data/winterchain_training_data.csv`.

- **Zero missing values, zero duplicates.**
- **Risk distribution across 15,000 rows:** `Low`: 7,484 (49.89%), `Medium`: 2,717 (18.11%), `High`: 4,799 (31.99%).
- **Chronological Split (`chronological_70_15_15_by_timestamp`):**
  - Train: **10,500** rows (up to `2026-02-18T06:00:00`)
  - Validation: **2,244** rows (`2026-02-18T09:00:00` to `2026-03-13T15:00:00`)
  - Holdout Test: **2,256** rows (`2026-03-13T18:00:00` onward)

---

## 8. Model Evaluation Results

Measured directly on the chronological holdout test set (`n = 2,256`, `best_iteration = 580`, `uncertainty_std = 5.8435`):

### Demand Regression (Holdout Test Set)

| Model | MAE | RMSE | R² |
| :--- | ---: | ---: | ---: |
| Heuristic Baseline (`base_demand * (1 + 0.3 * cold_severity)`) | 42.5297 | 60.1462 | 0.5502 |
| **WinterSignal XGBoost (`wintersignal-xgb-v1`)** | **4.4129** | **5.9497** | **0.9956** |

Validation XGBoost metrics (`n = 2,244`): `MAE = 4.3801`, `RMSE = 5.8423`, `R² = 0.9944`.

### Derived Stockout-Risk Classification (Holdout Test Set)

- **Accuracy:** `0.9707` | **Macro F1:** `0.9597` | **Weighted F1:** `0.9709`
- **Per-Class Metrics:**
  - `Low` (support 1,313): Precision `0.9855`, Recall `0.9832`, F1 `0.9844`
  - `Medium` (support 396): Precision `0.9044`, Recall `0.9318`, F1 `0.9179`
  - `High` (support 547): Precision `0.9851`, Recall `0.9689`, F1 `0.9770`
- **Confusion Matrix** (rows = true `[Low, Medium, High]`, cols = predicted):
  `[[1291, 22, 0], [19, 369, 8], [0, 17, 530]]`

---

## 9. Optimization Formulation

### Decision Variables
- $x_{w,l,p,v} \ge 0$: Units shipped from warehouse $w$ to location $l$ for product $p$ on vehicle $v$ (`v.home_warehouse == w`).
- $u_{l,p} \ge 0$: Unmet demand for $(l, p)$.
- $z_{\max} \in [0, 1]$: Maximum relative unmet demand ratio across active shortages.

### Hard Constraints
1. **Warehouse stock:** $\sum_{l,v} x_{w,l,p,v} \le \text{stock}_{w,p} \quad \forall w,p$
2. **Vehicle capacity:** $\sum_{l,p} x_{w(v),l,p,v} \le \text{effective\_cap}_v \cdot \text{factor} \quad \forall v$
3. **Route availability & winter gear:** Arcs with `available=false`, `travel_time_hours > max_route_hours`, or (`disrupted=true` and `avoid_disrupted_routes_without_winter_gear=true` and `winter_equipped=false`) are excluded.
4. **Demand conservation (no over-shipment):** $\sum_{w,v} x_{w,l,p,v} + u_{l,p} = D_{l,p}$
5. **Non-negativity:** $x_{w,l,p,v} \ge 0, \ u_{l,p} \ge 0$

### Objective Function (Minimize)
$$\min \sum_{l,p} 1000.0 \cdot P_l \cdot u_{l,p} + 150.0 \cdot z_{\max} + \sum_{w,l,p,v} (1.0 \cdot c_{w,l} + 0.5 \cdot t_{w,l}) x_{w,l,p,v}$$
where $P_l \in \{3.0 \text{ (High)}, 2.0 \text{ (Medium)}, 1.0 \text{ (Low)}\}$.

---

## 10. AWS Architecture

- **AWS Amplify (`amplify.yml`):** Builds and hosts the Next.js App Router frontend from `frontend/`.
- **API Gateway + AWS Lambda (`infra/template.yaml`, `backend/lambda_handler.py`):** Exposes FastAPI over HTTP API v2 via `Mangum(app, lifespan="off")`.
- **Amazon S3 (`POST /scenarios/{id}/snapshot`):** Uploads scenario audit snapshots to `AWS_S3_BUCKET` when configured.
- **Amazon SNS (`POST /alerts/test`):** Publishes shortage threshold alerts to `AWS_SNS_TOPIC_ARN` when configured.
- **Local Fallback Transparency:** When `AWS_SNS_TOPIC_ARN`, `AWS_S3_BUCKET`, or AWS credentials are absent locally, endpoints return `status: "simulated"` (`mode: "local_simulation"` / `"local_only"`) without fabricating cloud deliveries.

---

## 11. API Documentation

Interactive Swagger UI is served at `http://127.0.0.1:8000/docs`.

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/health` | `GET` | Service health, model load status, active LP solver engine, and AWS readiness |
| `/aws/status` | `GET` | Non-secret check of AWS credentials, SNS topic, and S3 bucket configuration |
| `/scenarios` | `GET` | List available synthetic scenario presets |
| `/scenarios/{id}` | `GET` | Load a scenario JSON preset |
| `/scenarios/{id}/snapshot` | `POST` | Upload scenario snapshot to S3 (or report local-only status) |
| `/risk/estimate` | `POST` | Run WinterSignal XGBoost demand forecast, risk classification, and TreeSHAP |
| `/plan/optimize` | `POST` | Run WinterFlow OR-Tools/HiGHS LP constrained allocation optimizer |
| `/alerts/test` | `POST` | Publish threshold breach alert to AWS SNS or simulate locally |

---

## 12. Repository Structure

```text
winterchain-ai/
├── amplify.yml                        # AWS Amplify frontend build specification
├── infra/
│   └── template.yaml                  # AWS SAM template (API Gateway, Lambda, S3, SNS)
├── data/
│   ├── generate_winterchain_data.py   # 15,000-row chronological synthetic dataset generator
│   ├── winterchain_training_data.csv  # Generated synthetic dataset (15,000 rows)
│   └── scenarios/
│       ├── mild_baseline.json
│       ├── default_cold_snap.json
│       └── extreme_blizzard_infeasible.json
├── backend/
│   ├── main.py                        # FastAPI application & Pydantic schemas
│   ├── winterflow_optimizer.py        # Google OR-Tools / SciPy HiGHS LP optimizer
│   ├── aws_integration.py             # AWS SNS & S3 integration with safe local fallback
│   ├── lambda_handler.py              # Mangum ASGI handler for AWS Lambda
│   ├── train_risk_model.py            # Chronological XGBoost training & evaluation
│   ├── wintersignal_model.json        # Trained XGBoost model artifact
│   ├── wintersignal_meta.json         # Feature schema, split timestamps & holdout metrics
│   ├── requirements.txt               # Backend Python dependencies
│   ├── .env.example                   # Backend environment template
│   └── tests/                         # Pytest ML, LP optimizer, API & Lambda tests
└── frontend/
    ├── app/                           # Next.js App Router pages & Tailwind v4 theme
    ├── components/                    # Dashboard, ControlRail, KpiStrip, RiskRouteMap, Tabs
    ├── lib/                           # Typed API client & rollup utilities
    ├── tests/                         # Frontend unit tests
    ├── .env.example                   # Frontend environment template
    └── package.json
```

---

## 13. Installation Instructions

### Backend
```powershell
cd backend
python -m pip install -r requirements.txt
```

### Frontend
```powershell
cd frontend
npm install
```

---

## 14. Local Development Commands

### Terminal 1 — Backend (from `backend/`)
```powershell
python ../data/generate_winterchain_data.py
python train_risk_model.py
uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

### Terminal 2 — Frontend (from `frontend/`)
Ensure `frontend/.env.local` contains `NEXT_PUBLIC_API_URL=http://127.0.0.1:8000`, then run:
```powershell
npm run dev
```
Open `http://localhost:3000`.

---

## 15. Environment Variable Template

See [`backend/.env.example`](backend/.env.example) and [`frontend/.env.example`](frontend/.env.example).

Frontend (`frontend/.env.local`):
```env
NEXT_PUBLIC_API_URL=http://127.0.0.1:8000
```

Backend (optional for AWS deployment):
```env
LOG_LEVEL=INFO
CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000
AWS_REGION=us-east-1
AWS_SNS_TOPIC_ARN=
AWS_S3_BUCKET=
AWS_S3_PREFIX=scenarios/
```

---

## 16. Test Commands

```powershell
# Backend ML, LP optimizer, API, and Lambda ASGI tests (from repo root)
python -m pytest -v backend/tests

# Frontend unit tests, TypeScript check, ESLint, and production build
node --test frontend/tests/api.test.mjs
cd frontend
npx tsc --noEmit
npm run lint
npm run build
```

---

## 17. Demo Scenarios

1. **Normal Winter (`mild_baseline`):** Cold severity `0.25`, clear corridors, 100% fleet capacity -> `optimal`, 100% demand coverage.
2. **Severe Cold Snap (`default_cold_snap`):** Cold severity `0.85`, fog `0.65`, disrupted corridors, 70% fleet capacity -> elevated risk across Town A & Town C, winterized fleet runs at 100% capacity, transparent unmet demand reported.
3. **Extreme Supply Shortage (`extreme_blizzard_infeasible`):** Cold severity `0.95`, fog `0.90`, multi-corridor closures, 45% fleet capacity -> transparent `infeasible_service_targets` / binding constraint explanation.

---

## 18. Known Limitations

- **Synthetic Data:** Training and scenario data are synthetically generated (`data_source: synthetic_demo`) for demonstration and do not represent live utility or municipal telemetry.
- **Linear Travel & Cost Model:** WinterFlow models continuous shipment quantities without fixed truck dispatch costs or multi-stop vehicle routing (VRP).
- **Cloud Verification:** AWS Amplify, API Gateway/Lambda, S3, and SNS integrations are implemented in code and IaC templates (`infra/template.yaml`, `amplify.yml`), and verified via local ASGI/simulation tests; live AWS cloud deployment remains unverified without configured AWS account credentials.
