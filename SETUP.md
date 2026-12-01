# SETUP.md — Step-by-Step Setup & Development Guide

> **BinPulse — LoRaWAN Smart Waste Sensing & Predictive Collection Cloud (CE452 Final Project)**  
> Follow this guide to clone, run, edit, and test the project on **Windows, macOS, or Linux**.

---

## 1. Prerequisites

| Tool | Required Version | Notes |
|---|---|---|
| **Git** | Any recent version | To clone and push changes |
| **Docker** & **Docker Compose** | Docker Desktop (Windows/macOS) or Docker Engine + Compose v2 (Linux) | Runs MQTT, TimescaleDB, API, Dashboard & Mobile PWA in 1 command |
| **Node.js** *(Optional)* | `v22+` (`npm v10+`) | Only needed on your host machine if you want to run `npm test`, `npm run build`, or Vite dev servers outside Docker |

---

## 2. Standard Setup (Docker — Recommended for Everyone)

### Step 1: Clone the Repository
```bash
git clone https://github.com/Nantaphat-Yoktaworn/BinPulse.git
cd BinPulse
```

### Step 2: (Optional) Configure Environment Variables
Default settings work out of the box. If you want custom database credentials or a custom JWT secret, copy `.env.example` to `.env`:
```bash
cp .env.example .env
```

### Step 3: Build and Start the Containers
```bash
docker compose up -d --build
```
*(First build takes ~1–2 minutes to pull Alpine images and compile TypeScript; subsequent rebuilds take ~5–10 seconds using Docker layer cache.)*

Check that all containers are running and `binpulse-db` reports `healthy`:
```bash
docker compose ps
```

### Step 4: Open the Applications in Your Browser
| App | Local URL | Purpose |
|---|---|---|
| **SaaS Management Dashboard** | **`http://localhost:4520`** | Admin, Control Room Dispatcher & LoRaWAN WSN Map |
| **Collector Mobile PWA** | **`http://localhost:4522`** | Truck Driver Mobile App (full-screen map & tap-to-collect) |

### Step 5: Sign In with Seeded Demo Accounts
Password for all seeded accounts: **`password123`** *(or click any account in the **Quick-Fill** drawer on the login page)*:
- **Platform Super Admin:** `admin@binpulse.io` *(Dashboard `:4520`)*
- **BU Campus Site Admin:** `admin@bu.ac.th` *(Dashboard `:4520` — can add/move/delete bins, gateways, trucks & staff)*
- **BU Control Room Operator:** `operator@bu.ac.th` *(Dashboard `:4520` — dispatch & monitor only)*
- **BU Truck Collector #1:** `driver1@bu.ac.th` *(Collector Mobile PWA `:4522`)*
- **BU Truck Collector #2:** `driver2@bu.ac.th` *(Collector Mobile PWA `:4522`)*

---

## 3. Sharing / Testing on a Real Smartphone (Public `HTTPS` Tunnel)

By default, `docker-compose.yml` also starts two lightweight **Cloudflare Quick Tunnel** containers (`binpulse-tunnel-dashboard` and `binpulse-tunnel-collector`) so you can open both apps on a smartphone over 4G/5G with real **`HTTPS`** (required by iOS Safari & Android Chrome for live phone GPS!).

### View the Public `https://*.trycloudflare.com` URLs
- **Linux / macOS / Git Bash:**
  ```bash
  ./scripts/public-urls.sh
  ```
- **Windows PowerShell:**
  ```powershell
  docker logs binpulse-tunnel-dashboard 2>&1 | Select-String "trycloudflare.com"
  docker logs binpulse-tunnel-collector 2>&1 | Select-String "trycloudflare.com"
  ```

### Stop Public Tunnels (Local-Only Mode)
If you are working locally and don't want public links active:
```bash
docker compose stop binpulse-tunnel-dashboard binpulse-tunnel-collector
```

---

## 4. Making Code Changes & Rebuilding

The project is a TypeScript npm workspaces monorepo:
- `packages/shared` — Shared types, `10-byte` LoRaWAN binary codec, `923 MHz` RF link math, forecasting & TSP/2-opt/CVRP routing
- `packages/backend` — Fastify REST API, WebSocket hub, TimescaleDB queries, OSRM street routing & MQTT worker
- `packages/dashboard-web` — Management Web Portal (`:4520`)
- `packages/collector-pwa` — Collector Mobile PWA (`:4522`)

*(Read [`HANDOFF.md`](./HANDOFF.md) before editing to understand the architecture and important UI/Leaflet rules!)*

### Workflow A: Edit Code → Rebuild in Docker (Simplest & Most Reliable)
After editing files in any package, rebuild and restart only what changed:
```bash
# Rebuild everything that changed
docker compose up -d --build

# Or rebuild just one frontend container (~7 seconds):
docker compose up -d --build binpulse-dashboard
docker compose up -d --build binpulse-collector
```

### Workflow B: Local Node.js Typecheck & Unit Testing
If you have Node.js `v22+` installed on your machine:
```bash
# 1. Install dependencies across all workspaces
npm install

# 2. Run unit tests (Route.md T1–T10, LoRaWAN 10-byte codec, RF coverage, Time-to-Full forecast)
npm test

# 3. Compile & verify all 4 TypeScript packages build with 0 errors
npm run build

# 4. Run end-to-end API, RBAC, CRUD & WebSocket tests against the running Docker stack
node scripts/verify-e2e.mjs
```

---

## 5. Useful Database & Debugging Commands

### View Live Container Logs
```bash
docker compose logs -f binpulse-api
docker compose logs -f binpulse-mosquitto
```

### Open an Interactive PostgreSQL / TimescaleDB Shell
```bash
docker exec -it binpulse-db psql -U binpulse -d binpulse
```
Example SQL queries inside `psql`:
```sql
SELECT code, name_en, fill_pct, last_rssi, last_sf, network_status FROM bins ORDER BY code;
SELECT recorded_at, fill_pct, temp_c, rssi, raw_payload_hex FROM sensor_telemetry ORDER BY recorded_at DESC LIMIT 10;
```

### Reset Database Back to Clean Initial Seed
All database rows are stored in the Docker volume `binpulse_pgdata`. To wipe local edits and re-seed fresh from `packages/backend/src/seed.ts`:
```bash
docker compose down -v
docker compose up -d --build
```

---

## 6. Troubleshooting

1. **Browser still shows old UI after rebuilding `collector-pwa` or `dashboard-web`:**
   - Do a **Hard Refresh**: `Ctrl + Shift + R` (Windows/Linux) or `Cmd + Shift + R` (macOS).
   - For the Collector PWA, if Service Worker cached an older shell, open DevTools → **Application → Service Workers → Unregister** once and refresh.
2. **Port `4520`, `4522`, or `4523` is already in use on your laptop:**
   - Check what is using the port (`lsof -i :4520` on macOS/Linux or `netstat -ano | findstr 4520` on Windows) or edit the host port mapping in `docker-compose.yml`.
3. **Real Smartphone GPS doesn't move the Truck Icon on `:4522`:**
   - Mobile browsers block `navigator.geolocation` on plain `http://192.168.x.x:4522`. Open the **`https://....trycloudflare.com`** Collector URL from `./scripts/public-urls.sh` on your phone and tap **Allow Location**!
