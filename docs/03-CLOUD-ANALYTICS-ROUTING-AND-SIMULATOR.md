# 03 — Cloud Forecasting, Dynamic Routing (TSP/CVRP) & LoRaWAN Simulator Spec

> **Project:** BinPulse — Smart Waste Sensing & Dynamic Collection Platform (CE452 Final Project)  
> **Scope:** Mathematical & algorithmic specifications for Time-to-Full forecasting, shift-window route optimization (extending [Route.md](../Route.md)), business ROI analytics, and the multi-site LoRaWAN WSN simulator.

---

## 1. Cloud Intelligence: Time-Aware Fill-Rate Forecasting ("When Will It Be Full?")

### 1.1 Why Static Thresholds Fail in Real Operations
A naive rule (`collect if fillLevel >= 80%`) fails whenever a bin has bursty human traffic:
- At **08:00 AM**, a **BU Main Canteen** bin is at **`66%`** → skipped by the morning truck.
- Between **11:30 AM and 1:00 PM**, lunch rush adds **`+42%`** → the bin overflows onto the walkway at **12:40 PM**, forcing an expensive emergency janitor trip.

### 1.2 Hybrid Diurnal + Real-Time Velocity Model
Stored in **TimescaleDB**, every bin $b$ maintains:
1. **Historical Diurnal Profile $P_b(d, h)$ (`% / hr`):** Average positive fill-rate observed for day-of-week $d \in \{0..6\}$ and hour-of-day $h \in \{0..23\}$ over the past 14–30 days (bootstrapped from its `zone_type` profile—`canteen`, `academic`, `dorm`, `market`, `residential`, `park`—for newly added bins!).
2. **Short-Term Real-Time Slope $V_{\text{recent}, b}$ (`% / hr`):** Computed via Exponentially Weighted Moving Average (EWMA) over the last 3–6 sensor uplinks (ignoring negative drops caused by collection events):
   $$V_{\text{recent}, b} = \text{EWMA}\!\left(\frac{\Delta \text{fill}}{\Delta t_{\text{hours}}}\right)$$
3. **Blended Forward Simulation (Step-by-Step Hourly Integration):**  
   Starting from current fill $F_0 = \text{fillLevel}(t_0)$ at current timestamp $t_0$, for each future hour step $k = 0, 1, \dots, 72$:
   $$\hat{v}_b(k) = w_k \cdot V_{\text{recent}, b} + (1 - w_k) \cdot P_b\big(d(t_0 + k),\; h(t_0 + k)\big), \quad \text{where } w_k = 0.45 \times 0.8^k$$
   $$F_{k+1} = \min\big(100,\; F_k + \hat{v}_b(k)\big)$$
   - Near-term hours ($k = 0..2$) respect live anomalies (e.g., an unexpected campus event filling a bin right now), while hours further ahead ($k \ge 4$) smoothly follow the day/hour rhythm (e.g., overnight quiet hours `00:00–06:00` add `~0%`, lunch `11:00–13:00` spikes!).

### 1.3 Forecasting Outputs Exposed to UI & Route Planner
| Computed Metric | Meaning | UI / Routing Use |
|---|---|---|
| `estFullAt` (ISO Timestamp) | First interpolated timestamp when $F(t) \ge \text{FULL\_THRESHOLD}$ (`80%`) | Badge: `"Full in ~3.5 hrs (12:30)"` |
| `estOverflowAt` (ISO Timestamp) | First interpolated timestamp when $F(t) \ge 100\%$ | Red risk badge if `< 6 hrs` |
| `predictedFillAt(t + W)` (`%`) | Expected fill `%` at the end of shift window $W$ (`+6h`, `+12h`, `+24h`) | Shift-Window Route Selection |
| `currentFillRatePerHr` (`%/hr`) | Current blended velocity | Trend sparkline & velocity indicator |

---

## 2. Dynamic Route Optimization Engine (Upgrading [Route.md](../Route.md))

Our routing engine preserves **100% compatibility** with all data concepts, state transitions (`IDLE → ACTIVE → SUMMARY`), and edge/test cases (`T1–T10`) in [Route.md](../Route.md), while adding three commercial upgrades:

```mermaid
flowchart TD
    A["Dispatcher clicks 'Calculate Route'<br/>(Selects Shift Window W & Truck(s))"] --> B["1. Smart Stop Selection<br/>fillNow ≥ 80% OR predFill(now + W) ≥ 85%"]
    B -->|0 stops| ERR["Return NO_FULL_BINS Notice"]
    B -->|≥ 1 stops| C["2. Capacity Check (CVRP)<br/>Σ estWasteLiters vs Truck Capacity"]
    C -->|Fits 1 Trip| D["Single Trip Cluster"]
    C -->|Exceeds 1 Trip| E["Angular Sweep / Greedy Partition<br/>into Trip 1, Trip 2, ... (≤ 90% cap)"]
    D --> F["3. Distance Matrix per Trip<br/>OSRM /table API (Fallback: Haversine × 1.3)"]
    E --> F
    F --> G["4. TSP Optimization per Trip<br/>Nearest Neighbor + 2-opt Uncrossing"]
    G --> H["5. Street Geometry & ROI Calc<br/>OSRM /route Polyline + Compare vs Fixed All-Bin Tour"]
```

### 2.1 Shift-Window Stop Selection (`selectCandidateBins`)
```ts
function selectCandidateBins(bins: Bin[], options: {
  fullThreshold: number;          // default 80%
  shiftWindowHours: number;       // 0 (Now only), 6, 12, or 24 hours
  overflowGuardPct: number;       // default 85% by end of shift window
}): CandidateStop[] {
  return bins
    .filter(b => b.isActive)
    .filter(b =>
      b.fillLevel >= options.fullThreshold ||
      (options.shiftWindowHours > 0 &&
       predictFillAt(b, options.shiftWindowHours) >= options.overflowGuardPct)
    );
}
```
Each stop records `selectionReason: 'FULL_NOW' | 'PREDICTED_OVERFLOW'` so the dispatcher sees *why* a `67%` canteen bin was included on the morning truck!

### 2.2 Multi-Trip Truck Capacity Splitting (`CVRP`)
- Expected waste volume at stop $i$:
  $$\text{estLiters}_i = \frac{\text{fillLevel}_i}{100} \times \text{binCapacityL}_i$$
- Each site configures 1 or more **Trucks** (e.g., *BU EV Utility Cart — `1,200 L`*, *Municipal Mini Compactor — `6,000 L`*).
- If $\sum \text{estLiters}_i > 0.90 \times \text{truck.capacityL}$, stops are sorted by polar angle $\theta_i = \text{atan2}(\text{lat}_i - \text{depot.lat}, \text{lng}_i - \text{depot.lng})$ around the depot (**Sweep Heuristic**) and packed into sequential trips (`Trip 1`, `Trip 2`, ...) returning to the depot to unload between trips (or assigned across multiple active trucks).

### 2.3 OSRM Real Street Routing + Automatic Offline Fallback
- **Primary Mode (`OSRM`):** Calls `GET /table/v1/driving/{coords}?annotations=distance,duration` to build the real street road-network matrix (handling one-way roads, U-turns on Phahonyothin Rd!, and campus gates), optimizes stop order via **Nearest Neighbor + 2-opt**, then calls `GET /route/v1/driving/{ordered_coords}?overview=full&geometries=geojson` to render smooth street-following polylines on Leaflet.
- **Resilient Offline Fallback:** If OSRM is unreachable or times out (`> 2,500 ms`), the engine transparently switches to [Route.md](../Route.md)'s `haversineKm(a, b) × ROAD_FACTOR (1.3)` and straight/interpolated segments, marking `routingSource: 'haversine_fallback'`.

### 2.4 Business ROI & Sustainability Metrics (Calculated on Every Route!)
To prove business value to university executives and mayors, every route compares **BinPulse Smart Route** ($S$ stops) against the **Baseline Fixed Daily Tour** (visiting all $N$ active bins in the site via optimal TSP):

| KPI | Formula | Default Unit Assumption (Editable per Site/Truck) |
|---|---|---|
| **Stops Eliminated** | $N_{\text{all}} - S_{\text{smart}}$ | Fewer unnecessary stops |
| **Distance Saved (`km`)** | $D_{\text{fixed}} - D_{\text{smart}}$ | Real street `km` |
| **Collection Time Saved (`min`)** | $(T_{\text{drive,fixed}} - T_{\text{drive,smart}}) + (N_{\text{all}} - S_{\text{smart}}) \times t_{\text{service}}$ | $t_{\text{service}} = 2.5\text{ min/bin}$ loading time |
| **Fuel / Energy Cost Saved (`THB`)** | $(D_{\text{fixed}} - D_{\text{smart}}) \times C_{\text{km}}$ | `4.50 THB/km` (Diesel truck) / `0.90 THB/km` (Campus EV) |
| **$\text{CO}_2$ Emissions Avoided (`kg`)** | $(D_{\text{fixed}} - D_{\text{smart}}) \times E_{\text{km}}$ | `0.27 kg CO₂/km` (Light truck) / `0.65 kg CO₂/km` (Compactor) |

---

## 3. Multi-Site LoRaWAN Sensor Network Simulator Specification

Because CE452 grades **Cloud & Sensor Network** integration, the simulator is **not** a dummy database loop—it is a standalone microservice (`simulator`) that emulates virtual `RAK3172` LoRaWAN nodes + `RAK7289V2` gateways and publishes real binary-encoded + ChirpStack-formatted packets over TCP `1883` to **Eclipse Mosquitto MQTT**.

### 3.1 Realistic Sensor & RF Simulation Loop
On each virtual tick:
1. **Zone-Based Waste Generation:** Each bin increments fill level according to its `zone_type` diurnal curve + Poisson random bag tosses (`+1%` to `+8%`), plus ambient temperature curve (`27°C` night → `36–39°C` afternoon sun).
2. **Ultrasonic Conversion:** Converts simulated fill back into raw `mm` distance ($d = H_{\text{bin}} - \text{fill} \times (H_{\text{bin}} - 30)/100 + \epsilon_{\text{noise}}$) and packs the **exact 10-byte binary frame** (`FPort = 10`).
3. **Multi-Gateway RF Link Calculation:** For every active **LoRaWAN Gateway** in the bin's site:
   - Computes 3D distance $d$ from bin to gateway.
   - Applies Log-Distance Path Loss ($PL(d) = 31.7 + 10 n \log_{10}(d) + \mathcal{N}(0, 2.5)$) to obtain `RSSI` and `SNR`.
   - **ADR Spreading Factor Assignment:** Assigns `SF7` (`RSSI ≥ -108`), `SF8` (`≥ -113`), `SF9` (`≥ -118`), `SF10` (`≥ -122`), `SF11` (`≥ -126`), `SF12` (`≥ -129`).
   - **Dead-Zone / Packet Drop Simulation:** If a bin has **zero** gateways with `RSSI ≥ -129 dBm`, the packet is dropped! After 2 missed intervals, the Cloud marks the node **`UNREACHABLE / NO GATEWAY COVERAGE`**—and placing a new LoRaWAN Gateway nearby on the map immediately restores `rxInfo` reception on the next uplink!
4. **Battery Drain:** Decrements `vbat_mv` slightly faster on `SF12` nodes than `SF7` nodes (demonstrating why gateway placement saves node battery life!).

### 3.2 Interactive "God-Mode" Demo Controls (In Dashboard Drawer)
- **Simulation Clock Speed:** `Paused` | `1× Real-time` | `60× (1 min = 1 hr)` | `360× (10 sec = 1 hr)`
- **Instant Time Jump Buttons:** `+1 Hour` | `+4 Hours (Trigger Peak)` | `+12 Hours` | `Reset All Bins`
- **One-Click Scenario Injectors:**
  - `🍱 Trigger Canteen Lunch Rush` (spikes canteen/market bins by `+35–50%` over 15s)
  - `🔥 Inject Bin Fire (>68°C)` on a selected/random bin → fires immediate `MsgType=1 (FireAlert)` MQTT uplink → triggers Dashboard Siren Toast + Critical Incident + Discord/HTTP Webhook!
  - `🔋 Simulate Low Battery (3.12V)` on a node
  - `📡 Toggle Gateway Outage` (disable 1 gateway in Rangsit City to watch neighboring gateways seamlessly pick up overlapping bins via LoRaWAN spatial diversity!)

---

## 4. Pre-Seeded Multi-Site Demo Presets

In addition to letting users create **brand-new custom sites** anywhere on Earth, two realistic Thai sites come pre-seeded out of the box:

### Preset Site 1: Bangkok University — Rangsit Campus *(Starter Campus Scale)*
- **Center Coordinates:** `14.0395° N, 100.6154° E` (Phahonyothin Rd, Khlong Nueng, Khlong Luang)
- **Scale:** **25 Smart Bins** (`240L` & `120L`), **1 Rooftop LoRaWAN Gateway** (`GW-BU-01` atop Central Engineering / B4 Building, `n = 2.9` Campus profile covering full `1.3 km` campus), **1 Depot** (Campus Facilities Gate) + **1 Campus EV Collection Truck (`1,200 L`)**.
- **Zones Mapped:** Diamond Building (`BU Landmark`), Main Canteen, Cafeteria 2, School of Engineering, Surat Osathanugrah Library, Student Activity Center (SAC), Communication Arts Complex, Sports Complex, and Rangsit Pirom Walkway Gate.

### Preset Site 2: Rangsit — Khlong Luang Municipality *(Scaled-Up Town / City District)*
- **Bounding Area:** `13.988° N – 14.070° N`, `100.605° E – 100.655° E` (Future Park Rangsit → TU/BU Corridor → Khlong Luang Municipal Market)
- **Scale:** **100 Smart Bins** (`240L`, `660L`, `1,100L`), **4 Outdoor LoRaWAN Gateways** (`GW-RGS-SOUTH` near Future Park, `GW-RGS-CENTRAL` Khlong Nueng, `GW-RGS-NORTH` Khlong Song, `GW-RGS-EAST` Municipal Hall — demonstrating overlapping `rxInfo[]` multi-gateway deduplication!), **1 Municipal Depot** + **3 Rear-Loader Compactor Trucks (`5,000 L` each, multi-trip CVRP)**.
