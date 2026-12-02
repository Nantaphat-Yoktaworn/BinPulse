import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Radio,
  Plus,
  Globe,
  LogOut,
  Eye,
  EyeOff,
  MapPin,
  Move,
  Trash2,
  X,
  Building2,
  Smartphone,
  AlertTriangle,
} from 'lucide-react';
import type {
  AlertItem,
  AuthUser,
  Bin,
  Gateway,
  LatLng,
  LiveMqttPacketView,
  LiveTruckPosition,
  RoutePlan,
  Site,
  Truck,
} from '@binpulse/shared';
import { apiFetch, buildWsUrl, getCollectorPwaUrl, getStoredToken, setStoredToken } from './api';
import { formatEtaRelative, tr, type Lang } from './i18n';
import { LoginScreen } from './components/LoginScreen';
import { InteractiveMap, type MapPlacementMode } from './components/InteractiveMap';
import { AddBinModal, AddGatewayModal, CreateSiteModal } from './components/ProvisioningModals';
import { RightPanels } from './components/RightPanels';

export const App: React.FC = () => {
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem('binpulse_lang') === 'th' ? 'th' : 'en'));
  const [user, setUser] = useState<AuthUser | null>(null);
  const [sites, setSites] = useState<Site[]>([]);
  const [selectedSiteId, setSelectedSiteId] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);

  // Site Operational State
  const [currentSite, setCurrentSite] = useState<Site | null>(null);
  const [bins, setBins] = useState<Bin[]>([]);
  const [gateways, setGateways] = useState<Gateway[]>([]);
  const [trucks, setTrucks] = useState<Truck[]>([]);
  const [collectors, setCollectors] = useState<any[]>([]);
  const [activeRoute, setActiveRoute] = useState<RoutePlan | null>(null);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [recentPackets, setRecentPackets] = useState<LiveMqttPacketView[]>([]);
  const [truckPositions, setTruckPositions] = useState<LiveTruckPosition[]>([]);

  // Map UI State
  const [showRfCoverage, setShowRfCoverage] = useState(true);
  const [placementMode, setPlacementMode] = useState<MapPlacementMode>('none');
  const [pendingCoords, setPendingCoords] = useState<LatLng | null>(null);
  const [showCreateSiteModal, setShowCreateSiteModal] = useState(false);
  const [selectedBinId, setSelectedBinId] = useState<string | null>(null);
  const [selectedBinHistory, setSelectedBinHistory] = useState<any[]>([]);
  const [liveToastAlert, setLiveToastAlert] = useState<AlertItem | null>(null);

  const wsRef = useRef<WebSocket | null>(null);

  const toggleLang = () => {
    setLang((prev) => {
      const next = prev === 'en' ? 'th' : 'en';
      localStorage.setItem('binpulse_lang', next);
      return next;
    });
  };

  // Auto-sign-out if JWT expires or account is deactivated
  useEffect(() => {
    const onUnauthorized = () => {
      setStoredToken(null);
      setUser(null);
      setCurrentSite(null);
      setSelectedBinId(null);
    };
    window.addEventListener('binpulse:unauthorized', onUnauthorized);
    return () => window.removeEventListener('binpulse:unauthorized', onUnauthorized);
  }, []);

  // Allow Escape key to cancel map placement / move mode
  useEffect(() => {
    if (placementMode === 'none') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPlacementMode('none');
        setPendingCoords(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [placementMode]);

  // Restore JWT session on mount
  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setBooting(false);
      return;
    }
    apiFetch<{ user: AuthUser; sites: Site[] }>('/api/auth/me')
      .then((res) => {
        setUser(res.user);
        setSites(res.sites);
        if (res.sites.length > 0) {
          setSelectedSiteId(res.sites[0].id);
        }
      })
      .catch(() => {
        setStoredToken(null);
      })
      .finally(() => setBooting(false));
  }, []);

  const loadSiteOverview = useCallback(async (siteId: string) => {
    try {
      const res = await apiFetch(`/api/sites/${siteId}/overview`);
      setCurrentSite(res.site);
      setBins(res.bins);
      setGateways(res.gateways);
      setTrucks(res.trucks);
      setCollectors(res.collectors);
      setActiveRoute(res.activeRoute?.status === 'active' ? res.activeRoute : null);
      setAlerts(res.alerts);
      setRecentPackets(res.recentPackets ?? []);
      setTruckPositions(res.truckPositions ?? []);
    } catch (err) {
      console.error('Failed loading site overview:', err);
    }
  }, []);

  useEffect(() => {
    if (selectedSiteId && user) {
      setSelectedBinId(null);
      setPlacementMode('none');
      loadSiteOverview(selectedSiteId);
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'subscribe:site', siteId: selectedSiteId }));
      }
    }
  }, [selectedSiteId, user, loadSiteOverview]);

  // Real-time Scoped WebSocket Connection
  useEffect(() => {
    if (!user) return;
    const token = getStoredToken();
    if (!token) return;

    let closedIntentionally = false;
    let reconnectTimer: ReturnType<typeof setTimeout>;

    const connectWs = () => {
      const ws = new WebSocket(buildWsUrl(token, selectedSiteId));
      wsRef.current = ws;

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data) as { type: string; data: any };

          if (msg.type === 'ws:init' || msg.type === 'ws:site_switched') {
            if (Array.isArray(msg.data.recentPackets)) setRecentPackets(msg.data.recentPackets);
            if (Array.isArray(msg.data.truckPositions)) setTruckPositions(msg.data.truckPositions);
            return;
          }

          if (msg.type === 'bin:telemetry') {
            const d = msg.data;
            setBins((prev) =>
              prev.map((b) =>
                b.id === d.binId
                  ? {
                      ...b,
                      fillPct: d.fillPct,
                      distanceMm: d.distanceMm,
                      tempC: d.tempC,
                      vbatMv: d.vbatMv,
                      lastRssi: d.lastRssi,
                      lastSnr: d.lastSnr,
                      lastSf: d.lastSf,
                      receivingGatewayIds: d.receivingGatewayIds,
                      networkStatus: d.networkStatus,
                      fillRatePctHr: d.fillRatePctHr,
                      estFullAt: d.estFullAt,
                      estOverflowAt: d.estOverflowAt,
                      lastTelemetryAt: d.lastTelemetryAt,
                    }
                  : b
              )
            );
            if (d.packet) {
              setRecentPackets((prev) => [d.packet, ...prev].slice(0, 35));
            }
            return;
          }

          if (msg.type === 'bin:deadzone') {
            setBins((prev) =>
              prev.map((b) =>
                b.id === msg.data.binId
                  ? { ...b, networkStatus: 'dead_zone', lastRssi: null, receivingGatewayIds: [] }
                  : b
              )
            );
            return;
          }

          if (msg.type === 'bin:collected' || msg.type === 'bin:updated') {
            const updatedBin = msg.data as Bin;
            setBins((prev) => prev.map((b) => (b.id === updatedBin.id ? updatedBin : b)));
            return;
          }

          if (msg.type === 'bin:created') {
            setBins((prev) => (prev.some((b) => b.id === msg.data.id) ? prev : [...prev, msg.data]));
            return;
          }

          if (msg.type === 'bin:deleted') {
            setBins((prev) => prev.filter((b) => b.id !== msg.data.binId));
            setSelectedBinId((prev) => {
              if (prev === msg.data.binId) {
                setPlacementMode((m) => (m === 'move_bin' ? 'none' : m));
                return null;
              }
              return prev;
            });
            return;
          }

          if (msg.type === 'site:updated') {
            const updatedSite = msg.data as Site;
            setCurrentSite((prev) => (prev && prev.id === updatedSite.id ? updatedSite : prev));
            setSites((prev) => prev.map((s) => (s.id === updatedSite.id ? updatedSite : s)));
            return;
          }

          if (msg.type === 'truck:created') {
            const trk = msg.data as Truck;
            setTrucks((prev) => (prev.some((t) => t.id === trk.id) ? prev : [...prev, trk]));
            return;
          }

          if (msg.type === 'truck:deleted') {
            const { truckId } = msg.data as { truckId: string };
            setTrucks((prev) => prev.filter((t) => t.id !== truckId));
            setTruckPositions((prev) => prev.filter((p) => p.truckId !== truckId));
            return;
          }

          if (msg.type === 'route:updated') {
            const r = msg.data as RoutePlan | null;
            setActiveRoute(r && r.status === 'active' ? r : null);
            return;
          }

          if (msg.type === 'truck:position') {
            const pos = msg.data as LiveTruckPosition;
            setTruckPositions((prev) => {
              const filtered = prev.filter((p) => p.truckId !== pos.truckId);
              return [...filtered, pos];
            });
            return;
          }

          if (msg.type === 'alert:created') {
            const al = msg.data as AlertItem;
            setAlerts((prev) => [al, ...prev]);
            if (al.severity === 'critical' || al.alertType === 'OVERFLOW') {
              setLiveToastAlert(al);
            }
            return;
          }

          if (msg.type === 'alert:updated') {
            const al = msg.data as AlertItem;
            setAlerts((prev) => prev.map((x) => (x.id === al.id ? al : x)));
            return;
          }

          if (
            msg.type === 'gateway:updated' ||
            msg.type === 'gateway:deleted' ||
            msg.type === 'site:reload_requested'
          ) {
            if (selectedSiteId) loadSiteOverview(selectedSiteId);
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = (ev) => {
        if (ev.code === 4001 || ev.code === 4002) {
          setStoredToken(null);
          setUser(null);
          return;
        }
        if (!closedIntentionally) {
          reconnectTimer = setTimeout(connectWs, 2500);
        }
      };
    };

    connectWs();
    return () => {
      closedIntentionally = true;
      clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [user, selectedSiteId, loadSiteOverview]);

  // Load selected bin historical telemetry sparkline
  useEffect(() => {
    if (!selectedBinId || !selectedSiteId) {
      setSelectedBinHistory([]);
      return;
    }
    apiFetch<{ telemetry: any[] }>(`/api/sites/${selectedSiteId}/bins/${selectedBinId}/telemetry`)
      .then((r) => setSelectedBinHistory(r.telemetry))
      .catch(() => setSelectedBinHistory([]));
  }, [selectedBinId, selectedSiteId]);

  const handleMoveBin = async (binId: string, coords: LatLng) => {
    if (!currentSite) return;
    try {
      const res = await apiFetch<{ bin: Bin }>(`/api/sites/${currentSite.id}/bins/${binId}`, {
        method: 'PATCH',
        body: JSON.stringify({ lat: coords.lat, lng: coords.lng }),
      });
      setBins((prev) => prev.map((b) => (b.id === binId ? res.bin : b)));
      setPlacementMode('none');
    } catch (err) {
      console.error('Move bin error:', err);
    }
  };

  const handleMapPickLocation = async (coords: LatLng) => {
    if (!currentSite) return;
    if (placementMode === 'move_depot') {
      try {
        await apiFetch(`/api/sites/${currentSite.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ depotLat: coords.lat, depotLng: coords.lng }),
        });
        setPlacementMode('none');
        loadSiteOverview(currentSite.id);
      } catch (err) {
        console.error('Move depot error:', err);
      }
      return;
    }
    if (placementMode === 'move_bin' && selectedBinId) {
      await handleMoveBin(selectedBinId, coords);
      return;
    }
    setPendingCoords(coords);
  };

  if (booting) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center text-slate-400 text-sm">
        Loading BinPulse Cloud...
      </div>
    );
  }

  if (!user) {
    return (
      <LoginScreen
        lang={lang}
        onToggleLang={toggleLang}
        onAuthenticated={(u, s) => {
          setUser(u);
          setSites(s);
          if (s.length > 0) setSelectedSiteId(s[0].id);
        }}
      />
    );
  }

  const canConfigSite = user.role === 'SUPER_ADMIN' || user.role === 'SITE_ADMIN';
  const isSuperAdmin = user.role === 'SUPER_ADMIN';
  const selectedBin = selectedBinId ? bins.find((b) => b.id === selectedBinId) ?? null : null;

  const fullBinsCount = bins.filter((b) => b.fillPct >= (currentSite?.fullThresholdPct ?? 80)).length;
  const deadZoneCount = bins.filter((b) => b.networkStatus === 'dead_zone').length;
  const avgFill = bins.length > 0 ? Math.round(bins.reduce((s, b) => s + b.fillPct, 0) / bins.length) : 0;

  return (
    <div className="h-screen flex flex-col bg-slate-950 text-slate-100 overflow-hidden">
      {/* Top SaaS Command Header */}
      <header className="h-14 px-4 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center shrink-0">
            <Radio className="w-4 h-4 text-emerald-400" />
          </div>
          <span className="font-bold text-base tracking-tight hidden sm:inline">BinPulse</span>

          {/* Site Selector ONLY for SUPER_ADMIN; static site title for roles below SUPER_ADMIN */}
          {isSuperAdmin ? (
            <>
              <select
                value={selectedSiteId ?? ''}
                onChange={(e) => setSelectedSiteId(e.target.value)}
                className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-xs font-semibold text-white max-w-[260px] truncate"
              >
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {lang === 'th' ? s.nameTh : s.nameEn}
                  </option>
                ))}
              </select>

              <button
                onClick={() => setShowCreateSiteModal(true)}
                className="hidden md:flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-purple-500/20 hover:bg-purple-500/30 border border-purple-500/40 text-purple-200 text-xs font-semibold"
              >
                <Building2 className="w-3.5 h-3.5" />
                {tr(lang, '+ New Site', '+ เพิ่มไซต์ลูกค้า')}
              </button>
            </>
          ) : (
            currentSite && (
              <div className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-semibold text-emerald-300 truncate max-w-[280px]">
                {lang === 'th' ? currentSite.nameTh : currentSite.nameEn}
              </div>
            )
          )}
        </div>

        {/* Live Fleet KPI Pills */}
        {currentSite && (
          <div className="hidden xl:flex items-center gap-2 text-xs">
            <div className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800">
              <span className="text-slate-400">{tr(lang, 'Smart Bins:', 'ถังทั้งหมด:')}</span>{' '}
              <strong className="text-white">{bins.length}</strong>
            </div>
            <div className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800">
              <span className="text-slate-400">{tr(lang, 'Full Now:', 'เต็มแล้ว:')}</span>{' '}
              <strong className={fullBinsCount > 0 ? 'text-red-400' : 'text-emerald-400'}>{fullBinsCount}</strong>
            </div>
            <div className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800">
              <span className="text-slate-400">{tr(lang, 'Avg Fill:', 'เฉลี่ย:')}</span>{' '}
              <strong className="text-amber-300">{avgFill}%</strong>
            </div>
            {deadZoneCount > 0 && (
              <div className="px-2.5 py-1 rounded-lg bg-red-950/50 border border-red-500/40 text-red-300 font-semibold">
                ⚠️ {deadZoneCount} Dead Zone
              </div>
            )}
          </div>
        )}

        {/* Right User Role Badge + PWA Link + Lang + Logout */}
        <div className="flex items-center gap-2 shrink-0">
          {getCollectorPwaUrl() && (
            <a
              href={getCollectorPwaUrl()!}
              target="_blank"
              rel="noreferrer"
              title="Open Mobile Collector Driver PWA (:4522)"
              className="hidden md:flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 hover:border-sky-500/50 text-sky-300 text-xs"
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>Driver PWA</span>
            </a>
          )}

          <div className="hidden sm:flex flex-col items-end leading-tight px-2">
            <span className="text-xs font-semibold text-white">{user.fullName}</span>
            <span
              className={`text-[10px] font-mono px-1.5 rounded ${
                user.role === 'SUPER_ADMIN'
                  ? 'bg-purple-500/20 text-purple-300'
                  : user.role === 'SITE_ADMIN'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-sky-500/20 text-sky-300'
              }`}
            >
              {user.role}
            </span>
          </div>

          <button
            onClick={toggleLang}
            className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 hover:bg-slate-800 text-xs font-semibold flex items-center gap-1"
          >
            <Globe className="w-3.5 h-3.5 text-emerald-400" />
            {lang.toUpperCase()}
          </button>

          <button
            onClick={() => {
              setStoredToken(null);
              setUser(null);
            }}
            title={tr(lang, 'Sign Out', 'ออกจากระบบ')}
            className="p-2 rounded-lg bg-slate-950 border border-slate-800 hover:border-red-500/50 text-slate-400 hover:text-red-300"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Critical Real-Time Toast Alarm Banner */}
      {liveToastAlert && (
        <div className="bg-red-600 text-white px-4 py-2 flex items-center justify-between text-xs font-semibold animate-pulse shrink-0">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              {lang === 'th' ? liveToastAlert.titleTh : liveToastAlert.titleEn} — {liveToastAlert.detail}
            </span>
          </div>
          <button onClick={() => setLiveToastAlert(null)} className="p-1 hover:bg-red-700 rounded">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Split Workspace: Map + Right Operational Sidebar */}
      {currentSite ? (
        <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
          <div className="relative flex-1 min-h-[380px]">
            {/* Map Floating Action Toolbar */}
            <div className="absolute top-3 left-3 z-[450] flex flex-wrap items-center gap-2">
              <button
                onClick={() => setShowRfCoverage((v) => !v)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border backdrop-blur flex items-center gap-1.5 shadow-lg ${
                  showRfCoverage
                    ? 'bg-slate-900/95 border-emerald-500/50 text-emerald-300'
                    : 'bg-slate-900/85 border-slate-700 text-slate-300'
                }`}
              >
                {showRfCoverage ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                {tr(lang, 'LoRaWAN RF Rings', 'รัศมีคลื่นเกตเวย์')}
              </button>

              {/* Modular Asset Provisioning Buttons — STRICTLY for SITE_ADMIN & SUPER_ADMIN */}
              {canConfigSite && (
                <>
                  <button
                    onClick={() => setPlacementMode((m) => (m === 'add_bin' ? 'none' : 'add_bin'))}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold border backdrop-blur flex items-center gap-1 shadow-lg ${
                      placementMode === 'add_bin'
                        ? 'bg-emerald-500 text-slate-950 border-emerald-300'
                        : 'bg-slate-900/95 border-slate-700 hover:border-emerald-500/50 text-white'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {tr(lang, 'Add Trash Can', 'เพิ่มถังขยะ')}
                  </button>

                  <button
                    onClick={() => setPlacementMode((m) => (m === 'add_gateway' ? 'none' : 'add_gateway'))}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold border backdrop-blur flex items-center gap-1 shadow-lg ${
                      placementMode === 'add_gateway'
                        ? 'bg-emerald-500 text-slate-950 border-emerald-300'
                        : 'bg-slate-900/95 border-slate-700 hover:border-emerald-500/50 text-white'
                    }`}
                  >
                    <Radio className="w-3.5 h-3.5" />
                    {tr(lang, 'Add Gateway', 'เพิ่มเกตเวย์')}
                  </button>

                  <button
                    onClick={() => setPlacementMode((m) => (m === 'move_depot' ? 'none' : 'move_depot'))}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold border backdrop-blur flex items-center gap-1 shadow-lg ${
                      placementMode === 'move_depot'
                        ? 'bg-sky-500 text-slate-950 border-sky-300'
                        : 'bg-slate-900/95 border-slate-700 hover:border-sky-500/50 text-slate-200'
                    }`}
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    {tr(lang, 'Move Depot', 'ย้ายจุดจอดรถ')}
                  </button>
                </>
              )}
            </div>

            <InteractiveMap
              lang={lang}
              site={currentSite}
              bins={bins}
              gateways={gateways}
              activeRoute={activeRoute}
              truckPositions={truckPositions}
              selectedBinId={selectedBinId}
              canConfigSite={canConfigSite}
              showRfCoverage={showRfCoverage}
              placementMode={placementMode}
              onSelectBin={(id) => setSelectedBinId(id)}
              onMapPickLocation={handleMapPickLocation}
              onMoveBin={handleMoveBin}
            />

            {/* Selected Smart Bin Telemetry Inspector Card */}
            {selectedBin && (
              <div className="absolute bottom-14 right-3 left-3 sm:left-auto sm:w-96 z-[460] bg-slate-900/95 backdrop-blur-md border border-slate-700 rounded-2xl shadow-2xl p-4 space-y-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-bold text-sm text-white flex items-center gap-2">
                      <span>{selectedBin.code}</span>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-emerald-300">
                        {selectedBin.zoneType}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300">
                      {lang === 'th' ? selectedBin.nameTh : selectedBin.nameEn}
                    </p>
                    <p className="text-[10px] font-mono text-slate-400 mt-0.5">
                      Pod: {selectedBin.serialNumber} • DevEUI: {selectedBin.devEui}
                    </p>
                  </div>
                  <button onClick={() => setSelectedBinId(null)} className="text-slate-400 hover:text-white">
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Fill Progress Bar */}
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-400">
                      A02YYUW Ultrasonic: <strong className="text-white">{selectedBin.distanceMm} mm</strong> /{' '}
                      {selectedBin.binHeightMm} mm
                    </span>
                    <strong className={selectedBin.fillPct >= 80 ? 'text-red-400 text-sm' : 'text-emerald-400 text-sm'}>
                      {selectedBin.fillPct}%
                    </strong>
                  </div>
                  <div className="w-full h-2.5 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        selectedBin.fillPct >= 80
                          ? 'bg-red-500'
                          : selectedBin.fillPct >= 60
                          ? 'bg-amber-500'
                          : 'bg-emerald-500'
                      }`}
                      style={{ width: `${selectedBin.fillPct}%` }}
                    />
                  </div>
                </div>

                {/* Forecast & Hardware Grid */}
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="p-2 rounded-xl bg-slate-950 border border-slate-800">
                    <div className="text-[10px] text-slate-400">{tr(lang, 'Est. Full (80%)', 'คาดว่าจะเต็ม')}</div>
                    <div className="font-bold text-amber-300 mt-0.5">
                      {formatEtaRelative(selectedBin.estFullAt, lang)}
                    </div>
                  </div>
                  <div className="p-2 rounded-xl bg-slate-950 border border-slate-800">
                    <div className="text-[10px] text-slate-400">Temp / Bat</div>
                    <div className={`font-bold mt-0.5 ${selectedBin.tempC >= 60 ? 'text-red-400' : 'text-white'}`}>
                      {selectedBin.tempC}°C • {(selectedBin.vbatMv / 1000).toFixed(2)}V
                    </div>
                  </div>
                  <div className="p-2 rounded-xl bg-slate-950 border border-slate-800">
                    <div className="text-[10px] text-slate-400">LoRa Link</div>
                    <div className="font-bold text-sky-300 mt-0.5">
                      {selectedBin.networkStatus === 'dead_zone'
                        ? 'Dead Zone'
                        : `SF${selectedBin.lastSf ?? 7} (${selectedBin.lastRssi ?? -95}dBm)`}
                    </div>
                  </div>
                </div>

                {/* Mini Telemetry Sparkline Bars */}
                {selectedBinHistory.length > 1 && (
                  <div className="space-y-1">
                    <div className="text-[10px] text-slate-400 flex justify-between">
                      <span>{tr(lang, 'Recent TimescaleDB Fill History', 'ประวัติระดับขยะย้อนหลัง (TimescaleDB)')}</span>
                      <span>+{selectedBin.fillRatePctHr}%/hr</span>
                    </div>
                    <div className="h-10 flex items-end gap-1 bg-slate-950 p-1.5 rounded-lg border border-slate-800">
                      {selectedBinHistory.slice(-18).map((pt, idx) => (
                        <div
                          key={idx}
                          title={`${pt.fillPct}% at ${new Date(pt.recordedAt).toLocaleTimeString()}`}
                          className="flex-1 bg-emerald-500/70 rounded-sm min-h-[3px]"
                          style={{ height: `${Math.max(8, pt.fillPct)}%` }}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {canConfigSite && (
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800">
                    <button
                      onClick={() => setPlacementMode((m) => (m === 'move_bin' ? 'none' : 'move_bin'))}
                      className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition ${
                        placementMode === 'move_bin'
                          ? 'bg-emerald-500 text-slate-950 border-emerald-300'
                          : 'bg-slate-800 hover:bg-slate-700 text-emerald-300 border-slate-700'
                      }`}
                    >
                      <Move className="w-3.5 h-3.5" />
                      {placementMode === 'move_bin'
                        ? tr(lang, 'Click New Spot on Map...', 'คลิกจุดใหม่บนแผนที่...')
                        : tr(lang, 'Move Bin Location', 'ย้ายตำแหน่งถังขยะ')}
                    </button>

                    <button
                      onClick={async () => {
                        try {
                          await apiFetch(`/api/sites/${currentSite.id}/bins/${selectedBin.id}`, {
                            method: 'DELETE',
                          });
                          setSelectedBinId(null);
                          setPlacementMode('none');
                          loadSiteOverview(currentSite.id);
                        } catch (err) {
                          console.error('Remove bin error:', err);
                        }
                      }}
                      className="flex items-center gap-1 text-[11px] text-red-400 hover:text-red-300"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {tr(lang, 'Remove Bin', 'ลบจุดถังขยะ')}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <RightPanels
            lang={lang}
            user={user}
            site={currentSite}
            bins={bins}
            gateways={gateways}
            trucks={trucks}
            collectors={collectors}
            activeRoute={activeRoute}
            alerts={alerts}
            recentPackets={recentPackets}
            onRefreshOverview={() => loadSiteOverview(currentSite.id)}
            onSelectBin={(id) => setSelectedBinId(id)}
          />
        </div>
      ) : (
        <div className="flex-1 flex items-center justify-center text-slate-400 text-sm">
          No sites assigned to your account.
        </div>
      )}

      {/* Modals */}
      {currentSite && placementMode === 'add_bin' && pendingCoords && (
        <AddBinModal
          lang={lang}
          site={currentSite}
          coords={pendingCoords}
          onClose={() => {
            setPendingCoords(null);
            setPlacementMode('none');
          }}
          onCreated={() => {
            setPendingCoords(null);
            setPlacementMode('none');
            loadSiteOverview(currentSite.id);
          }}
        />
      )}

      {currentSite && placementMode === 'add_gateway' && pendingCoords && (
        <AddGatewayModal
          lang={lang}
          site={currentSite}
          coords={pendingCoords}
          onClose={() => {
            setPendingCoords(null);
            setPlacementMode('none');
          }}
          onCreated={() => {
            setPendingCoords(null);
            setPlacementMode('none');
            loadSiteOverview(currentSite.id);
          }}
        />
      )}

      {showCreateSiteModal && isSuperAdmin && (
        <CreateSiteModal
          lang={lang}
          onClose={() => setShowCreateSiteModal(false)}
          onCreated={(newSite) => {
            setShowCreateSiteModal(false);
            setSites((prev) => [...prev, newSite]);
            setSelectedSiteId(newSite.id);
          }}
        />
      )}
    </div>
  );
};
