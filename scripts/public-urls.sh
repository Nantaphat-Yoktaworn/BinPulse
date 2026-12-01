#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

ACTION="${1:-status}"

extract_url() {
  local container="$1"
  docker logs "$container" 2>&1 | grep -oE 'https://[a-zA-Z0-9-]+\.trycloudflare\.com' | tail -n 1 || true
}

case "$ACTION" in
  start)
    docker compose up -d binpulse-tunnel-dashboard binpulse-tunnel-collector
    echo "Waiting for Cloudflare Quick Tunnels to register..."
    sleep 6
    "$0" status
    ;;
  stop)
    docker compose stop binpulse-tunnel-dashboard binpulse-tunnel-collector
    echo "Public Cloudflare tunnels stopped (LAN/Tailscale access remains active)."
    ;;
  status|*)
    DASH_URL="$(extract_url binpulse-tunnel-dashboard)"
    PWA_URL="$(extract_url binpulse-tunnel-collector)"
    echo "=== BinPulse Public Cloudflare HTTPS Links ==="
    echo "  1. SaaS Dashboard Portal : ${DASH_URL:-'(starting or stopped — run ./scripts/public-urls.sh start)'}"
    echo "  2. Collector Mobile PWA  : ${PWA_URL:-'(starting or stopped — run ./scripts/public-urls.sh start)'}"
    ;;
esac
