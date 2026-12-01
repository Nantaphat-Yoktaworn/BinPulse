# Agent Instructions (BinPulse — CE452 Final Project)

Before modifying any code, Docker configuration, or UI components in this repository, **read [`HANDOFF.md`](./HANDOFF.md) first**—especially **Section 3 (Important Product Decisions & Guardrails)** and **Section 4 (Monorepo Architecture & File Map)**.

Key invariants to maintain:
- Always keep the project containerized (`Dockerfile` + `docker-compose.yml`) and verify changes with `npm test`, `npm run build`, and `node scripts/verify-e2e.mjs`.
- Do **not** re-introduce background auto-fill simulation, city-scale default seeds, currency/money (`฿`/`THB`) savings UI, map style switchers, or dynamic `className` props on Leaflet `ref` container `<div>`s.
