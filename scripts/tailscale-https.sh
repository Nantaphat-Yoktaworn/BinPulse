#!/usr/bin/env bash
# Enables Tailscale HTTPS reverse proxy for Collector Mobile PWA (:4522 -> https://<node>.ts.net:8443)
# so iOS Safari & Android Chrome allow real navigator.geolocation.watchPosition() outdoors!
set -euo pipefail
echo "Exposing Collector Mobile PWA (:4522) over Tailscale HTTPS on port 8443..."
sudo tailscale serve --bg --https=8443 http://127.0.0.1:4522
echo "Expose SaaS Management Portal (:4520) over Tailscale HTTPS on port 443..."
sudo tailscale serve --bg --https=443 http://127.0.0.1:4520
tailscale serve status
