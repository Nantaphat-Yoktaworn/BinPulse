#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
echo "Starting BinPulse Cloud & LoRaWAN Simulator Stack..."
docker compose up -d --build
echo ""
echo "BinPulse is live!"
echo "  • SaaS Management Portal (:4520): http://localhost:4520"
echo "  • Collector Mobile PWA   (:4522): http://localhost:4522"
