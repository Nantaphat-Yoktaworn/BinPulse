import React, { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  CheckCircle2,
  Navigation,
  LogOut,
  Globe,
  Play,
  Flag,
  ChevronDown,
  ChevronUp,
  Smartphone,
  LocateFixed,
  Truck as TruckIcon,
  X,
} from 'lucide-react';
import {
  haversineKm,
  type AuthUser,
  type Bin,
  type LatLng,
  type RoutePlan,
  type RouteStop,
  type RouteSummary,
  type Site,
  type Truck,
} from '@binpulse/shared';
import {
  buildCollectorWsUrl,
  enqueueOfflineAction,
  flushOfflineQueue,
  getOfflineQueue,
  getToken,
  pwaFetch,
  setToken,
} from './api';

type Lang = 'en' | 'th';
const tr = (lang: Lang, en: string, th: string) => (lang === 'th' ? th : en);

const DRIVER_DEMO_ACCOUNTS = [
  {
    label: 'BU Campus — EV Cart Driver #1',
    email: 'driver1@bu.ac.th',
    sub: 'Bangkok University Rangsit (Natee)',
  },
  {
    label: 'BU Campus — Mini Rear-Loader #2',
    email: 'driver2@bu.ac.th',
    sub: 'Bangkok University Rangsit (Wichai)',
  },
  {
    label: 'Rangsit City — Compactor Crew #1',
    email: 'driver1@rangsit-city.go.th',
    sub: 'Rangsit Municipality (Prasert)',
  },
  {
    label: 'Rangsit City — Compactor Crew #2',
    email: 'driver2@rangsit-city.go.th',
    sub: 'Rangsit Municipality (Manop)',
  },
];

function computeBearingDeg(from: LatLng, to: LatLng): number {
  const dLon = ((to.lng - from.lng) * Math.PI) / 180;
  const lat1 = (from.lat * Math.PI) / 180;
  const lat2 = (to.lat * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export const App: React.FC = () => {
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem('binpulse_pwa_lang') === 'th' ? 'th' : 'en'));
  const [user, setUser] = useState<AuthUser | null>(null);
  const [site, setSite] = useState<Site | null>(null);
  const [bins, setBins] = useState<Bin[]>([]);
  const [trucks, setTrucks] = useState<Truck[]>([]);
  const [activeRoute, setActiveRoute] = useState<RoutePlan | null>(null);
  const [completedSummary, setCompletedSummary] = useState<RouteSummary | null>(null);

  // Login Form
  const [email, setEmail] = useState('driver1@bu.ac.th');
  const [password, setPassword] = useState('password123');
  const [loginErr, setLoginErr] = useState<string | null>(null);
  const [showQuickFill, setShowQuickFill] = useState(true);
  const [booting, setBooting] = useState(true);

  // Map & Action Sheet
  const [selectedBinId, setSelectedBinId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [offlineCount, setOfflineCount] = useState(() => getOfflineQueue().length);

  // Live Truck GPS / Demo Drive State
  const [gpsMode, setGpsMode] = useState<'device_gps' | 'simulated'>('device_gps');
  const [mapStyle, setMapStyle] = useState<'dark' | 'street' | 'satellite'>('dark');
  const [gpsStatusNote, setGpsStatusNote] = useState<string>('');
  const [truckCoords, setTruckCoords] = useState<LatLng | null>(null);
  const [truckHeading, setTruckHeading] = useState<number>(0);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const baseTileRef = useRef<L.TileLayer | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const binsLayerRef = useRef<L.LayerGroup | null>(null);
  const truckMarkerRef = useRef<L.Marker | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const demoVertexIdxRef = useRef<number>(0);

  const toggleLang = () => {
    setLang((prev) => {
      const next = prev === 'en' ? 'th' : 'en';
      localStorage.setItem('binpulse_pwa_lang', next);
      return next;
    });
  };

  const loadSiteSnapshot = useCallback(async (siteId: string) => {
    try {
      const res = await pwaFetch(`/api/sites/${siteId}/overview`);
      setSite(res.site);
      setBins(res.bins);
      setTrucks(res.trucks);
      setActiveRoute(res.activeRoute?.status === 'active' ? res.activeRoute : null);
      setTruckCoords((prev) => prev ?? { lat: res.site.depotLat, lng: res.site.depotLng });
    } catch (err) {
      console.error('PWA snapshot load error:', err);
    }
  }, []);

  // Restore token on startup
  useEffect(() => {
    const token = getToken();
    if (!token) {
      setBooting(false);
      return;
    }
    pwaFetch<{ user: AuthUser; sites: Site[] }>('/api/auth/me')
      .then((res) => {
        if (res.user.role !== 'COLLECTOR') {
          setToken(null);
          return;
        }
        setUser(res.user);
        if (res.sites[0]) {
          loadSiteSnapshot(res.sites[0].id);
        }
      })
      .catch(() => setToken(null))
      .finally(() => setBooting(false));
  }, [loadSiteSnapshot]);

  // Flush offline queued taps when online
  useEffect(() => {
    const onOnline = async () => {
      const flushed = await flushOfflineQueue();
      setOfflineCount(getOfflineQueue().length);
      if (flushed > 0 && site) loadSiteSnapshot(site.id);
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [site, loadSiteSnapshot]);

  // Determine the Collector's assigned Trip (or fallback to Trip #1)
  const myTrip =
    activeRoute?.trips.find((t) => t.assignedCollectorId === user?.id) ??
    activeRoute?.trips[0] ??
    null;

  const myTruck =
    trucks.find((t) => t.id === (myTrip?.truckId ?? user?.assignedTruckId)) ??
    trucks[0] ??
    null;

  // Connect WebSocket for instant route updates & live truck position broadcast
  useEffect(() => {
    if (!user || !site) return;
    const token = getToken();
    if (!token) return;

    let closed = false;
    let timer: ReturnType<typeof setTimeout>;

    const connect = () => {
      const ws = new WebSocket(buildCollectorWsUrl(token, site.id));
      wsRef.current = ws;

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data) as { type: string; data: any };
          if (msg.type === 'route:updated') {
            const updated = msg.data as RoutePlan | null;
            if (updated && updated.status === 'finished' && updated.summary) {
              setCompletedSummary(updated.summary);
              setActiveRoute(null);
              setSelectedBinId(null);
            } else if (updated && updated.status === 'active') {
              setActiveRoute(updated);
            } else {
              setActiveRoute(null);
            }
          } else if (msg.type === 'bin:collected') {
            const b = msg.data as Bin;
            setBins((prev) => prev.map((x) => (x.id === b.id ? b : x)));
          } else if (msg.type === 'bin:telemetry') {
            const d = msg.data;
            setBins((prev) =>
              prev.map((x) => (x.id === d.binId ? { ...x, fillPct: d.fillPct, tempC: d.tempC } : x))
            );
          } else if (msg.type === 'bin:created') {
            setBins((prev) => [...prev, msg.data]);
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        if (!closed) timer = setTimeout(connect, 2500);
      };
    };

    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      wsRef.current?.close();
    };
  }, [user, site?.id]);

  // Helper to broadcast live truck location to Cloud -> Admin/Operator Dashboard
  const broadcastTruckPos = useCallback(
    (coords: LatLng, headingDeg: number, source: 'device_gps' | 'simulated') => {
      setTruckCoords(coords);
      setTruckHeading(headingDeg);
      if (!site || !myTruck) return;

      const payload = {
        siteId: site.id,
        truckId: myTruck.id,
        truckName: myTruck.name,
        tripId: myTrip?.id ?? null,
        lat: coords.lat,
        lng: coords.lng,
        headingDeg,
        source,
      };

      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'truck:position', data: payload }));
      } else {
        pwaFetch(`/api/sites/${site.id}/trucks/${myTruck.id}/location`, {
          method: 'POST',
          body: JSON.stringify(payload),
        }).catch(() => {});
      }
    },
    [site, myTruck, myTrip?.id]
  );

  // Mode 1: Real Smartphone Geolocation Watch
  useEffect(() => {
    if (!user || !site || gpsMode !== 'device_gps') return;
    if (!('geolocation' in navigator)) {
      setGpsStatusNote(tr(lang, 'GPS unavailable — switch to Demo Drive', 'ไม่พบ GPS — ใช้โหมดจำลองขับแทน'));
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setGpsStatusNote(tr(lang, 'Live GPS Active', 'เชื่อมต่อพิกัด GPS สดแล้ว'));
        broadcastTruckPos(
          {
            lat: Number(pos.coords.latitude.toFixed(6)),
            lng: Number(pos.coords.longitude.toFixed(6)),
          },
          pos.coords.heading && Number.isFinite(pos.coords.heading) ? pos.coords.heading : 0,
          'device_gps'
        );
      },
      (err) => {
        // E.g. non-HTTPS origin on mobile Safari/Chrome or denied permission
        setGpsStatusNote(
          window.location.protocol !== 'https:' && window.location.hostname !== 'localhost'
            ? tr(lang, 'Phone requires HTTPS for real GPS — tap Demo Drive!', 'มือถือต้องใช้ HTTPS สำหรับ GPS จริง — กดโหมดจำลองขับได้เลย!')
            : err.message
        );
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 8000 }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [user, site, gpsMode, broadcastTruckPos, lang]);

  // Mode 2: Smooth Classroom "Demo Drive" along OSRM Street Polyline, pausing at each pending Trash Can!
  useEffect(() => {
    if (!user || !site || gpsMode !== 'simulated') return;

    const poly = myTrip?.polylineCoords ?? [];
    if (poly.length < 2) {
      // Gently idle at depot if no active route yet
      broadcastTruckPos({ lat: site.depotLat, lng: site.depotLng }, 0, 'simulated');
      return;
    }

    const nextPendingStop = myTrip?.stops.find((s) => s.status === 'pending');

    const interval = setInterval(() => {
      const idx = demoVertexIdxRef.current % poly.length;
      const [lat, lng] = poly[idx];
      const currentPt = { lat, lng };

      // Pause right beside the next pending trash can (< 38m) so presenter can tap & collect it!
      if (
        nextPendingStop &&
        nextPendingStop.lat != null &&
        nextPendingStop.lng != null &&
        haversineKm(currentPt, { lat: nextPendingStop.lat, lng: nextPendingStop.lng }) * 1000 < 38
      ) {
        setGpsStatusNote(
          tr(lang, `Arrived at ${nextPendingStop.binCode} — Tap bin to collect!`, `ถึงจุด ${nextPendingStop.binCode} แล้ว — แตะถังเพื่อกดเก็บ!`)
        );
        broadcastTruckPos(currentPt, truckHeading, 'simulated');
        return;
      }

      const nextIdx = (idx + 1) % poly.length;
      const nextPt = { lat: poly[nextIdx][0], lng: poly[nextIdx][1] };
      const bearing = computeBearingDeg(currentPt, nextPt);
      demoVertexIdxRef.current = nextIdx;
      setGpsStatusNote(tr(lang, 'Driving along street route...', 'กำลังขับตามเส้นทางถนน...'));
      broadcastTruckPos(nextPt, bearing, 'simulated');
    }, 1100);

    return () => clearInterval(interval);
  }, [user, site, gpsMode, myTrip, broadcastTruckPos, truckHeading, lang]);

  // Reset Demo Drive cursor when a new route starts
  useEffect(() => {
    demoVertexIdxRef.current = 0;
  }, [activeRoute?.id]);

  // Initialize Full-Screen Leaflet Map once logged in
  useEffect(() => {
    if (!user || !site || !mapContainerRef.current || mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [site.centerLat, site.centerLng],
      zoom: site.defaultZoom,
      zoomControl: false,
    });

    baseTileRef.current = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OSM',
      maxNativeZoom: 19,
      maxZoom: 20,
    }).addTo(map);

    routeLayerRef.current = L.layerGroup().addTo(map);
    binsLayerRef.current = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      baseTileRef.current = null;
      truckMarkerRef.current = null;
    };
  }, [user, site?.id]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    if (baseTileRef.current) map.removeLayer(baseTileRef.current);
    baseTileRef.current =
      mapStyle === 'satellite'
        ? L.tileLayer(
            'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
            { attribution: '&copy; Esri', maxNativeZoom: 18, maxZoom: 20 }
          ).addTo(map)
        : L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '&copy; OSM',
            maxNativeZoom: 19,
            maxZoom: 20,
          }).addTo(map);
    baseTileRef.current.bringToBack();
  }, [mapStyle]);

  // Draw Route Polyline + Depot
  useEffect(() => {
    const layer = routeLayerRef.current;
    const map = mapInstanceRef.current;
    if (!layer || !map || !site) return;
    layer.clearLayers();

    L.marker([site.depotLat, site.depotLng], {
      icon: L.divIcon({
        html: `<div style="width:32px;height:32px;border-radius:50%;background:#1e293b;border:2px solid #38bdf8;display:flex;align-items:center;justify-content:center;font-size:15px;">🏢</div>`,
        className: '',
        iconSize: [32, 32],
        iconAnchor: [16, 16],
      }),
    }).addTo(layer);

    if (myTrip && myTrip.polylineCoords.length >= 2) {
      const poly = L.polyline(myTrip.polylineCoords, {
        color: '#10b981',
        weight: 5,
        opacity: 0.9,
      }).addTo(layer);
      map.fitBounds(poly.getBounds(), { padding: [42, 42] });
    }
  }, [site, myTrip?.id]);

  // Draw Interactive Trash Can Icons (Tap to open Collect Sheet!)
  useEffect(() => {
    const layer = binsLayerRef.current;
    if (!layer || !site) return;
    layer.clearLayers();

    const stopMap = new Map<string, RouteStop>();
    const nextPending = myTrip?.stops.find((s) => s.status === 'pending');
    if (myTrip) {
      for (const s of myTrip.stops) {
        stopMap.set(s.binId, s);
      }
    }

    for (const bin of bins) {
      const st = stopMap.get(bin.id);
      const isNext = nextPending?.binId === bin.id;
      const isSelected = selectedBinId === bin.id;

      // If route active, highlight route stops prominently and dim non-route bins slightly
      if (myTrip && !st) {
        const dot = L.circleMarker([bin.lat, bin.lng], {
          radius: 5,
          color: '#475569',
          fillColor: '#334155',
          fillOpacity: 0.55,
          weight: 1,
        });
        dot.on('click', () => setSelectedBinId(bin.id));
        dot.addTo(layer);
        continue;
      }

      let bg = '#10b981';
      if (st?.status === 'collected') bg = '#059669';
      else if (st?.status === 'skipped') bg = '#64748b';
      else if (isNext) bg = '#2563eb';
      else if (bin.fillPct >= site.fullThresholdPct) bg = '#ef4444';
      else if (bin.fillPct >= 60) bg = '#f59e0b';

      const size = isNext || isSelected ? 38 : 32;
      const label = st ? (st.status === 'collected' ? '✓' : `#${st.stopOrder}`) : `${bin.fillPct}%`;

      const marker = L.marker([bin.lat, bin.lng], {
        icon: L.divIcon({
          html: `<div class="${isNext ? 'pwa-next-stop' : ''}" style="
            width:${size}px;height:${size}px;border-radius:9999px;
            background:${bg};border:${isSelected ? '3px solid #fff' : '2px solid rgba(255,255,255,0.8)'};
            display:flex;align-items:center;justify-content:center;
            color:#fff;font-weight:800;font-size:11px;
            box-shadow:0 3px 10px rgba(0,0,0,0.6);
          ">${label}</div>`,
          className: '',
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2],
        }),
      });

      marker.on('click', () => setSelectedBinId(bin.id));
      marker.addTo(layer);
    }
  }, [bins, site, myTrip, selectedBinId]);

  // Render Live Truck Icon on Collector PWA Map
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !truckCoords) return;

    const iconHtml = `
      <div style="
        width:42px;height:42px;border-radius:9999px;
        background:#0284c7;border:3px solid #e0f2fe;
        display:flex;align-items:center;justify-content:center;
        box-shadow:0 0 18px rgba(56,189,248,0.95);font-size:20px;
      ">🚛</div>
    `;

    if (!truckMarkerRef.current) {
      truckMarkerRef.current = L.marker([truckCoords.lat, truckCoords.lng], {
        icon: L.divIcon({
          html: iconHtml,
          className: '',
          iconSize: [42, 42],
          iconAnchor: [21, 21],
        }),
        zIndexOffset: 1000,
      }).addTo(map);
    } else {
      truckMarkerRef.current.setLatLng([truckCoords.lat, truckCoords.lng]);
    }
  }, [truckCoords, truckHeading]);

  const submitLogin = async (targetEmail = email, targetPassword = password) => {
    setLoginErr(null);
    try {
      const res = await pwaFetch<{ token: string; user: AuthUser; sites: Site[] }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: targetEmail,
          password: targetPassword,
          appType: 'collector',
        }),
      });
      setToken(res.token);
      setUser(res.user);
      if (res.sites[0]) {
        await loadSiteSnapshot(res.sites[0].id);
      }
    } catch (err: any) {
      setLoginErr(err.message);
    }
  };

  const handleCollectBin = async (binId: string) => {
    if (!site || !activeRoute) return;
    setBusyAction(true);
    const path = `/api/sites/${site.id}/routes/${activeRoute.id}/stops/${binId}/collect`;
    try {
      const res = await pwaFetch<{ route: RoutePlan }>(path, { method: 'POST' });
      if (res.route.status === 'finished' && res.route.summary) {
        setCompletedSummary(res.route.summary);
        setActiveRoute(null);
      } else {
        setActiveRoute(res.route);
      }
      setBins((prev) => prev.map((b) => (b.id === binId ? { ...b, fillPct: 0 } : b)));
      setSelectedBinId(null);
    } catch {
      // Offline fallback queue!
      enqueueOfflineAction({ path, queuedAt: new Date().toISOString() });
      setOfflineCount(getOfflineQueue().length);
      setBins((prev) => prev.map((b) => (b.id === binId ? { ...b, fillPct: 0 } : b)));
      setSelectedBinId(null);
    } finally {
      setBusyAction(false);
    }
  };

  const handleSkipBin = async (binId: string, reason: string) => {
    if (!site || !activeRoute) return;
    setBusyAction(true);
    const path = `/api/sites/${site.id}/routes/${activeRoute.id}/stops/${binId}/skip`;
    try {
      const res = await pwaFetch<{ route: RoutePlan }>(path, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      if (res.route.status === 'finished' && res.route.summary) {
        setCompletedSummary(res.route.summary);
        setActiveRoute(null);
      } else {
        setActiveRoute(res.route);
      }
      setSelectedBinId(null);
    } catch {
      enqueueOfflineAction({ path, body: { reason }, queuedAt: new Date().toISOString() });
      setOfflineCount(getOfflineQueue().length);
      setSelectedBinId(null);
    } finally {
      setBusyAction(false);
    }
  };

  const handleSelfStartRoute = async () => {
    if (!site) return;
    setBusyAction(true);
    try {
      const res = await pwaFetch<{ route: RoutePlan }>(`/api/sites/${site.id}/routes/plan`, {
        method: 'POST',
        body: JSON.stringify({ shiftWindowHours: 6, enableCapacitySplit: true }),
      });
      setActiveRoute(res.route);
    } catch (err: any) {
      alert(err.message);
    } finally {
      setBusyAction(false);
    }
  };

  const selectedBin = selectedBinId ? bins.find((b) => b.id === selectedBinId) ?? null : null;
  const selectedStop = selectedBinId ? myTrip?.stops.find((s) => s.binId === selectedBinId) ?? null : null;
  const nextRecommendedStop = myTrip?.stops.find((s) => s.status === 'pending') ?? null;
  const collectedInTrip = myTrip ? myTrip.stops.filter((s) => s.status === 'collected').length : 0;

  const mobileContent = booting ? (
    <div className="w-full h-full flex items-center justify-center bg-slate-950 text-slate-400 text-sm">
      Loading BinPulse Driver...
    </div>
  ) : !user ? (
    /* ================ COLLECTOR MOBILE LOGIN SCREEN ================ */
    <div className="w-full h-full bg-slate-950 flex flex-col justify-between p-5 overflow-y-auto">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center">
            <TruckIcon className="w-5 h-5 text-emerald-400" />
          </div>
          <div>
            <div className="font-extrabold text-base text-white">BinPulse Driver</div>
            <div className="text-[11px] text-slate-400">
              {tr(lang, 'Collector Mobile PWA', 'แอปพลิเคชันพนักงานเก็บขยะ')}
            </div>
          </div>
        </div>
        <button
          onClick={toggleLang}
          className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold flex items-center gap-1"
        >
          <Globe className="w-3.5 h-3.5 text-emerald-400" />
          {lang.toUpperCase()}
        </button>
      </div>

      <div className="my-auto py-4 space-y-4">
        <div>
          <h1 className="text-xl font-bold text-white">
            {tr(lang, 'Crew Shift Sign In', 'เข้าสู่ระบบกะงานเก็บขยะ')}
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            {tr(
              lang,
              'Sign in to view your live street route, broadcast truck GPS, and tap bins as collected.',
              'เข้าสู่ระบบเพื่อดูแผนที่เส้นทาง ส่งพิกัดรถสด และแตะถังเมื่อเก็บแล้ว'
            )}
          </p>
        </div>

        {loginErr && (
          <div className="p-3 rounded-xl bg-red-500/20 border border-red-500/40 text-xs text-red-200">
            {loginErr}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitLogin();
          }}
          className="space-y-3"
        >
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="driver@bu.ac.th"
            required
            className="w-full px-4 py-3 rounded-2xl bg-slate-900 border border-slate-700 text-sm text-white"
          />
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            required
            className="w-full px-4 py-3 rounded-2xl bg-slate-900 border border-slate-700 text-sm text-white"
          />
          <button
            type="submit"
            className="w-full py-3.5 rounded-2xl bg-emerald-500 active:bg-emerald-600 text-slate-950 font-extrabold text-sm shadow-lg"
          >
            {tr(lang, 'Start Crew Session', 'เข้าสู่ระบบเริ่มงาน')}
          </button>
        </form>

        <div className="pt-2 border-t border-slate-800">
          <button
            type="button"
            onClick={() => setShowQuickFill((v) => !v)}
            className="w-full flex items-center justify-between text-xs text-slate-400 py-1"
          >
            <span>{tr(lang, 'Demo Crew Quick-Sign-In', 'เลือกบัญชีพนักงานสาธิต (แตะครั้งเดียว)')}</span>
            {showQuickFill ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
          {showQuickFill && (
            <div className="mt-2 space-y-2">
              {DRIVER_DEMO_ACCOUNTS.map((d) => (
                <button
                  key={d.email}
                  type="button"
                  onClick={() => {
                    setEmail(d.email);
                    setPassword('password123');
                    submitLogin(d.email, 'password123');
                  }}
                  className="w-full text-left p-2.5 rounded-xl bg-slate-900 border border-slate-800 active:border-emerald-500"
                >
                  <div className="text-xs font-bold text-emerald-300">{d.label}</div>
                  <div className="text-[11px] text-slate-400">{d.sub} • {d.email}</div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="text-center text-[10px] text-slate-500">
        Installable iOS / Android PWA • Share → Add to Home Screen
      </div>
    </div>
  ) : (
    /* ================ FULL-SCREEN COLLECTOR MAP SCREEN ================ */
    <div className="relative w-full h-full bg-slate-950 overflow-hidden">
      {/* Full-Screen Leaflet Map */}
      <div
        ref={mapContainerRef}
        className={`w-full h-full ${mapStyle === 'dark' ? 'pwa-dark-osm' : ''}`}
      />

      {/* Top Floating HUD Bar */}
      <div className="absolute top-3 left-3 right-3 z-[500] space-y-2 pointer-events-none">
        <div className="pointer-events-auto bg-slate-900/95 backdrop-blur-md border border-slate-700/80 rounded-2xl px-3 py-2 shadow-xl flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-bold text-white truncate">
              🚛 {myTruck?.name ?? user.fullName}
            </div>
            <div className="text-[10px] text-slate-400 truncate">
              {site ? (lang === 'th' ? site.nameTh : site.nameEn) : ''}
              {offlineCount > 0 ? ` • ⚡ Queued (${offlineCount})` : ''}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Real GPS vs Classroom Demo Drive Toggle */}
            <button
              onClick={() => setGpsMode((m) => (m === 'device_gps' ? 'simulated' : 'device_gps'))}
              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border flex items-center gap-1 ${
                gpsMode === 'simulated'
                  ? 'bg-sky-500 text-slate-950 border-sky-300'
                  : 'bg-slate-950 text-emerald-300 border-emerald-500/40'
              }`}
            >
              <LocateFixed className="w-3.5 h-3.5" />
              {gpsMode === 'device_gps' ? 'GPS' : 'Demo Drive'}
            </button>

            <button
              onClick={() =>
                setMapStyle((prev) =>
                  prev === 'dark' ? 'street' : prev === 'street' ? 'satellite' : 'dark'
                )
              }
              title="Switch Map Layer (Dark / Street / Satellite)"
              className="px-2 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-[11px] font-bold"
            >
              {mapStyle === 'dark' ? '🌙' : mapStyle === 'street' ? '🗺️' : '🛰️'}
            </button>

            <button
              onClick={toggleLang}
              className="px-2 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-[11px] font-bold"
            >
              {lang.toUpperCase()}
            </button>

            <button
              onClick={() => {
                setToken(null);
                setUser(null);
                setActiveRoute(null);
              }}
              className="p-1.5 rounded-xl bg-slate-950 border border-slate-700 text-slate-400"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Next Stop Guidance Pill OR Idle Banner */}
        {myTrip && nextRecommendedStop ? (
          <div
            onClick={() => setSelectedBinId(nextRecommendedStop.binId)}
            className="pointer-events-auto bg-blue-600/95 backdrop-blur border border-blue-300/40 rounded-2xl px-3.5 py-2.5 shadow-xl flex items-center justify-between gap-2 cursor-pointer"
          >
            <div className="min-w-0">
              <div className="text-[10px] uppercase font-bold text-blue-100">
                {tr(lang, `Next Stop (#${nextRecommendedStop.stopOrder}) • ${collectedInTrip}/${myTrip.stops.length} Done`, `จุดถัดไป (#${nextRecommendedStop.stopOrder}) • เก็บแล้ว ${collectedInTrip}/${myTrip.stops.length}`)}
              </div>
              <div className="text-sm font-extrabold text-white truncate">
                {nextRecommendedStop.binCode} —{' '}
                {lang === 'th' ? nextRecommendedStop.binNameTh : nextRecommendedStop.binNameEn}
              </div>
              {gpsStatusNote && <div className="text-[10px] text-blue-100/90 truncate">{gpsStatusNote}</div>}
            </div>
            <span className="px-2.5 py-1 rounded-xl bg-white text-blue-900 font-extrabold text-xs shrink-0">
              {nextRecommendedStop.fillAtStart}%
            </span>
          </div>
        ) : (
          <div className="pointer-events-auto bg-slate-900/90 backdrop-blur border border-slate-800 rounded-2xl px-3.5 py-2.5 text-xs text-slate-300 flex items-center justify-between gap-2">
            <span>
              {tr(
                lang,
                'No active route assigned yet. Waiting for dispatcher or start below.',
                'ยังไม่มีรอบการเก็บขยะที่กำลังทำงาน รอคำสั่งหรือกดเริ่มรอบด้านล่าง'
              )}
            </span>
          </div>
        )}
      </div>

      {/* Bottom Floating Controls when NO trash can sheet is open */}
      {!selectedBin && (
        <div className="absolute bottom-5 left-4 right-4 z-[500] flex gap-2">
          {!activeRoute && site?.allowDriverSelfDispatch && (
            <button
              disabled={busyAction}
              onClick={handleSelfStartRoute}
              className="flex-1 py-3.5 rounded-2xl bg-emerald-500 active:bg-emerald-600 text-slate-950 font-extrabold text-sm shadow-2xl flex items-center justify-center gap-2"
            >
              <Play className="w-4 h-4 fill-current" />
              {tr(lang, 'Start Today’s Collection Route', 'เริ่มเส้นทางการเก็บประจำวัน')}
            </button>
          )}

          {activeRoute && site && (
            <button
              onClick={async () => {
                const res = await pwaFetch<{ route: RoutePlan }>(
                  `/api/sites/${site.id}/routes/${activeRoute.id}/finish`,
                  { method: 'POST' }
                );
                if (res.route.summary) setCompletedSummary(res.route.summary);
                setActiveRoute(null);
              }}
              className="ml-auto px-4 py-3 rounded-2xl bg-slate-900/95 border border-slate-700 text-xs font-bold text-sky-300 shadow-xl flex items-center gap-1.5"
            >
              <Flag className="w-3.5 h-3.5" />
              {tr(lang, 'Finish Shift', 'จบรอบการเก็บ')}
            </button>
          )}
        </div>
      )}

      {/* ================ TAP-ON-TRASH-CAN BOTTOM ACTION SHEET ================ */}
      {selectedBin && (
        <div className="absolute bottom-0 left-0 right-0 z-[600] bg-slate-900 border-t border-slate-700 rounded-t-3xl p-4 pb-6 shadow-2xl space-y-3.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                {selectedStop && (
                  <span className="px-2 py-0.5 rounded-lg bg-blue-500/20 text-blue-300 font-mono font-bold text-xs">
                    Stop #{selectedStop.stopOrder}
                  </span>
                )}
                <span className="font-extrabold text-base text-white">{selectedBin.code}</span>
                <span
                  className={`text-xs font-bold px-2 py-0.5 rounded-lg ${
                    selectedBin.fillPct >= 80
                      ? 'bg-red-500/20 text-red-300'
                      : 'bg-emerald-500/20 text-emerald-300'
                  }`}
                >
                  {selectedBin.fillPct}% Full
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                {lang === 'th' ? selectedBin.nameTh : selectedBin.nameEn}
              </p>
            </div>
            <button onClick={() => setSelectedBinId(null)} className="p-1.5 rounded-full bg-slate-800 text-slate-300">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center justify-between text-xs bg-slate-950 p-2.5 rounded-2xl border border-slate-800">
            <span className="text-slate-400">
              {tr(lang, 'Capacity:', 'ความจุ:')} <strong className="text-white">{selectedBin.capacityLiters} L</strong> • Temp:{' '}
              <strong className="text-white">{selectedBin.tempC}°C</strong>
            </span>
            <a
              href={`https://www.google.com/maps/dir/?api=1&destination=${selectedBin.lat},${selectedBin.lng}`}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1 text-sky-400 font-bold"
            >
              <Navigation className="w-3.5 h-3.5" />
              {tr(lang, 'Google Maps', 'นำทาง')}
            </a>
          </div>

          {selectedStop && selectedStop.status === 'pending' ? (
            <div className="space-y-2">
              <button
                disabled={busyAction}
                onClick={() => handleCollectBin(selectedBin.id)}
                className="w-full py-4 rounded-2xl bg-emerald-500 active:bg-emerald-600 text-slate-950 font-extrabold text-base shadow-lg flex items-center justify-center gap-2"
              >
                <CheckCircle2 className="w-5 h-5" />
                {tr(lang, 'Collected ✓ (Reset to 0%)', 'เก็บแล้ว ✓ (รีเซ็ตถังเป็น 0%)')}
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  disabled={busyAction}
                  onClick={() => handleSkipBin(selectedBin.id, 'blocked_access')}
                  className="py-2.5 rounded-xl bg-slate-800 active:bg-slate-700 text-xs font-semibold text-slate-200"
                >
                  {tr(lang, 'Skip: Blocked Access', 'ข้าม: รถเข้าไม่ได้')}
                </button>
                <button
                  disabled={busyAction}
                  onClick={() => handleSkipBin(selectedBin.id, 'damaged_bin')}
                  className="py-2.5 rounded-xl bg-slate-800 active:bg-slate-700 text-xs font-semibold text-amber-300"
                >
                  {tr(lang, 'Skip: Damaged Bin', 'ข้าม: แจ้งถังชำรุด')}
                </button>
              </div>
            </div>
          ) : selectedStop ? (
            <div className="p-3 rounded-2xl bg-emerald-950/40 border border-emerald-500/30 text-center text-xs font-bold text-emerald-300">
              {selectedStop.status === 'collected'
                ? tr(lang, '✓ Already Collected in This Shift', '✓ เก็บถังใบนี้เรียบร้อยแล้ว')
                : tr(lang, 'Skipped in This Shift', 'ข้ามจุดนี้ในรอบปัจจุบัน')}
            </div>
          ) : (
            <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800 text-center text-xs text-slate-400">
              {tr(lang, 'Not scheduled on current route (< threshold)', 'ไม่ได้อยู่ในแผนเก็บของรอบนี้ (ยังไม่เต็ม)')}
            </div>
          )}
        </div>
      )}

      {/* ================ END-OF-SHIFT SUMMARY MODAL (Route.md Section 4.7) ================ */}
      {completedSummary && (
        <div className="absolute inset-0 z-[700] bg-black/80 backdrop-blur-sm flex items-center justify-center p-5">
          <div className="w-full bg-slate-900 border border-emerald-500/40 rounded-3xl p-5 space-y-4 shadow-2xl">
            <div className="text-center space-y-1">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto text-2xl">
                🎉
              </div>
              <h2 className="text-lg font-extrabold text-white">
                {tr(lang, 'Collection Shift Complete!', 'สรุปรอบการเก็บประจำวันสำเร็จ!')}
              </h2>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800">
                <div className="text-slate-400">{tr(lang, 'Bins Collected', 'เก็บสำเร็จ')}</div>
                <div className="text-lg font-extrabold text-emerald-400">
                  {completedSummary.collectedCount} / {completedSummary.plannedCount}
                </div>
              </div>
              <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800">
                <div className="text-slate-400">{tr(lang, 'Waste Volume', 'ปริมาณขยะรวม')}</div>
                <div className="text-lg font-extrabold text-sky-300">
                  {completedSummary.wasteCollectedLiters} L
                </div>
              </div>
              <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800">
                <div className="text-slate-400">{tr(lang, 'Actual / Planned', 'ระยะทางจริง / แผน')}</div>
                <div className="text-sm font-bold text-white">
                  {completedSummary.actualDistanceKm} / {completedSummary.plannedDistanceKm} km
                </div>
              </div>
              <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800">
                <div className="text-slate-400">{tr(lang, 'Fuel Saved', 'ประหยัดเชื้อเพลิง')}</div>
                <div className="text-sm font-bold text-amber-300">฿{completedSummary.fuelSavedThb}</div>
              </div>
            </div>

            <button
              onClick={() => setCompletedSummary(null)}
              className="w-full py-3.5 rounded-2xl bg-emerald-500 text-slate-950 font-extrabold text-sm"
            >
              {tr(lang, 'Done & Return to Map', 'ปิดหน้าสรุปผล')}
            </button>
          </div>
        </div>
      )}
    </div>
  );

  const shareUrl = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <div className="w-screen h-screen bg-slate-950 flex items-center justify-center md:p-6">
      {/* Full screen on smartphones (<768px), sleek Phone Bezel on Desktop (>=768px) */}
      <div className="w-full h-full md:w-[412px] md:h-[852px] md:max-h-[92vh] md:rounded-[42px] md:border-[8px] md:border-slate-800 md:shadow-2xl overflow-hidden relative bg-slate-950">
        {mobileContent}
      </div>

      {/* Desktop Companion QR Card */}
      <div className="hidden lg:flex flex-col max-w-xs ml-10 p-6 rounded-3xl bg-slate-900/90 border border-slate-800 space-y-4">
        <div className="flex items-center gap-2 text-emerald-400 font-bold text-sm">
          <Smartphone className="w-5 h-5" />
          <span>Mobile-Only Collector PWA</span>
        </div>
        <p className="text-xs text-slate-300 leading-relaxed">
          Open this URL on your smartphone (via LAN or Tailscale) and tap{' '}
          <strong>Add to Home Screen</strong> to run it full-screen like a native driver app:
        </p>
        <div className="bg-white p-3 rounded-2xl w-fit mx-auto">
          <img
            src={`https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(shareUrl)}`}
            alt="Scan Collector PWA URL"
            className="w-36 h-36"
          />
        </div>
        <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 font-mono text-xs text-center text-emerald-300 break-all">
          {shareUrl}
        </div>
      </div>
    </div>
  );
};
