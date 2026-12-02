import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import type {
  Bin,
  Gateway,
  LatLng,
  LiveTruckPosition,
  RoutePlan,
  Site,
} from '@binpulse/shared';
import { tr, type Lang } from '../i18n';

export type MapPlacementMode = 'none' | 'add_bin' | 'add_gateway' | 'move_depot' | 'move_bin';

interface Props {
  lang: Lang;
  site: Site;
  bins: Bin[];
  gateways: Gateway[];
  activeRoute: RoutePlan | null;
  truckPositions: LiveTruckPosition[];
  selectedBinId: string | null;
  canConfigSite: boolean;
  showRfCoverage: boolean;
  placementMode: MapPlacementMode;
  onSelectBin: (binId: string) => void;
  onMapPickLocation: (coords: LatLng) => void;
  onMoveBin: (binId: string, coords: LatLng) => void;
}

const TRIP_COLORS = ['#059669', '#7c3aed', '#d97706', '#0284c7', '#db2777'];

export const InteractiveMap: React.FC<Props> = ({
  lang,
  site,
  bins,
  gateways,
  activeRoute,
  truckPositions,
  selectedBinId,
  canConfigSite,
  showRfCoverage,
  placementMode,
  onSelectBin,
  onMapPickLocation,
  onMoveBin,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const rfLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const truckLayerRef = useRef<L.LayerGroup | null>(null);
  const lastSiteIdRef = useRef<string | null>(null);

  const placementRef = useRef(placementMode);
  placementRef.current = placementMode;
  const pickCbRef = useRef(onMapPickLocation);
  pickCbRef.current = onMapPickLocation;
  const moveBinCbRef = useRef(onMoveBin);
  moveBinCbRef.current = onMoveBin;

  // Initialize Leaflet Map once with a single stable OpenStreetMap tile layer
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [site.centerLat, site.centerLng],
      zoom: site.defaultZoom,
      zoomControl: false,
    });
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxNativeZoom: 19,
      maxZoom: 20,
    }).addTo(map);

    rfLayerRef.current = L.layerGroup().addTo(map);
    routeLayerRef.current = L.layerGroup().addTo(map);
    markersLayerRef.current = L.layerGroup().addTo(map);
    truckLayerRef.current = L.layerGroup().addTo(map);

    map.on('click', (e: L.LeafletMouseEvent) => {
      if (placementRef.current !== 'none') {
        pickCbRef.current({
          lat: Number(e.latlng.lat.toFixed(6)),
          lng: Number(e.latlng.lng.toFixed(6)),
        });
      }
    });

    const containerEl = containerRef.current;
    mapRef.current = map;
    lastSiteIdRef.current = site.id;

    requestAnimationFrame(() => map.invalidateSize());
    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            map.invalidateSize();
          })
        : null;
    resizeObserver?.observe(containerEl);

    return () => {
      resizeObserver?.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Update crosshair cursor imperatively so React NEVER overwrites Leaflet's own container classes!
  useEffect(() => {
    const el = mapRef.current?.getContainer();
    if (!el) return;
    el.style.cursor = placementMode !== 'none' ? 'crosshair' : '';
  }, [placementMode]);

  // Fly smoothly when switching sites
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (lastSiteIdRef.current !== site.id) {
      lastSiteIdRef.current = site.id;
      map.flyTo([site.centerLat, site.centerLng], site.defaultZoom, { duration: 1.0 });
    }
  }, [site.id, site.centerLat, site.centerLng, site.defaultZoom]);

  // Render Gateways + RF Coverage Rings + Selected Bin RF Link Lines
  useEffect(() => {
    const layer = rfLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    const selectedBin = selectedBinId ? bins.find((b) => b.id === selectedBinId) : null;

    for (const gw of gateways) {
      if (showRfCoverage && gw.isOnline && gw.coverage) {
        L.circle([gw.lat, gw.lng], {
          radius: gw.coverage.sf11To12Meters,
          color: '#4f46e5',
          weight: 1.5,
          dashArray: '6,6',
          fillColor: '#6366f1',
          fillOpacity: 0.05,
          interactive: false,
        }).addTo(layer);

        L.circle([gw.lat, gw.lng], {
          radius: gw.coverage.sf9To10Meters,
          color: '#d97706',
          weight: 1.5,
          fillColor: '#f59e0b',
          fillOpacity: 0.06,
          interactive: false,
        }).addTo(layer);

        L.circle([gw.lat, gw.lng], {
          radius: gw.coverage.sf7To8Meters,
          color: '#059669',
          weight: 2,
          fillColor: '#10b981',
          fillOpacity: 0.08,
          interactive: false,
        }).addTo(layer);
      }

      const gwHtml = `
        <div style="display:flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:10px;background:${
          gw.isOnline ? '#065f46' : '#334155'
        };border:2px solid ${gw.isOnline ? '#34d399' : '#94a3b8'};box-shadow:0 2px 10px rgba(0,0,0,0.4);color:#fff;font-size:14px;">
          📡
        </div>
      `;
      const gwMarker = L.marker([gw.lat, gw.lng], {
        icon: L.divIcon({
          html: gwHtml,
          className: '',
          iconSize: [32, 32],
          iconAnchor: [16, 16],
        }),
      });
      gwMarker.bindTooltip(
        `<div style="font-size:11px;"><strong>${gw.name}</strong><br/>EUI: ${gw.gatewayEui}<br/>${
          gw.isOnline
            ? `Online • SF12 max ${(gw.coverage?.sf11To12Meters ?? 0) / 1000} km`
            : 'OFFLINE (Outage)'
        }</div>`,
        { direction: 'top' }
      );
      gwMarker.addTo(layer);

      if (selectedBin && selectedBin.receivingGatewayIds.includes(gw.gatewayEui) && gw.isOnline) {
        L.polyline(
          [
            [selectedBin.lat, selectedBin.lng],
            [gw.lat, gw.lng],
          ],
          {
            color: '#0284c7',
            weight: 2.5,
            dashArray: '6,6',
            opacity: 0.9,
          }
        ).addTo(layer);
      }
    }
  }, [gateways, showRfCoverage, selectedBinId, bins]);

  // Render Route Polylines + Depot
  useEffect(() => {
    const layer = routeLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    const depotHtml = `
      <div style="display:flex;align-items:center;justify-content:center;width:34px;height:34px;border-radius:50%;background:#0f172a;border:2.5px solid #38bdf8;box-shadow:0 2px 10px rgba(0,0,0,0.5);font-size:16px;">
        🏢
      </div>
    `;
    L.marker([site.depotLat, site.depotLng], {
      icon: L.divIcon({
        html: depotHtml,
        className: '',
        iconSize: [34, 34],
        iconAnchor: [17, 17],
      }),
    })
      .bindTooltip(
        `<div style="font-size:11px;"><strong>${
          lang === 'th' ? site.depotNameTh : site.depotNameEn
        }</strong><br/>Depot (${site.depotLat.toFixed(4)}, ${site.depotLng.toFixed(4)})</div>`,
        { direction: 'top' }
      )
      .addTo(layer);

    if (activeRoute && activeRoute.status === 'active') {
      activeRoute.trips.forEach((trip, idx) => {
        const color = TRIP_COLORS[idx % TRIP_COLORS.length];
        if (trip.polylineCoords && trip.polylineCoords.length >= 2) {
          L.polyline(trip.polylineCoords, {
            color,
            weight: 5,
            opacity: 0.9,
          })
            .bindTooltip(
              `Trip #${trip.tripNumber} (${trip.truckName ?? 'Truck'}) — ${trip.plannedDistanceKm} km`,
              { sticky: true }
            )
            .addTo(layer);
        }
      });
    }
  }, [site.depotLat, site.depotLng, site.depotNameEn, site.depotNameTh, activeRoute, lang]);

  // Render Smart Bin Markers (draggable by SITE_ADMIN / SUPER_ADMIN when selected!)
  useEffect(() => {
    const layer = markersLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    const stopMap = new Map<string, { order: number; status: string; isNext: boolean }>();
    if (activeRoute && activeRoute.status === 'active') {
      const allStops = activeRoute.trips.flatMap((t) => t.stops);
      const firstPending = allStops.find((s) => s.status === 'pending');
      for (const s of allStops) {
        stopMap.set(s.binId, {
          order: s.stopOrder,
          status: s.status,
          isNext: firstPending?.id === s.id,
        });
      }
    }

    for (const bin of bins) {
      const stopInfo = stopMap.get(bin.id);
      const isFire = bin.tempC >= 60;
      const isDeadZone = bin.networkStatus === 'dead_zone';
      const isSelected = bin.id === selectedBinId;

      let bg = '#059669';
      let border = '#ffffff';
      if (isFire) {
        bg = '#dc2626';
        border = '#fef08a';
      } else if (isDeadZone) {
        bg = '#475569';
        border = '#cbd5e1';
      } else if (stopInfo?.status === 'collected') {
        bg = '#047857';
        border = '#6ee7b7';
      } else if (stopInfo?.status === 'skipped') {
        bg = '#64748b';
        border = '#cbd5e1';
      } else if (stopInfo?.isNext) {
        bg = '#2563eb';
        border = '#ffffff';
      } else if (bin.fillPct >= site.fullThresholdPct) {
        bg = '#dc2626';
        border = '#ffffff';
      } else if (bin.fillPct >= 60) {
        bg = '#d97706';
        border = '#ffffff';
      }

      const size = isSelected || stopInfo?.isNext || isFire ? 34 : 28;
      const animClass = isFire ? 'bin-fire-flash' : stopInfo?.isNext ? 'bin-next-pulse' : '';
      const label = isFire
        ? '🔥'
        : stopInfo
        ? stopInfo.status === 'collected'
          ? '✓'
          : `#${stopInfo.order}`
        : `${bin.fillPct}%`;

      const html = `
        <div class="${animClass}" style="
          display:flex;align-items:center;justify-content:center;
          width:${size}px;height:${size}px;border-radius:9999px;
          background:${bg};border:${isSelected ? '3px solid #0f172a' : `2px solid ${border}`};
          outline:${isSelected ? '2px solid #34d399' : 'none'};
          color:#ffffff;font-weight:800;font-size:${stopInfo ? '10px' : '9px'};
          box-shadow:0 2px 8px rgba(0,0,0,0.45);cursor:${canConfigSite && isSelected ? 'grab' : 'pointer'};
        ">
          ${label}
        </div>
      `;

      const marker = L.marker([bin.lat, bin.lng], {
        draggable: canConfigSite && isSelected,
        icon: L.divIcon({
          html,
          className: '',
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2],
        }),
      });

      marker.on('click', () => {
        if (placementRef.current === 'none') {
          onSelectBin(bin.id);
        }
      });

      marker.on('dragend', () => {
        const ll = marker.getLatLng();
        moveBinCbRef.current(bin.id, {
          lat: Number(ll.lat.toFixed(6)),
          lng: Number(ll.lng.toFixed(6)),
        });
      });

      marker.bindTooltip(
        `<div style="font-size:11px;">
          <strong>${bin.code}</strong> — ${lang === 'th' ? bin.nameTh : bin.nameEn}<br/>
          Fill: <b>${bin.fillPct}%</b> (${bin.capacityLiters}L) • Temp: <b>${bin.tempC}°C</b><br/>
          ${
            isDeadZone
              ? '<span style="color:#dc2626;">⚠️ Dead Zone (No Gateway)</span>'
              : `LoRa: SF${bin.lastSf ?? 7} • ${bin.lastRssi ?? -95} dBm (${bin.receivingGatewayIds.length} GW)`
          }
          ${canConfigSite && isSelected ? '<br/><i>Drag marker or click Move Bin to relocate</i>' : ''}
        </div>`,
        { direction: 'top' }
      );

      marker.addTo(layer);
    }
  }, [bins, activeRoute, selectedBinId, canConfigSite, site.fullThresholdPct, lang, onSelectBin]);

  // Render Live Moving Truck GPS Icons
  useEffect(() => {
    const layer = truckLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    for (const trk of truckPositions) {
      const html = `
        <div style="display:flex;flex-direction:column;align-items:center;transform:translateY(-4px);">
          <div style="
            background:#0284c7;border:2.5px solid #ffffff;border-radius:9999px;
            width:36px;height:36px;display:flex;align-items:center;justify-content:center;
            box-shadow:0 3px 12px rgba(2,132,199,0.65);font-size:18px;
          ">
            🚛
          </div>
          <span style="
            margin-top:2px;padding:1px 5px;border-radius:4px;
            background:rgba(15,23,42,0.92);border:1px solid #38bdf8;
            color:#e0f2fe;font-size:9px;font-weight:700;white-space:nowrap;
          ">
            ${trk.truckName}
          </span>
        </div>
      `;
      L.marker([trk.lat, trk.lng], {
        icon: L.divIcon({
          html,
          className: '',
          iconSize: [80, 52],
          iconAnchor: [40, 26],
        }),
        zIndexOffset: 900,
      })
        .bindTooltip(
          `<div style="font-size:11px;">
            <strong>${trk.truckName}</strong><br/>
            Driver: ${trk.collectorName ?? 'Assigned Crew'}<br/>
            📡 Live GPS
          </div>`,
          { direction: 'top' }
        )
        .addTo(layer);
    }
  }, [truckPositions]);

  const selectedBinObj = selectedBinId ? bins.find((b) => b.id === selectedBinId) : null;

  return (
    <div className="relative w-full h-full">
      <div ref={containerRef} className="w-full h-full" />

      {/* Placement Mode Banner */}
      {placementMode !== 'none' && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-[500] px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 font-semibold text-xs shadow-xl flex items-center gap-2">
          <span>
            {placementMode === 'add_bin'
              ? tr(lang, 'Click anywhere on the map to place the new Smart Trash Can', 'คลิกบนแผนที่เพื่อเลือกจุดติดตั้งถังขยะอัจฉริยะใบใหม่')
              : placementMode === 'add_gateway'
              ? tr(lang, 'Click on a building rooftop/pole on the map to place the LoRaWAN Gateway', 'คลิกจุดอาคาร/เสาบนแผนที่เพื่อวางเกตเวย์ LoRaWAN')
              : placementMode === 'move_bin'
              ? tr(
                  lang,
                  `Click anywhere on the map to move ${selectedBinObj?.code ?? 'this Trash Can'} to its new spot`,
                  `คลิกจุดใหม่บนแผนที่เพื่อย้ายถังขยะ ${selectedBinObj?.code ?? ''}`
                )
              : tr(lang, 'Click on the map to set the new Truck Depot location', 'คลิกบนแผนที่เพื่อย้ายจุดจอดรถเก็บขยะ (Depot)')}
          </span>
        </div>
      )}

      {/* Map Legend Overlay */}
      <div className="absolute bottom-3 left-3 z-[400] bg-slate-900/90 backdrop-blur border border-slate-800 rounded-xl px-3 py-2 text-[11px] text-slate-200 flex flex-wrap items-center gap-3 shadow-lg">
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block" /> &lt;60%
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-600 inline-block" /> 60–79%
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-red-600 inline-block" /> ≥{site.fullThresholdPct}% ({tr(lang, 'Full', 'เต็ม')})
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-blue-600 inline-block" /> {tr(lang, 'Next Stop', 'จุดถัดไป')}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-slate-500 inline-block" /> {tr(lang, 'Dead Zone', 'อับสัญญาณ')}
        </span>
        <span className="flex items-center gap-1">📡 {tr(lang, 'Gateway', 'เกตเวย์')}</span>
        <span className="flex items-center gap-1">🚛 {tr(lang, 'Live Truck', 'รถเก็บขยะสด')}</span>
      </div>
    </div>
  );
};
