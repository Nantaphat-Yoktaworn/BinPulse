# 02 — Wireless Sensor Network (WSN), Edge Hardware & Bill of Materials (BOM)

> **Project:** BinPulse — Smart Waste Sensing & Dynamic Collection Platform (CE452 Final Project)  
> **Scope:** Commercial-grade hardware specification, LoRaWAN AS923 protocol design, RF link budget, battery power budget, and itemized Bill of Materials (BOM) ready for pricing.

---

## 1. Real-World Hardware Design Philosophy

Many student smart-bin prototypes use exposed hobbyist parts (such as the non-waterproof `HC-SR04` ultrasonic module + Wi-Fi `ESP8266`) that fail within days in real outdoor waste bins due to rain condensation, methane/acidic vapor corrosion, `20 cm` ultrasonic blind zones, and 3-day battery drain.

**BinPulse** is engineered as a **sellable commercial IoT pod** mounted underneath the trash can lid:
- **Zero-SIM Recurring Cost:** Pure **LoRaWAN (AS923-1 / NBTC 920–925 MHz)** wireless network. A single gateway covers an entire university campus or village (`1.5–3.5 km` radius); adding gateways scales horizontally to town/city scale via **ChirpStack**.
- **Waterproof & Corrosion-Sealed (`IP67`):** Uses the sealed **DFRobot A02YYUW (`IP67`)** transducer with only a **`3 cm` blind zone** (critical when trash reaches the top of the bin).
- **No Solar Panel Required:** Trash cans sit inside canteens, under walkways, and beneath trees—and outer-lid solar panels invite vandalism and dirt buildup. A primary **3.6V `Li-SOCl2` industrial cell (`ER26500`, 8,500 mAh)** + ultra-low-sleep **`RAK3172` (`1.69 µA`)** delivers a **5+ year maintenance-free battery life** completely hidden inside the lid.
- **Lean BOM Cost:** Uses the MCU's built-in silicon temperature sensor (fire/smoldering cigarette rate-of-rise detection) and switched ADC voltage divider (battery health) plus firmware 5-burst echo filtering to reject false lid-open readings—keeping per-bin hardware cost minimal.

---

## 2. Smart Bin Sensor Pod — Block Diagram & Circuit Architecture

```mermaid
flowchart LR
    subgraph Power["Power & Pulse Buffer Stage"]
        BAT["ER26500 Li-SOCl2<br/>3.6V 8,500 mAh"] --> HLC["SPC1520 / 220µF Cap<br/>Pulse Buffer (TX Burst)"]
        HLC --> LDO["TPS7A0233 LDO<br/>3.3V Output (Iq = 25 nA)"]
        HLC --> VDIV["Switched High-Z Divider<br/>(2x 1MΩ + N-MOSFET)"]
    end

    subgraph Compute["MCU + LoRa Transceiver"]
        MCU["RAK3172 (STM32WLE5CC)<br/>Cortex-M4 + SX1262 LoRa<br/>Sleep: 1.69 µA"]
        TEMP["Internal Die Temp Sensor<br/>Fire / Heat Anomaly (>60°C)"]
        ANT["923 MHz Helical / PCB Antenna<br/>(2.0 dBi, Internal IP67)"]
        TEMP --- MCU
        MCU --> ANT
    end

    subgraph Sensing["Switched Sensing Stage (0 µA in Sleep)"]
        SW["TPS22918 Load Switch<br/>(GPIO Controlled)"]
        US["DFRobot A02YYUW<br/>IP67 Ultrasonic (UART 9600)<br/>Range: 3–450 cm"]
        SW --> US
    end

    LDO -->|"3.3V Always-On"| MCU
    LDO --> SW
    MCU -->|"GPIO Enable"| SW
    US -->|"UART TX (4-byte frame)"| MCU
    VDIV -->|"ADC_IN"| MCU
```

### Critical Hardware Engineering Details (Why This Works in Production)
1. **Protecting the `3.6V` MCU Rail & Absorbing TX Pulses:**  
   A fresh `ER26500` `Li-SOCl2` cell has an open-circuit voltage of `3.66–3.70 V` (right at the `3.6 V` limit of `RAK3172`) and develops passivation impedance over months of low-current sleep. Pairing a **`TPS7A0233` (`3.3V` nano-Iq LDO, `25 nA` quiescent)** with a **`SPC1520` hybrid layer capacitor (or `220 µF` low-leakage tantalum capacitor)** regulates voltage safely to `3.3 V` while supplying instantaneous `45–87 mA` LoRa TX bursts without brownout resets.
2. **Zero-Leakage Sensor Power Gating:**  
   The `A02YYUW` ultrasonic sensor draws `≤ 5 mA` in idle standby and `≤ 8 mA` while ranging. Switching its `VCC` rail via a **`TPS22918` load switch** (controlled by an `STM32WLE5` GPIO pin) drops sensor current during deep sleep to **`< 0.1 µA`**.
3. **5-Burst Median Filter (Anti-False-Reading Firmware):**  
   On wake-up, the node powers `A02YYUW` (`150 ms` warm-up), reads **5 UART frames** (`0xFF, DATA_H, DATA_L, SUM`) spaced `150 ms` apart, and computes the **median** (`d_med`) and **spread** (`d_max - d_min`).
   - If `d_spread > 250 mm` (e.g., a user is actively opening the lid or dropping a bag in), the node sleeps `10 seconds` and re-samples once before transmitting.
4. **Distance-to-Fill Formula:**  
   Given bin interior height $H_{\text{bin}}$ (configured per bin model, e.g., `950 mm` for a `240L` bin) and `A02YYUW` blind zone $D_{\text{blind}} = 30\text{ mm}$:
   $$\text{fillLevel (\%)} = \text{clamp}\!\left(\text{round}\!\left(\frac{H_{\text{bin}} - d_{\text{med}}}{H_{\text{bin}} - D_{\text{blind}}} \times 100\right),\, 0,\, 100\right)$$

---

## 3. LoRaWAN Protocol, Thailand NBTC Compliance & Payload Codec

### 3.1 Regulatory Compliance in Thailand (`NBTC TS 1033-2560`)
- **Frequency Band:** `920.0 – 925.0 MHz` unlicensed Short-Range Device (SRD) ISM band (**LoRaWAN AS923-1 / Thailand channel plan**, default OTAA join on `923.20 MHz` & `923.40 MHz`).
- **Transmit Power & Licensing:** Configured to **`+14 dBm` (`25 mW`)** conducted TX power (`≤ 50 mW EIRP` with `2 dBi` antenna). Under **NBTC TS 1033-2560**, devices `≤ 50 mW EIRP` qualify for **Supplier's Declaration of Conformity (SDoC)** without per-site spectrum licensing fees, operating within the `≤ 1%` hourly duty cycle and `≤ 400 ms` channel dwell-time rule.
- **Device Class & Activation:** **LoRaWAN v1.0.3, Class A, OTAA** (Over-The-Air Activation with AES-128 `AppKey`, unique `DevEUI` per bin pod, Adaptive Data Rate **ADR** enabled across `SF7–SF10` / `SF12` emergency fallback).

### 3.2 Adaptive Edge Reporting Schedule
| Operating Condition | Wake & Uplink Interval | Purpose |
|---|---|---|
| Normal (`fillLevel < 75%`) | Every **30 minutes** (`48 msg/day`) | Baseline fill-velocity tracking & heartbeat |
| High Fill (`fillLevel ≥ 75%`) | Every **15 minutes** | High-resolution tracking near threshold |
| Fire / Thermal Anomaly (`Temp ≥ 60°C` or `+10°C / 5 min` check) | **Immediate Confirmed Uplink** | Emergency fire / smoldering cigarette alarm |
| Rapid Emptying (`fillLevel` drops from `≥ 50%` to `≤ 10%`) | **Next Wake Flag (`COLLECTION_DETECTED`)** | Automatic verification when truck empties bin |

### 3.3 Compact 10-Byte Binary Uplink Payload (`FPort = 10`)
Sending JSON over LoRa wastes airtime and battery. BinPulse encodes every uplink into **10 bytes** (`23 bytes` total LoRaWAN PHY frame → **`61.7 ms` Time-on-Air at `SF7`**, **`205.8 ms` at `SF9`**):

| Byte Offset | Field | Type | Resolution / Encoding | Example |
|---|---|---|---|---|
| `0` | `header` | `uint8` | `bits[7:4]` = MsgType (`0`: Periodic, `1`: FireAlert, `2`: OverflowAlert, `3`: Emptied); `bits[3:0]` = Flags (`bit0`: LowBat, `bit1`: UnstableEcho, `bit2`: HighTemp, `bit3`: RapidDrop) | `0x00` (Normal) |
| `1` | `fill_pct` | `uint8` | `0–100` (`%`) | `84` (`0x54`) |
| `2..3` | `distance_mm` | `uint16 BE` | `30–4500` (`mm` median ultrasonic distance) | `180` (`0x00B4`) |
| `4..5` | `temp_c_x10` | `int16 BE` | Signed `0.1 °C` (`-400` to `+1250`) | `342` (`34.2 °C`) |
| `6..7` | `vbat_mv` | `uint16 BE` | `2000–3700` (`mV` battery under load) | `3580` (`3.58 V`) |
| `8..9` | `echo_spread_mm` | `uint16 BE` | `d_max - d_min` across 5 bursts (`mm`, sensor diagnostics) | `12` (`12 mm`) |

**ChirpStack MQTT Event Topic Published to Cloud:**  
`application/{site_id}/device/{dev_eui}/event/up` — includes decoded JSON `object`, raw `data` (Base64/Hex), `txInfo` (`frequency`, `dr` / Spreading Factor), and `rxInfo[]` (list of all receiving LoRaWAN Gateways with per-gateway `rssi`, `snr`, and coordinates).

---

## 4. RF Link Budget & Gateway Coverage Model

Used both for physical site planning and **live visual RF coverage rings** on the BinPulse Map when adding/moving LoRaWAN Gateways:

### 4.1 Link Budget Parameters (`923 MHz`)
- **Node TX Power ($P_{\text{TX}}$):** `+14.0 dBm`
- **Node Antenna Gain ($G_{\text{TX}}$):** `+2.0 dBi` (internal helical/PCB antenna)
- **Bin Lid / Enclosure Loss ($L_{\text{lid}}$):** `-6.0 dB` (HDPE plastic lid + moisture margin)
- **Gateway Antenna Gain ($G_{\text{RX}}$ — `RAK7289V2`):** `+5.8 dBi` fiberglass omni (`-0.8 dB` coaxial/arrestor loss = **`+5.0 dB` net**)
- **Effective System Gain Offset:** $+14 + 2 - 6 + 5 = \mathbf{+15.0\text{ dBm}}$ before path loss.

### 4.2 Log-Distance Path Loss Equation (Implemented in Simulator & Map)
$$PL(d) = 31.7 + 10 \cdot n \cdot \log_{10}(d_{\text{meters}}) + X_\sigma \quad [\text{dB at } 923\text{ MHz}]$$
$$\text{RSSI}(d) = 15.0 - PL(d) \quad [\text{dBm}]$$

| Environment Profile | Path-Loss Exponent ($n$) | Inner Ring (`SF7–SF8`, `RSSI ≥ -112 dBm`) | Mid Ring (`SF9–SF10`, `RSSI ≥ -120 dBm`) | Max Edge Ring (`SF11–SF12`, `RSSI ≥ -129 dBm`, `10 dB` fade margin over `-139 dBm`) |
|---|---|---|---|---|
| **Open / Rural Village** | `2.6` | `0 – 1.8 km` | `1.8 – 3.6 km` | `3.6 – 6.5 km` |
| **Campus / Suburban** *(BU Rangsit)* | `2.9` | `0 – 0.95 km` | `0.95 – 1.8 km` | `1.8 – 3.4 km` |
| **Dense Urban / Town** *(Rangsit Market)* | `3.3` | `0 – 0.45 km` | `0.45 – 0.85 km` | `0.85 – 1.5 km` |

> **Scaling Proof:**  
> - **Bangkok University Rangsit Campus** spans `~1.3 km × 0.5 km` (`~0.65 km²`). **A single `RAK7289V2` gateway** mounted on the central **Building B4 (Engineering) / Diamond Complex roof (`25 m` elevation)** covers **100% of campus bins at `SF7–SF9`**.  
> - **Rangsit / Khlong Luang Municipality** (`~25–40 km²` urban/suburban mix) scales seamlessly by mounting **4 `RAK7289V2` gateways** on municipal buildings/water towers connected over Ethernet/4G to the same central **ChirpStack + Cloud** instance.

---

## 5. Node Power Budget & Battery Life Proof

Calculated for **48 periodic uplinks/day** (every `30 min` at conservative `SF9`, `ToA = 205.8 ms`):

| Operating Phase | Current Draw ($I$) | Duration per Cycle ($t$) | Charge per Cycle | Daily Charge (`48 cycles`) |
|---|---|---|---|---|
| **1. Deep Sleep (`Stop2` + LDO + Cap leakage)** | `3.32 µA` (`0.00332 mA`) | `1,798.69 s` | `5.97 mA·s` | **`0.080 mAh / day`** |
| **2. Ultrasonic Wake & 5-Burst Ranging** (`A02YYUW` + `STM32WL` active) | `12.80 mA` | `0.90 s` | `11.52 mA·s` | **`0.154 mAh / day`** |
| **3. LoRaWAN TX (`+14 dBm` to `+20 dBm` conservative peak, `SF9`)** | `65.00 mA` (avg) | `0.21 s` | `13.65 mA·s` | **`0.182 mAh / day`** |
| **4. Class A RX1/RX2 Symbol Check + ADR MAC** | `5.22 mA` | `0.20 s` | `1.04 mA·s` | **`0.014 mAh / day`** |
| **Total Consumption** | — | **`1,800.00 s`** | **`32.18 mA·s`** | **`0.430 mAh / day` (`157 mAh / yr`)** |

- **Battery Nominal Capacity (`ER26500` C-Cell `Li-SOCl2`):** `8,500 mAh`
- **Derated Usable Capacity** (`25%` derating for `1%/yr` self-discharge at `32–38°C` Thai outdoor climate + cutoff margin): **`6,375 mAh`**
- **Calculated Electrical Runtime:** $6,375\text{ mAh} \div 157\text{ mAh/yr} \approx \mathbf{40.6\text{ years}}$ (chemically bounded by `Li-SOCl2` **7–10 year** shelf life).
- **Commercial Guarantee:** Even with frequent `15-min` peak-hour reporting and `SF10` retries (`~350 mAh/yr`), the node easily exceeds a **5–7 Year Maintenance-Free Battery SLA** (and allows a lower-cost `ER18505` AA `4,000 mAh` SKU for budget tenders!).

---

## 6. Bill of Materials (BOM) — Ready for Pricing

> *Note: `Unit Price (THB)` and `Extended Price (THB)` columns are intentionally left blank (`____`) for local supplier quotes (e.g., Cytron Thailand, ArduinoAll, ThaiEasyElec, Mouser/DigiKey Thailand, RAKwireless Distributor).*

### 6.1 Per-Unit BOM — Smart Bin Sensor Pod (`1 Trash Can Node`)

| Item # | Category | Component / Part Number | Key Specification | Qty | Unit Price (THB) | Extended Price (THB) | Supplier / Notes |
|---|---|---|---|---:|---:|---:|---|
| `N-01` | MCU + LoRa SoC | **RAKwireless RAK3172(H)** | `STM32WLE5CCU6` + `SX1262`, AS923 (`920–925 MHz`), `1.69 µA` sleep | 1 | `____` | `____` | High-freq `(H)` variant for AS923 |
| `N-02` | Fill Sensor | **DFRobot SEN0311 (`A02YYUW`)** | Waterproof `IP67` Ultrasonic, `3.3–5V`, UART `9600`, `3–450 cm` | 1 | `____` | `____` | Dual-probe sealed face |
| `N-03` | Antenna | **923 MHz Internal Helical / FPC Antenna** | `915/923 MHz`, `2.0 dBi`, IPEX/u.FL or solder pad | 1 | `____` | `____` | Mounted inside ABS lid pod |
| `N-04` | Battery | **EVE `ER26500` `3.6V` `Li-SOCl2` Battery** | C-size primary cell, `8,500 mAh`, `-55°C to +85°C` | 1 | `____` | `____` | Optional cost-down: `ER18505` (`4,000 mAh`) |
| `N-05` | Pulse Buffer | **Hybrid Layer Capacitor `SPC1520` (or `220µF` Tantalum)** | `3.9V / 4V`, absorbs LoRa TX current bursts | 1 | `____` | `____` | soldered in parallel with battery |
| `N-06` | Power Reg + Switch | **TI `TPS7A0233` LDO + `TPS22918` Load Switch + Passives** | `3.3V` (`25 nA` Iq), Sensor high-side switch + `2× 1MΩ` ADC divider | 1 set | `____` | `____` | Custom 2-layer carrier PCB (`45×60 mm`) |
| `N-07` | PCB + Holder | **2-Layer FR4 Carrier PCB + C-Cell Clips** | Conformal-coated (`acrylic`) against humidity | 1 | `____` | `____` | JLCPCB / local PCB fab |
| `N-08` | Enclosure | **Polycarbonate / ABS `IP67` Enclosure (`115×65×40 mm`)** | CNC/drilled transducer ports + EPDM O-ring + stainless lid bolts | 1 | `____` | `____` | Mounted to inner center of bin lid |
| **—** | **SUBTOTAL** | **Cost per Smart Bin Sensor Pod** | — | **1 Pod** | — | **`____ THB`** | — |

---

### 6.2 Infrastructure BOM — LoRaWAN Gateway Station (`Per Coverage Zone`)

| Item # | Category | Component / Part Number | Key Specification | Qty | Unit Price (THB) | Extended Price (THB) | Supplier / Notes |
|---|---|---|---|---:|---:|---:|---|
| `G-01` | Outdoor Gateway | **RAK7289V2 WisGate Edge Pro (AS923)** | `IP67` Outdoor 8-Ch (`SX1303`), `-141 dBm`, Built-in ChirpStack/MQTT, PoE + LTE slot | 1 | `____` | `____` | Starter indoor-roof option: `RAK7268V2` |
| `G-02` | Omni Antenna | **923 MHz Fiberglass Omni Antenna (`5.8 dBi`)** | Outdoor UV-resistant, N-Type connector + mounting bracket | 1 | `____` | `____` | Roof pole mount (`15–30 m` height) |
| `G-03` | Surge Protection | **RF Coaxial Lightning Arrestor (`DC–3 GHz`) + Ground Wire** | N-Male to N-Female gas discharge surge protector | 1 | `____` | `____` | Mandatory for rooftop pole |
| `G-04` | Power & Backhaul | **Outdoor Shielded Cat6 Cable (`30 m`) + Gigabit PoE Injector** | `802.3at` PoE (included with RAK7289V2) + weatherproof gland | 1 set | `____` | `____` | Optional 4G SIM only if no building LAN |
| **—** | **SUBTOTAL** | **Cost per Rooftop LoRaWAN Gateway Station** | — | **1 Site** | — | **`____ THB`** | — |

---

### 6.3 Deployment Rollout BOM — Scaling Comparison (`Campus Starter` vs. `Municipality Scale`)

| Deployment Tier | Smart Bin Pods (`Qty`) | LoRaWAN Gateways (`Qty`) | Cloud Hosting (`vCPU / RAM`) | Hardware CAPEX (`THB`) | Monthly Connectivity OPEX (`THB`) |
|---|---:|---:|---|---:|---:|
| **Tier 1: University / Small Village** *(e.g., BU Rangsit Campus)* | `25` pods | `1` gateway (Campus LAN backhaul) | `2 vCPU / 4 GB RAM` Docker VM (or existing campus server) | `25 × [Pod] + 1 × [GW] = ____` | **`0 THB` SIM fee** (uses campus LAN) |
| **Tier 2: Town / Sub-district** *(e.g., Rangsit / Khlong Luang)* | `100` pods | `4` gateways (Municipal fiber / 4G backhaul) | `4 vCPU / 8 GB RAM` Cloud VM (`TimescaleDB + Backend`) | `100 × [Pod] + 4 × [GW] = ____` | `0 THB` per-bin SIM (only gateway internet) |
| **Tier 3: Full City Rollout** | `1,000+` pods | `12–15` gateways | Clustered Cloud + Managed TimescaleDB | `1,000 × [Pod] + 15 × [GW] = ____` | Saves `~180,000–600,000 THB/yr` vs cellular SIMs |
