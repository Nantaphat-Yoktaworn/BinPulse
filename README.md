# BinPulse — LoRaWAN Smart Waste Sensing & Predictive Collection Cloud

> **CE452 — Cloud and Sensor Network (Final Project)**  
> Scalable Wireless Sensor Network (AS923 LoRaWAN) + Time-Series Cloud Forecasting + Dynamic Street Route Optimization (OSRM + Nearest Neighbor + 2-opt + Multi-Trip CVRP).

---

## Architecture & Specification Index

| Document | Description |
|---|---|
| [`docs/01-SYSTEM-ARCHITECTURE.md`](./docs/01-SYSTEM-ARCHITECTURE.md) | Master product strategy, CE452 rubric mapping, end-to-end LoRaWAN → MQTT → TimescaleDB → WebSocket architecture, multi-site data schema, modular UI views, and Docker deployment blueprint |
| [`docs/02-WSN-HARDWARE-AND-BOM.md`](./docs/02-WSN-HARDWARE-AND-BOM.md) | Commercial sensor pod design (`RAK3172 STM32WLE5CC` + `DFRobot A02YYUW IP67` + `ER26500 Li-SOCl2`), Thailand NBTC `TS 1033-2560` (`AS923`) compliance, `10-byte` binary payload codec, RF link budget (`SF7–SF12`), `5+ year` battery proof, and itemized **BOM tables** |
| [`docs/03-CLOUD-ANALYTICS-ROUTING-AND-SIMULATOR.md`](./docs/03-CLOUD-ANALYTICS-ROUTING-AND-SIMULATOR.md) | Hybrid Diurnal + EWMA Time-to-Full forecasting, shift-window stop selection, OSRM + 2-opt/CVRP routing engine, executive ROI metrics (`km`, `time`, `THB`, `CO₂`), and multi-site LoRaWAN simulator (**BU Rangsit Campus** & **Rangsit/Khlong Luang Municipality**) |
| [`docs/04-MULTI-TENANT-RBAC-AND-MOBILE-PWA.md`](./docs/04-MULTI-TENANT-RBAC-AND-MOBILE-PWA.md) | 4-tier SaaS RBAC (`SUPER_ADMIN`, `SITE_ADMIN`, `SITE_OPERATOR`, `COLLECTOR`), separated Web Portal (`:4520`) vs. Installable Collector Mobile PWA (`:4522`), full-screen map tap-to-collect UX, and live dual-synced Truck GPS tracking |
| [`Route.md`](./Route.md) | Baseline Thai-language daily waste collection route & state-machine specification (`เส้นทางการเก็บประจำวัน`) |

---

## Key Capabilities

- **Zero-SIM Wireless Sensor Network:** Pure **LoRaWAN (`AS923-1` / `920–925 MHz`)** scaling from **1 rooftop gateway** on a university campus or village to a **multi-gateway municipal network** via ChirpStack & MQTT.
- **Commercial `5+ Year` Lid Pod:** Waterproof `IP67` ultrasonic ranging (`3 cm` blind zone, 5-burst median filter), internal thermal fire-anomaly detection (`>60°C`), nano-Iq power gating, and `0.43 mAh/day` power budget.
- **Predictive Shift Routing:** Forecasts exact *Time-to-Full* per bin and schedules routes across both **currently full (`≥80%`)** and **soon-to-overflow** bins within the selected shift window.
- **Modular Multi-Site SaaS:** Bilingual (`EN / TH`) command center + mobile driver view with click-on-map provisioning for **Sites, Trash Cans, LoRaWAN Gateways (with live `SF7–SF12` RF coverage rings), and Trucks**.
