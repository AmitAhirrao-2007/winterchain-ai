# WinterChain

**AI-assisted winter supply resilience platform** built for **AWS Winter Hacks 2026**.

WinterChain turns winter weather and operational signals into explainable, location-level demand and stockout risk estimates (**WinterSignal**), then directly feeds those estimates into a constraint-aware inventory allocation and delivery optimizer (**WinterFlow**).

---

## Problem & Core Workflow

When winter cold snaps spike demand for essential goods and disrupt transport routes, distributors must decide where limited inventory should go first. WinterChain solves this in a single closed-loop workflow:

1. **WinterSignal (Demand & Risk Estimation):** Takes weather severity, fog density, route disruption status, and current stock levels to estimate location-level demand and stockout risk using a validated **XGBoost** model trained on a 15,000-row synthetic winter dataset.
2. **WinterFlow (Constrained Optimization):** Directly consumes WinterSignal's demand and risk outputs inside **Google OR-Tools** to allocate limited warehouse stock across towns—respecting warehouse stock limits, vehicle capacity, and route availability while minimizing weighted unmet demand, delivery cost/time, and service imbalance.
3. **Human-in-the-Loop Approval & Alerts:** Presents recommended dispatch plans for explicit operator review and approval, transparently surfaces any unmet demand under infeasible constraints, and supports threshold alerts via **AWS SNS**.

---

## Architecture & Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | Next.js (App Router), TypeScript, Tailwind CSS, Recharts, Lucide React |
| **Backend & Intelligence** | FastAPI, XGBoost, Google OR-Tools (CP-SAT / LP), Pydantic |
| **Cloud & Delivery (AWS)** | AWS Amplify (Frontend Hosting), API Gateway + Lambda, S3 (Scenario Snapshots), SNS (Threshold Alerts) |

---

## Repository Structure

```text
winterchain/
├── backend/
│   ├── main.py                  # Unified FastAPI server & API endpoints
│   ├── train_risk_model.py      # Chronological XGBoost training & validation
│   ├── wintersignal_model.json  # Trained WinterSignal XGBoost model
│   ├── wintersignal_meta.json   # Feature schema & holdout test metrics
│   └── requirements.txt         # Python dependencies
├── data/
│   ├── generate_winterchain_data.py
│   └── scenarios/
│       └── default_cold_snap.json
└── frontend/
    ├── src/                     # Next.js editorial dashboard (WinterSignal, WinterFlow, Approval)
    └── .env.local               # NEXT_PUBLIC_API_URL=http://localhost:8000
```

---

## API Contract

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/health` | `GET` | Backend health check and model load status |
| `/scenarios/{id}` | `GET` | Load a saved synthetic scenario (e.g., `default_cold_snap`) |
| `/risk/estimate` | `POST` | Estimate location-level forecast demand, shortage gap, and stockout risk |
| `/plan/optimize` | `POST` | Run constrained warehouse-to-location allocation using Google OR-Tools |
| `/alerts/test` | `POST` | Trigger a demo threshold alert via AWS SNS |

---

## Local Setup

### 1. Backend (FastAPI + WinterSignal)
```bash
cd backend
pip install -r requirements.txt
python ../data/generate_winterchain_data.py
python train_risk_model.py
uvicorn main:app --reload
```
The API runs at `http://localhost:8000` (verify via `http://localhost:8000/health`).

### 2. Frontend (Next.js Dashboard)
```bash
cd frontend
npm install
npm run dev
```
Create `frontend/.env.local` with:
```env
NEXT_PUBLIC_API_URL=http://localhost:8000
```
Open `http://localhost:3000` in your browser.

---

## Evaluation Metrics

WinterChain reports measured outputs directly from the active scenario rather than unverified claims:

- **Weighted Unmet Demand:** Whether the plan prioritizes high-need locations.
- **Demand Coverage (%):** Share of estimated demand fulfilled.
- **Total Delivery Cost / Time:** Operational efficiency of the recommended plan.
- **Capacity Violations:** Verification that hard vehicle and warehouse constraints are respected.
- **Scenario Response Time:** How quickly the system recalculates after what-if parameter changes.

---

## Scope Boundaries & Responsible Framing

- **Synthetic Data:** All demand, inventory, warehouse, and route data in this prototype are synthetic (`data_source: synthetic_demo`) and explicitly labelled.
- **Decision Support Only:** WinterChain recommends allocation plans for human operator review and approval; it does not autonomously dispatch essential goods.
- **Transparent Infeasibility:** When reduced vehicle capacity or route disruptions prevent full coverage, the interface explicitly highlights the binding constraints and remaining unmet demand.
