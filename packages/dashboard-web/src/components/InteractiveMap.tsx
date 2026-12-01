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

export type MapPlacementMode = 'none' | 'add_bin' | 'add_gateway' | 'move_depot';

interface Props {
  lang: Lang;
  site: Site;
  bins: Bin[];
  gateways: Gateway[];
  activeRoute: RoutePlan | null;
  truckPositions: LiveTruckPosition[];
  selectedBinId: string | null;
  showRfCoverage: boolean;
  placementMode: MapPlacementMode;
  onSelectBin: (binId: string) => void;
  onMapPickLocation: (coords: LatLng) => void;
}

const TRIP_COLORS = ['#10b981', '#8b5cf6', '#f59e0b', '#06b6d4', '#ec4899'];

export const InteractiveMap: React.FC<Props> = ({
  lang,
  site,
  bins,
  gateways,
  activeRoute,
  truckPositions,
  selectedBinId,
  showRfCoverage,
  placementMode,
  onSelectBin,
  onMapPickLocation,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseTileRef = useRef<L.TileLayer | null>(null);
  const rfLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const truckLayerRef = useRef<L.LayerGroup | null>(null);
  const lastSiteIdRef = useRef<string | null>(null);
  const [mapStyle, setMapStyle] = React.useState<'dark' | 'street' | 'satellite'>('dark');

  const placementRef = useRef(placementMode);
  placementRef.current = placementMode;
  const pickCbRef = useRef(onMapPickLocation);
  pickCbRef.current = onMapPickLocation;

  // Initialize Leaflet Map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [site.centerLat, site.centerLng],
      zoom: site.defaultZoom,
      zoomControl: false,
    });
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    baseTileRef.current = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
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

    mapRef.current = map;
    lastSiteIdRef.current = site.id;

    return () => {
      map.remove();
      mapRef.current = null;
      baseTileRef.current = null;
    };
  }, []);

  // Switch between Free OSM (Dark / Street) and Free Esri World Satellite Imagery
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (baseTileRef.current) {
      map.removeLayer(baseTileRef.current);
    }
    if (mapStyle === 'satellite') {
      baseTileRef.current = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          attribution: '&copy; Esri World Imagery',
          maxNativeZoom: 18,
          maxZoom: 20,
        }
      ).addTo(map);
    } else {
      baseTileRef.current = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxNativeZoom: 19,
        maxZoom: 20,
      }).addTo(map);
    }
    baseTileRef.current.bringToBack();
  }, [mapStyle]);

  // Fly smoothly when switching sites
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (lastSiteIdRef.current !== site.id) {
      lastSiteIdRef.current = site.id;
      map.flyTo([site.centerLat, site.centerLng], site.defaultZoom, { duration: 1.1 });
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
        // Outer SF11-SF12 Edge Ring
        L.circle([gw.lat, gw.lng], {
          radius: gw.coverage.sf11To12Meters,
          color: '#6366f1',
          weight: 1,
          dashArray: '5,5',
          fillColor: '#6366f1',
          fillOpacity: 0.04,
          interactive: false,
        }).addTo(layer);

        // Mid SF9-SF10 Ring
        L.circle([gw.lat, gw.lng], {
          radius: gw.coverage.sf9To10Meters,
          color: '#f59e0b',
          weight: 1,
          fillColor: '#f59e0b',
          fillOpacity: 0.05,
          interactive: false,
        }).addTo(layer);

        // Inner SF7-SF8 Strong Ring
        L.circle([gw.lat, gw.lng], {
          radius: gw.coverage.sf7To8Meters,
          color: '#10b981',
          weight: 1.5,
          fillColor: '#10b981',
          fillOpacity: 0.07,
          interactive: false,
        }).addTo(layer);
      }

      const gwHtml = `
        <div style="display:flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:10px;background:${
          gw.isOnline ? '#065f46' : '#334155'
        };border:2px solid ${gw.isOnline ? '#34d399' : '#94a3b8'};box-shadow:0 0 12px rgba(16,185,129,0.45);color:#fff;font-size:14px;">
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

      // Draw live RF reception line from selected bin to all gateways that heard it!
      if (selectedBin && selectedBin.receivingGatewayIds.includes(gw.gatewayEui) && gw.isOnline) {
        L.polyline(
          [
            [selectedBin.lat, selectedBin.lng],
            [gw.lat, gw.lng],
          ],
          {
            color: '#38bdf8',
            weight: 2,
            dashArray: '6,6',
            opacity: 0.85,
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

    // Depot Marker
    const depotHtml = `
      <div style="display:flex;align-items:center;justify-content:center;width:34px;height:34px;border-radius:50%;background:#1e293b;border:2.5px solid #38bdf8;box-shadow:0 2px 10px rgba(0,0,0,0.6);font-size:16px;">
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
            weight: 4.5,
            opacity: 0.88,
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

  // Render Smart Bin Markers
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

      let bg = '#10b981'; // < 50% emerald
      let border = '#a7f3d0';
      if (isFire) {
        bg = '#dc2626';
        border = '#fef08a';
      } else if (isDeadZone) {
        bg = '#475569';
        border = '#94a3b8';
      } else if (stopInfo?.status === 'collected') {
        bg = '#059669';
        border = '#6ee7b7';
      } else if (stopInfo?.status === 'skipped') {
        bg = '#64748b';
        border = '#cbd5e1';
      } else if (stopInfo?.isNext) {
        bg = '#2563eb';
        border = '#93c5fd';
      } else if (bin.fillPct >= site.fullThresholdPct) {
        bg = '#ef4444';
        border = '#fecaca';
      } else if (bin.fillPct >= 60) {
        bg = '#f59e0b';
        border = '#fde68a';
      }

      const size = isSelected || stopInfo?.isNext || isFire ? 32 : 26;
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
          background:${bg};border:${isSelected ? '3px solid #ffffff' : `2px solid ${border}`};
          color:#ffffff;font-weight:700;font-size:${stopInfo ? '10px' : '9px'};
          box-shadow:0 2px 8px rgba(0,0,0,0.55);cursor:pointer;
        ">
          ${label}
        </div>
      `;

      const marker = L.marker([bin.lat, bin.lng], {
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

      marker.bindTooltip(
        `<div style="font-size:11px;">
          <strong>${bin.code}</strong> — ${lang === 'th' ? bin.nameTh : bin.nameEn}<br/>
          Fill: <b>${bin.fillPct}%</b> (${bin.capacityLiters}L) • Temp: <b>${bin.tempC}°C</b><br/>
          ${
            isDeadZone
              ? '<span style="color:#f87171;">⚠️ Dead Zone (No Gateway)</span>'
              : `LoRa: SF${bin.lastSf ?? 7} • ${bin.lastRssi ?? -95} dBm (${bin.receivingGatewayIds.length} GW)`
          }
        </div>`,
        { direction: 'top' }
      );

      marker.addTo(layer);
    }
  }, [bins, activeRoute, selectedBinId, site.fullThresholdPct, lang, onSelectBin]);

  // Render Live Moving Truck GPS Icons!
  useEffect(() => {
    const layer = truckLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    for (const trk of truckPositions) {
      const html = `
        <div style="
          display:flex;flex-direction:column;align-items:center;
          transform:translateY(-4px);
        ">
          <div style="
            background:#0284c7;border:2px solid #e0f2fe;border-radius:9999px;
            width:36px;height:36px;display:flex;align-items:center;justify-content:center;
            box-shadow:0 0 14px rgba(56,189,248,0.85);font-size:18px;
          ">
            🚛
          </div>
          <span style="
            margin-top:2px;padding:1px 5px;border-radius:4px;
            background:rgba(15,23,42,0.9);border:1px solid #38bdf8;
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
            Source: ${trk.source === 'device_gps' ? '📡 Live Phone GPS' : '🛣️ Demo Route Drive'}
          </div>`,
          { direction: 'top' }
        )
        .addTo(layer);
    }
  }, [truckPositions]);

  return (
    <div className="relative w-full h-full">
      <div
        ref={containerRef}
        className={`w-full h-full ${mapStyle === 'dark' ? 'map-dark-osm' : ''} ${
          placementMode !== 'none' ? 'cursor-crosshair' : ''
        }`}
      />

      {/* Map Style Switcher (Dark OSM / Light Street OSM / Esri Satellite) */}
      <div className="absolute top-3 right-3 z-[450] bg-slate-900/95 backdrop-blur border border-slate-700 rounded-xl p-1 flex items-center gap-1 text-[11px] shadow-lg">
        {(
          [
            { id: 'dark', label: tr(lang, '🌙 Dark', '🌙 มืด') },
            { id: 'street', label: tr(lang, '🗺️ Street', '🗺️ ถนน') },
            { id: 'satellite', label: tr(lang, '🛰️ Satellite', '🛰️ ดาวเทียม') },
          ] as const
        ).map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setMapStyle(s.id)}
            className={`px-2.5 py-1 rounded-lg font-semibold transition ${
              mapStyle === s.id ? 'bg-emerald-500 text-slate-950' : 'text-slate-300 hover:text-white'
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {/* Placement Mode Banner */}
      {placementMode !== 'none' && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[500] px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 font-semibold text-xs shadow-xl flex items-center gap-2">
          <span>
            {placementMode === 'add_bin'
              ? tr(lang, 'Click anywhere on the map to place the new Smart Trash Can', 'คลิกบนแผนที่เพื่อเลือกจุดติดตั้งถังขยะอัจฉริยะใบใหม่')
              : placementMode === 'add_gateway'
              ? tr(lang, 'Click on a building rooftop/pole on the map to place the LoRaWAN Gateway', 'คลิกจุดอาคาร/เสาบนแผนที่เพื่อวางเกตเวย์ LoRaWAN')
              : tr(lang, 'Click on the map to set the new Truck Depot location', 'คลิกบนแผนที่เพื่อย้ายจุดจอดรถเก็บขยะ (Depot)')}
          </span>
        </div>
      )}

      {/* Map Legend Overlay */}
      <div className="absolute bottom-3 left-3 z-[400] bg-slate-900/90 backdrop-blur border border-slate-800 rounded-xl px-3 py-2 text-[11px] text-slate-300 flex flex-wrap items-center gap-3 shadow-lg">
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" /> &lt;60%
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block" /> 60–79%
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-red-500 inline-block" /> ≥{site.fullThresholdPct}% ({tr(lang, 'Full', 'เต็ม')})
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
