# 04 — Multi-Tenant SaaS RBAC, Portal Split & Collector Mobile PWA Spec

> **Project:** BinPulse — Smart Waste Sensing & Dynamic Collection Platform (CE452 Final Project)  
> **Scope:** Application separation (`Dashboard Web Portal` vs. `Collector Mobile PWA`), 4-tier Role-Based Access Control (RBAC), strict tenant isolation, live GPS truck telemetry, and presentation login UX.

---

## 1. Two-Application Product Split

Instead of cramming platform management, customer operations, and truck driver buttons into one screen, **BinPulse** ships as **two purpose-built frontend applications** backed by a single unified Cloud API & WebSocket server:

```mermaid
flowchart LR
    subgraph Apps["Separated Frontend Applications"]
        WEB["1. BinPulse SaaS Management Portal (:4520)<br/>Desktop / Tablet Web App<br/>Roles: SUPER_ADMIN, SITE_ADMIN, SITE_OPERATOR"]
        PWA["2. BinPulse Collector PWA (:4522)<br/>Mobile-Only Installable App (iOS / Android)<br/>Role: COLLECTOR"]
    end

    subgraph Cloud["BinPulse Cloud API & Real-Time Hub"]
        AUTH["JWT Auth + Tenant Guard Middleware<br/>(Strict site_id Isolation)"]
        WS["Scoped WebSocket Rooms<br/>• platform:global (SUPER_ADMIN)<br/>• site:{site_id} (Admins, Operators, Collectors)"]
    end

    WEB <-->|"REST + WS"| AUTH
    PWA <-->|"REST + WS (Telemetry & Live Truck GPS)"| AUTH
    AUTH <--> WS
```

| Application | Port | Target Device | Purpose |
|---|---|---|---|
| **`dashboard-web`** *(SaaS Portal)* | **`0.0.0.0:4520`** | Desktop / Laptop / Tablet | Multi-tenant platform console (`SUPER_ADMIN`), customer site configuration (`SITE_ADMIN`), and daily control-room dispatch (`SITE_OPERATOR`). |
| **`collector-pwa`** *(Driver App)* | **`0.0.0.0:4522`** | Smartphone (`iOS / Android` PWA) | Installable full-screen map app (`manifest.webmanifest` + Service Worker) for trash truck crews. *(If opened on a desktop screen, renders inside a centered mobile phone viewport with a scan-to-open QR code).* |

---

## 2. 4-Tier Enterprise RBAC & Strict Tenant Isolation

Every API request and WebSocket connection is authenticated via a signed **JWT** containing `{ sub: userId, role, assignedSiteIds[] }`. Non-`SUPER_ADMIN` tokens attempting to query or mutate an unassigned `site_id` receive `403 Forbidden`.

### 2.1 Permission Matrix Across All 4 Roles

| Capability / Action | `SUPER_ADMIN` *(You / SaaS Owner)* | `SITE_ADMIN` *(e.g., BU Facilities Head)* | `SITE_OPERATOR` *(Control Room Staff)* | `COLLECTOR` *(Truck Driver PWA)* |
|---|:---:|:---:|:---:|:---:|
| **Create / Edit / Suspend Sites (Tenants)** | ✅ All Sites | ❌ | ❌ | ❌ |
| **Create & Assign `SITE_ADMIN` Accounts** | ✅ All Sites | ❌ | ❌ | ❌ |
| **Simulator "God-Mode" (Time-Warp / Faults)** | ✅ **Exclusive** | ❌ *(Hidden — 100% pure UI)* | ❌ *(Hidden)* | ❌ *(Hidden)* |
| **"Inspect Site" (Enter Any Tenant Dashboard)** | ✅ All Sites | ❌ *(Own site(s) only)* | ❌ *(Own site(s) only)* | ❌ |
| **Add / Edit / Delete Bins, Gateways & Trucks** | ✅ | ✅ Own Site(s) | ❌ *(Read-only assets)* | ❌ |
| **Edit Site Thresholds, Depot & Alert Webhooks** | ✅ | ✅ Own Site(s) | ❌ | ❌ |
| **Manage `SITE_OPERATOR` & `COLLECTOR` Users** | ✅ | ✅ Own Site(s) | ❌ | ❌ |
| **View Live Map, Gateway RF Rings, Forecasts & ROI** | ✅ | ✅ Own Site(s) | ✅ Own Site(s) | ❌ *(Route map only)* |
| **Acknowledge / Resolve Sensor & Fire Alerts** | ✅ | ✅ Own Site(s) | ✅ Own Site(s) | ❌ |
| **Calculate Routes & Assign Trips to Collectors** | ✅ | ✅ Own Site(s) | ✅ Own Site(s) | ⚙️ *(Self-start if enabled)* |
| **Watch Live Moving Truck GPS Icons on Map** | ✅ | ✅ Own Site(s) | ✅ Own Site(s) | ✅ Own Truck |
| **Tap Trash Can on Map → `Collected ✓` / `Skip`** | ❌ *(View progress)* | ⚙️ *(Emergency override)* | ⚙️ *(Emergency override)* | ✅ **Primary User** |

> **Why Hiding Simulator Controls Inside `SUPER_ADMIN` Matters:**  
> When demonstrating as **BU Site Admin**, **BU Operator**, or **BU Truck Driver**, there are zero "fake simulation" buttons anywhere on screen—every screen looks 100% indistinguishable from a live commercial deployment. Meanwhile, you can trigger a Canteen Lunch Rush or `>68°C` Bin Fire silently from your `SUPER_ADMIN` session!

### 2.2 Seeded Demo Accounts & Collapsible Quick-Fill Login Helper
Both Login screens (`:4520/login` and `:4522/login`) enforce real `bcrypt` password + JWT authentication, and include a collapsible **"Presentation Quick-Fill"** drawer so you can switch roles in 1 click during Q&A:

| Role | Seeded Email | Assigned Tenant | App |
|---|---|---|---|
| **`SUPER_ADMIN`** | `admin@binpulse.io` | *All Sites (Platform Owner)* | Web Portal (`:4520`) |
| **`SITE_ADMIN`** | `admin@bu.ac.th` | Bangkok University — Rangsit Campus | Web Portal (`:4520`) |
| **`SITE_OPERATOR`** | `operator@bu.ac.th` | Bangkok University — Rangsit Campus | Web Portal (`:4520`) |
| **`COLLECTOR`** | `driver1@bu.ac.th` | Bangkok University — Rangsit (`EV Truck #1`) | Mobile PWA (`:4522`) |
| **`SITE_ADMIN`** | `admin@rangsit-city.go.th` | Rangsit / Khlong Luang Municipality | Web Portal (`:4520`) |
| **`SITE_OPERATOR`** | `dispatch@rangsit-city.go.th` | Rangsit / Khlong Luang Municipality | Web Portal (`:4520`) |
| **`COLLECTOR`** | `driver1@rangsit-city.go.th` | Rangsit Municipality (`Compactor #1`) | Mobile PWA (`:4522`) |

---

## 3. Collector Mobile PWA (`:4522`) — Full-Screen Map & Live Truck GPS

### 3.1 Mobile User Flow
1. **Login Screen (`/login`):** Clean mobile-first login (blocks non-collector roles or prompts to use `:4520`). Remembers JWT in `localStorage` so drivers stay signed in across shifts.
2. **Idle / Waiting State:**
   - Full-screen map centered on the site's depot + live **Truck Icon** at driver's current position.
   - If a dispatcher (`SITE_OPERATOR` / `SITE_ADMIN`) assigns a trip to this driver, a live banner slides up (`"New Route Assigned — 8 Stops (4.2 km)"`).
   - If `site.allow_driver_self_dispatch = true` and no route is active, displays a floating **`Start Shift Route (เริ่มเส้นทางการเก็บ)`** button so a solo campus driver can launch their own route.
3. **Active Route Full-Screen Map:**
   - Draws the **OSRM street-following polyline** + numbered Trash Can markers (`#1, #2, ...`, pulsing highlight on next recommended stop).
   - **Tap Any Trash Can Marker on the Map** → opens a compact bottom action sheet showing:
     - Bin Code & Name (`EN / TH`), Current Fill `%`, Est. Liters, Order `#`
     - **`Collected ✓ (เก็บแล้ว)`** button → resets bin `fillLevel = 0%`, marks stop green ✓, advances highlight to next pending stop, and broadcasts live over WebSocket to the Web Dashboard!
     - **`Skip (ข้าม)`** button (with quick reason: *Blocked / Damaged / Other*) → marks stop grey without resetting fill level.
   - When the final pending stop is marked (or driver taps **`Finish Shift (จบรอบ)`**), displays the **End-of-Shift Route Summary Sheet** (`Collected`, `Skipped`, `Distance`, `Duration`, `Liters Collected`).

### 3.2 Live Truck Location Tracking (`Real Phone GPS` + `Classroom Drive Simulator`)
```mermaid
sequenceDiagram
    participant Phone as Collector Mobile PWA (:4522)
    participant API as BinPulse Cloud WS Hub
    participant Desk as Site Operator / Admin Map (:4520)

    loop Every 2s (GPS Watch or Simulated Drive)
        Phone->>Phone: Read navigator.geolocation.watchPosition()<br/>OR step along OSRM route polyline
        Phone->>Phone: Render rotated Truck Icon on PWA Map
        Phone->>API: WS emit "truck:position" { truckId, tripId, lat, lng, heading, source }
        API->>Desk: WS broadcast to room "site:{site_id}"
        Desk->>Desk: Smoothly animate live Truck Icon on Dispatcher Map!
    end
```

- **Real GPS Mode (Default Outdoors / Campus Walk):** Uses `navigator.geolocation.watchPosition({ enableHighAccuracy: true })` to track real latitude, longitude, and compass heading. *(Supported on iOS Safari & Android Chrome via `tailscale serve` / `tailscale funnel` HTTPS).*
- **Simulated Drive Toggle (Indoor Classroom Presentation Fallback):** A compact floating pill (`📡 GPS` | `🚛 Demo Drive`) lets the collector tap **`Demo Drive`** inside a classroom—smoothly driving the truck icon along the OSRM street road geometry from stop to stop and pausing at each trash can so you can tap the trash can icon and click **`Collected ✓`** live!

---

## 4. Database Schema Additions for Auth, RBAC & Live Fleet Tracking

Added to the core schema in [01-SYSTEM-ARCHITECTURE.md](./01-SYSTEM-ARCHITECTURE.md):

1. **`users`** — `id`, `email` (unique), `password_hash` (`bcrypt`), `full_name`, `role` (`SUPER_ADMIN | SITE_ADMIN | SITE_OPERATOR | COLLECTOR`), `assigned_truck_id` (nullable FK for `COLLECTOR`), `is_active`, `created_at`.
2. **`user_sites`** — `(user_id, site_id)` composite PK linking `SITE_ADMIN`, `SITE_OPERATOR`, and `COLLECTOR` users strictly to their authorized tenant site(s).
3. **`sites` *(added column)*** — `allow_driver_self_dispatch` (`boolean`, default `true` for campus, configurable by `SITE_ADMIN`).
4. **`route_trips` *(added columns)*** — `assigned_collector_id` (FK to `users.id`), `status` (`assigned | in_progress | completed`), `started_at`, `completed_at`.
5. **`trucks` *(live telemetry columns + WS memory state)*** — `last_lat`, `last_lng`, `last_heading_deg`, `gps_source` (`device_gps | simulated | depot`), `last_location_at`.


---

## 5. Real-World Hardware Provisioning (No Sensor IP Addresses!)

Because LoRaWAN is a non-IP radio protocol, neither Smart Bin Pods (`RAK3172`) nor LoRaWAN Gateways (`RAK7289V2`) are onboarded by IP address. Instead, **BinPulse** implements authentic commercial IoT hardware provisioning:

### 5.1 Factory Hardware Inventory (`hardware_inventory` Table)
- Managed globally by **`SUPER_ADMIN`** (representing manufactured batches shipped to customers) and assigned to a Tenant Site's **Unassigned Inventory**.
- **Sensor Pod Inventory Record:** `serial_number` (e.g., `BP-POD-0026`), `dev_eui` (`16-hex` IEEE OUI `AC1F09FFFE...`), `join_eui` (`16-hex`), `app_key` (`32-hex` AES-128 OTAA key), `status` (`unassigned | deployed | retired`).
- **Gateway Inventory Record:** `serial_number` (e.g., `BP-GW-0002`), `gateway_eui` (`16-hex` `AC1F09FFFE90...`), `model` (`RAK7289V2`), `status` (`unassigned | deployed`).

### 5.2 "Add Trash Can" Real-World Pairing & Calibration Flow (`SITE_ADMIN` / `SUPER_ADMIN`)
1. **Location:** Click directly on the map (auto-fills `lat, lng`).
2. **Pair LoRaWAN Sensor Pod (2 Commercial Modes):**
   - **Mode A — Select from Site Unassigned Pod Inventory / Claim Serial:** Dropdown of pre-shipped pods (e.g., `BP-POD-0026 — DevEUI: AC1F09FFFE081026`).
   - **Mode B — Manual LoRaWAN OTAA Registration:** Enter `16-hex DevEUI` + `32-hex AppKey` directly *(includes a 1-click **"Generate Virtual RAK3172 Pod"** helper for instant testing)*.
3. **Trash Can Display Name:** Optional custom name (`EN / TH`); **if left blank, automatically defaults to the Pod Serial Number** (e.g., `BP-POD-0026`).
4. **Physical Bin Size & Ultrasonic Height Calibration:**
   - Standard presets auto-populate capacity (`L`) and interior lid-to-floor height (`cm`) used in $\text{fill\%} = \frac{H_{\text{bin}} - d}{H_{\text{bin}} - 3\text{cm}}$:
     - `120L Wheelie Bin` → `85 cm` (`850 mm`)
     - `240L Standard Bin` → `98 cm` (`980 mm`)
     - `660L Dumpster` → `115 cm` (`1,150 mm`)
     - `1,100L Municipal Container` → `128 cm` (`1,280 mm`)
     - `Custom Dimensions` → manual `Liters` & `Height (cm)`
5. **Zone Profile:** `Canteen / Food`, `Academic / Office`, `Dormitory`, `Fresh Market`, `Residential`, or `Park / Walkway`.

### 5.3 "Add LoRaWAN Gateway" Onboarding Flow (`SITE_ADMIN` / `SUPER_ADMIN`)
1. **Location:** Click rooftop/pole position on the map.
2. **Pair Gateway Hardware:** Select from Site Unassigned Gateway Inventory (e.g., `BP-GW-0002`) OR enter `16-hex Gateway EUI` (`AC1F09FFFE90...`). Name defaults to Gateway Serial if left blank.
3. **Backhaul & Mounting Parameters:**
   - **Backhaul Type:** `Ethernet PoE LAN` or `4G LTE Cellular` (gateways dial outbound MQTT/TLS to Cloud—no static IP required).
   - **Mounting Roof/Pole Height (`m`):** e.g., `25 m` (improves path-loss clearance bonus in RF model).
   - **RF Propagation Profile:** `Campus / Suburban (n = 2.9)`, `Dense Urban (n = 3.3)`, or `Open / Village (n = 2.6)` — immediately renders live `SF7–SF8`, `SF9–SF10`, and `SF11–SF12` coverage rings on the map!
