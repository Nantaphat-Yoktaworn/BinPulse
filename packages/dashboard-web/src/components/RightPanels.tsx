import React, { useEffect, useState } from 'react';
import {
  Route as RouteIcon,
  Radio,
  Bell,
  Settings,
  Zap,
  CheckCircle2,
  SkipForward,
  Trash2,
  Play,
  Pause,
  Flame,
  BatteryWarning,
  Utensils,
  RotateCcw,
  Plus,
  Send,
  Users,
  Truck as TruckIcon,
} from 'lucide-react';
import type {
  AlertItem,
  AuthUser,
  Bin,
  Gateway,
  LiveMqttPacketView,
  RoutePlan,
  SimulationState,
  Site,
  Truck,
  UserRole,
} from '@binpulse/shared';
import { apiFetch } from '../api';
import { tr, type Lang } from '../i18n';

interface CollectorRef {
  id: string;
  fullName: string;
  email: string;
  assignedTruckId: string | null;
}

interface Props {
  lang: Lang;
  user: AuthUser;
  site: Site;
  bins: Bin[];
  gateways: Gateway[];
  trucks: Truck[];
  collectors: CollectorRef[];
  activeRoute: RoutePlan | null;
  alerts: AlertItem[];
  recentPackets: LiveMqttPacketView[];
  simState: SimulationState | null;
  onRefreshOverview: () => void;
  onSelectBin: (binId: string) => void;
}

export const RightPanels: React.FC<Props> = ({
  lang,
  user,
  site,
  bins,
  gateways,
  trucks,
  collectors,
  activeRoute,
  alerts,
  recentPackets,
  simState,
  onRefreshOverview,
  onSelectBin,
}) => {
  const canConfigSite = user.role === 'SUPER_ADMIN' || user.role === 'SITE_ADMIN';
  const isSuperAdmin = user.role === 'SUPER_ADMIN';

  const [activeTab, setActiveTab] = useState<'route' | 'wsn' | 'alerts' | 'config' | 'sim'>('route');

  // Route Planning Controls
  const [shiftWindowHours, setShiftWindowHours] = useState<number>(6);
  const [enableCapacitySplit, setEnableCapacitySplit] = useState<boolean>(true);
  const [planning, setPlanning] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [routeHistory, setRouteHistory] = useState<RoutePlan[]>([]);

  // Site Config & Team State (SITE_ADMIN / SUPER_ADMIN)
  const [webhookUrl, setWebhookUrl] = useState(site.webhookUrl ?? '');
  const [fullThreshold, setFullThreshold] = useState(site.fullThresholdPct);
  const [allowSelfDispatch, setAllowSelfDispatch] = useState(site.allowDriverSelfDispatch);
  const [webhookStatusMsg, setWebhookStatusMsg] = useState<string | null>(null);
  const [siteUsers, setSiteUsers] = useState<any[]>([]);

  // New Truck Form
  const [newTruckName, setNewTruckName] = useState('');
  const [newTruckPlate, setNewTruckPlate] = useState('');
  const [newTruckCap, setNewTruckCap] = useState(2400);

  // New User Form
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserName, setNewUserName] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('COLLECTOR');
  const [newUserTruckId, setNewUserTruckId] = useState('');

  // Super Admin Overview
  const [platformStats, setPlatformStats] = useState<any>(null);
  const [batchLoading, setBatchLoading] = useState(false);

  useEffect(() => {
    setWebhookUrl(site.webhookUrl ?? '');
    setFullThreshold(site.fullThresholdPct);
    setAllowSelfDispatch(site.allowDriverSelfDispatch);
  }, [site]);

  useEffect(() => {
    apiFetch<{ routes: RoutePlan[] }>(`/api/sites/${site.id}/routes/history`)
      .then((r) => setRouteHistory(r.routes))
      .catch(() => {});
  }, [site.id, activeRoute?.status]);

  useEffect(() => {
    if (activeTab === 'config' && canConfigSite) {
      apiFetch<{ users: any[] }>(`/api/sites/${site.id}/users`)
        .then((r) => setSiteUsers(r.users))
        .catch(() => {});
    }
    if (activeTab === 'sim' && isSuperAdmin) {
      apiFetch(`/api/admin/overview`)
        .then((r) => setPlatformStats(r.stats))
        .catch(() => {});
    }
  }, [activeTab, site.id, canConfigSite, isSuperAdmin]);

  const openAlertsCount = alerts.filter((a) => a.status !== 'resolved').length;

  const handlePlanRoute = async (replaceActive = false) => {
    setRouteError(null);
    setPlanning(true);
    try {
      await apiFetch(`/api/sites/${site.id}/routes/plan`, {
        method: 'POST',
        body: JSON.stringify({
          shiftWindowHours,
          enableCapacitySplit,
          replaceActive,
        }),
      });
      onRefreshOverview();
    } catch (err: any) {
      setRouteError(err.message);
    } finally {
      setPlanning(false);
    }
  };

  const handleCollectStop = async (binId: string) => {
    if (!activeRoute) return;
    await apiFetch(`/api/sites/${site.id}/routes/${activeRoute.id}/stops/${binId}/collect`, {
      method: 'POST',
    });
    onRefreshOverview();
  };

  const handleSkipStop = async (binId: string) => {
    if (!activeRoute) return;
    await apiFetch(`/api/sites/${site.id}/routes/${activeRoute.id}/stops/${binId}/skip`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'dispatcher_skip' }),
    });
    onRefreshOverview();
  };

  const handleFinishRoute = async () => {
    if (!activeRoute) return;
    await apiFetch(`/api/sites/${site.id}/routes/${activeRoute.id}/finish`, { method: 'POST' });
    onRefreshOverview();
  };

  const handleCancelRoute = async () => {
    if (!activeRoute) return;
    await apiFetch(`/api/sites/${site.id}/routes/${activeRoute.id}/cancel`, { method: 'POST' });
    onRefreshOverview();
  };

  const handleAssignCollector = async (tripId: string, collectorId: string) => {
    if (!activeRoute) return;
    await apiFetch(`/api/sites/${site.id}/routes/${activeRoute.id}/trips/${tripId}/assign`, {
      method: 'PATCH',
      body: JSON.stringify({ collectorId: collectorId || null }),
    });
    onRefreshOverview();
  };

  const sendSimCmd = async (cmd: Record<string, any>) => {
    await apiFetch('/api/admin/sim/command', {
      method: 'POST',
      body: JSON.stringify({ siteId: site.id, ...cmd }),
    });
    if (cmd.action === 'reset_site_bins') {
      setTimeout(onRefreshOverview, 400);
    }
  };

  return (
    <aside className="w-full lg:w-[430px] xl:w-[460px] h-full bg-slate-900 border-l border-slate-800 flex flex-col overflow-hidden">
      {/* Navigation Tabs */}
      <div className="flex border-b border-slate-800 bg-slate-950/70 text-[11px] font-semibold">
        <button
          onClick={() => setActiveTab('route')}
          className={`flex-1 py-2.5 flex items-center justify-center gap-1 border-b-2 transition ${
            activeTab === 'route'
              ? 'border-emerald-400 text-emerald-300 bg-slate-900'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <RouteIcon className="w-3.5 h-3.5" />
          {tr(lang, 'Routes & ROI', 'เส้นทาง & ROI')}
        </button>

        <button
          onClick={() => setActiveTab('wsn')}
          className={`flex-1 py-2.5 flex items-center justify-center gap-1 border-b-2 transition ${
            activeTab === 'wsn'
              ? 'border-emerald-400 text-emerald-300 bg-slate-900'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <Radio className="w-3.5 h-3.5" />
          WSN / MQTT
        </button>

        <button
          onClick={() => setActiveTab('alerts')}
          className={`flex-1 py-2.5 flex items-center justify-center gap-1 border-b-2 transition relative ${
            activeTab === 'alerts'
              ? 'border-emerald-400 text-emerald-300 bg-slate-900'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <Bell className="w-3.5 h-3.5" />
          {tr(lang, 'Alerts', 'แจ้งเตือน')}
          {openAlertsCount > 0 && (
            <span className="px-1.5 py-0.2 rounded-full bg-red-500 text-white text-[10px]">
              {openAlertsCount}
            </span>
          )}
        </button>

        {canConfigSite && (
          <button
            onClick={() => setActiveTab('config')}
            className={`flex-1 py-2.5 flex items-center justify-center gap-1 border-b-2 transition ${
              activeTab === 'config'
                ? 'border-emerald-400 text-emerald-300 bg-slate-900'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            {tr(lang, 'Site Config', 'ตั้งค่าไซต์')}
          </button>
        )}

        {isSuperAdmin && (
          <button
            onClick={() => setActiveTab('sim')}
            className={`flex-1 py-2.5 flex items-center justify-center gap-1 border-b-2 transition ${
              activeTab === 'sim'
                ? 'border-purple-400 text-purple-300 bg-slate-900'
                : 'border-transparent text-purple-400/80 hover:text-purple-200'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            {tr(lang, 'Sim', 'จำลอง')}
          </button>
        )}
      </div>

      {/* Scrollable Tab Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        {/* ================= TAB 1: ROUTE & ROI ================= */}
        {activeTab === 'route' && (
          <>
            <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm text-white">
                  {tr(lang, 'Predictive Shift Route Optimizer', 'คำนวณเส้นทางเก็บขยะล่วงหน้า')}
                </h3>
                <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  OSRM + 2-opt + CVRP
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    {tr(lang, 'Shift Forecast Window', 'ช่วงเวลาพยากรณ์กะทำงาน')}
                  </label>
                  <select
                    value={shiftWindowHours}
                    onChange={(e) => setShiftWindowHours(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white"
                  >
                    <option value={0}>{tr(lang, 'Now Only (≥80% Full)', 'เฉพาะที่เต็มตอนนี้ (≥80%)')}</option>
                    <option value={6}>{tr(lang, 'Next 6 Hours (+Lunch/Peak)', 'ล่วงหน้า 6 ชม. (กันล้นระหว่างกะ)')}</option>
                    <option value={12}>{tr(lang, 'Next 12 Hours (Full Day)', 'ล่วงหน้า 12 ชม. (เต็มวัน)')}</option>
                    <option value={24}>{tr(lang, 'Next 24 Hours', 'ล่วงหน้า 24 ชม.')}</option>
                  </select>
                </div>

                <div className="flex flex-col justify-end">
                  <label className="flex items-center gap-2 p-2 rounded-lg bg-slate-900 border border-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={enableCapacitySplit}
                      onChange={(e) => setEnableCapacitySplit(e.target.checked)}
                      className="rounded accent-emerald-500"
                    />
                    <span className="text-[11px] text-slate-300">
                      {tr(lang, 'Truck Capacity Split (CVRP)', 'แบ่งรอบตามความจุรถ')}
                    </span>
                  </label>
                </div>
              </div>

              {routeError && (
                <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 text-[11px]">
                  {routeError}
                </div>
              )}

              <button
                onClick={() => handlePlanRoute(Boolean(activeRoute))}
                disabled={planning}
                className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-bold transition shadow-lg shadow-emerald-500/10"
              >
                {planning
                  ? tr(lang, 'Optimizing Street Matrix...', 'กำลังคำนวณเส้นทางถนนจริง...')
                  : activeRoute
                  ? tr(lang, 'Recalculate & Replace Active Route', 'คำนวณเส้นทางใหม่แทนที่รอบปัจจุบัน')
                  : tr(lang, 'Calculate & Dispatch Smart Route', 'เริ่มคำนวณและส่งเส้นทางให้คนขับ')}
              </button>
            </div>

            {/* Active Route View */}
            {activeRoute && (
              <div className="space-y-3">
                {/* Executive Business ROI Comparison Card */}
                <div className="p-3.5 rounded-2xl bg-gradient-to-br from-emerald-950/60 to-slate-950 border border-emerald-500/30 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                      {tr(lang, 'Executive ROI vs. Fixed All-Bin Tour', 'ผลประหยัดเทียบกับการวิ่งเก็บทุกถังแบบเดิม')}
                    </span>
                    <span className="text-[10px] text-slate-400">
                      {activeRoute.plannedDistanceKm} km vs {activeRoute.fixedBaselineKm} km
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-2 text-center">
                    <div className="p-2 rounded-xl bg-slate-950/80 border border-slate-800">
                      <div className="text-sm font-bold text-emerald-400">-{activeRoute.distanceSavedKm}</div>
                      <div className="text-[10px] text-slate-400">km saved</div>
                    </div>
                    <div className="p-2 rounded-xl bg-slate-950/80 border border-slate-800">
                      <div className="text-sm font-bold text-sky-400">-{activeRoute.timeSavedMin}m</div>
                      <div className="text-[10px] text-slate-400">{tr(lang, 'Time', 'เวลา')}</div>
                    </div>
                    <div className="p-2 rounded-xl bg-slate-950/80 border border-slate-800">
                      <div className="text-sm font-bold text-amber-300">฿{activeRoute.fuelSavedThb}</div>
                      <div className="text-[10px] text-slate-400">{tr(lang, 'Fuel', 'ค่าเชื้อเพลิง')}</div>
                    </div>
                    <div className="p-2 rounded-xl bg-slate-950/80 border border-slate-800">
                      <div className="text-sm font-bold text-teal-300">-{activeRoute.co2SavedKg}kg</div>
                      <div className="text-[10px] text-slate-400">CO₂</div>
                    </div>
                  </div>
                </div>

                {/* Trips & Stops */}
                {activeRoute.trips.map((trip) => {
                  const doneCount = trip.stops.filter((s) => s.status !== 'pending').length;
                  return (
                    <div key={trip.id} className="p-3 rounded-2xl bg-slate-950 border border-slate-800 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-white">
                            Trip #{trip.tripNumber} — {trip.truckName || 'Truck'}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {trip.plannedDistanceKm} km • ~{trip.plannedDurationMin} min • {trip.plannedLoadLiters}/
                            {trip.truckCapacityLiters} L ({doneCount}/{trip.stops.length})
                          </div>
                        </div>

                        <select
                          value={trip.assignedCollectorId ?? ''}
                          onChange={(e) => handleAssignCollector(trip.id, e.target.value)}
                          className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-[11px] text-emerald-300 max-w-[155px]"
                        >
                          <option value="">{tr(lang, 'Unassigned Driver', 'ยังไม่ระบุคนขับ')}</option>
                          {collectors.map((c) => (
                            <option key={c.id} value={c.id}>
                              🚛 {c.fullName}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                        {trip.stops.map((st) => (
                          <div
                            key={st.id}
                            onClick={() => onSelectBin(st.binId)}
                            className={`p-2 rounded-xl border flex items-center justify-between gap-2 cursor-pointer transition ${
                              st.status === 'collected'
                                ? 'bg-emerald-950/30 border-emerald-800/50 opacity-75'
                                : st.status === 'skipped'
                                ? 'bg-slate-900/50 border-slate-800 opacity-60'
                                : 'bg-slate-900 border-slate-700 hover:border-slate-500'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-white truncate flex items-center gap-1.5">
                                <span className="px-1.5 py-0.2 rounded bg-slate-800 text-[10px] font-mono">
                                  #{st.stopOrder}
                                </span>
                                <span>{st.binCode}</span>
                                {st.selectionReason === 'PREDICTED_OVERFLOW' && (
                                  <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                                    {tr(lang, 'Forecast', 'คาดว่าจะเต็ม')} ({st.fillAtStart}%→{st.predictedFillAtWindow}%)
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-slate-400 truncate">
                                {lang === 'th' ? st.binNameTh : st.binNameEn} • {st.fillAtStart}% (~{st.estLiters}L)
                              </div>
                            </div>

                            {st.status === 'pending' ? (
                              <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                                <button
                                  onClick={() => handleCollectStop(st.binId)}
                                  title={tr(lang, 'Mark Collected (0%)', 'เก็บแล้ว (รีเซ็ต 0%)')}
                                  className="p-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500 text-emerald-300 hover:text-slate-950 transition"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => handleSkipStop(st.binId)}
                                  title={tr(lang, 'Skip Stop', 'ข้ามจุดนี้')}
                                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
                                >
                                  <SkipForward className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                                  st.status === 'collected'
                                    ? 'bg-emerald-500/20 text-emerald-300'
                                    : 'bg-slate-800 text-slate-400'
                                }`}
                              >
                                {st.status === 'collected' ? tr(lang, 'Collected ✓', 'เก็บแล้ว ✓') : tr(lang, 'Skipped', 'ข้าม')}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}

                <div className="flex gap-2">
                  <button
                    onClick={handleFinishRoute}
                    className="flex-1 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold"
                  >
                    {tr(lang, 'Finish Shift & Build Summary', 'จบรอบและสรุปผล')}
                  </button>
                  <button
                    onClick={handleCancelRoute}
                    className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-red-500/20 text-slate-300 hover:text-red-300"
                  >
                    {tr(lang, 'Cancel', 'ยกเลิก')}
                  </button>
                </div>
              </div>
            )}

            {/* Recent Shift Summaries */}
            {routeHistory.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-slate-800">
                <h4 className="font-bold text-slate-300">
                  {tr(lang, 'Completed Shift Summaries', 'ประวัติสรุปรอบการเก็บล่าสุด')}
                </h4>
                {routeHistory.slice(0, 4).map((rh) => (
                  <div key={rh.id} className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="font-semibold text-emerald-300">
                        {new Date(rh.finishedAt || rh.startedAt).toLocaleString()}
                      </span>
                      <span className="text-slate-400">
                        {rh.summary?.collectedCount ?? 0}/{rh.summary?.plannedCount ?? 0}{' '}
                        {tr(lang, 'bins', 'ถัง')}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-300 flex flex-wrap gap-x-3">
                      <span>{tr(lang, 'Actual:', 'วิ่งจริง:')} {rh.summary?.actualDistanceKm ?? rh.plannedDistanceKm} km</span>
                      <span>• {tr(lang, 'Waste:', 'ปริมาณขยะ:')} {rh.summary?.wasteCollectedLiters ?? 0} L</span>
                      <span className="text-emerald-400">• Saved ฿{rh.fuelSavedThb}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {/* ================= TAB 2: WSN & LIVE MQTT INSPECTOR ================= */}
        {activeTab === 'wsn' && (
          <>
            <div className="space-y-2">
              <h3 className="font-bold text-sm text-white flex items-center justify-between">
                <span>{tr(lang, 'LoRaWAN AS923 Gateways', 'สถานีเกตเวย์ LoRaWAN (AS923)')}</span>
                <span className="text-[11px] text-emerald-400 font-normal">
                  {gateways.filter((g) => g.isOnline).length}/{gateways.length} Online
                </span>
              </h3>

              {gateways.map((gw) => (
                <div key={gw.id} className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-white truncate">📡 {gw.name}</div>
                    <div className="text-[10px] font-mono text-slate-400">
                      EUI: {gw.gatewayEui} • H:{gw.antennaHeightM}m • {gw.envProfile}
                    </div>
                    <div className="text-[10px] text-emerald-300 mt-0.5">
                      SF7–8: {((gw.coverage?.sf7To8Meters ?? 0) / 1000).toFixed(2)}km | Max SF12:{' '}
                      {((gw.coverage?.sf11To12Meters ?? 0) / 1000).toFixed(2)}km
                    </div>
                  </div>
                  {canConfigSite && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={async () => {
                          await apiFetch(`/api/sites/${site.id}/gateways/${gw.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ isOnline: !gw.isOnline }),
                          });
                          onRefreshOverview();
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border ${
                          gw.isOnline
                            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                            : 'bg-red-500/20 text-red-300 border-red-500/40'
                        }`}
                      >
                        {gw.isOnline ? 'ONLINE' : 'OUTAGE'}
                      </button>
                      <button
                        onClick={async () => {
                          await apiFetch(`/api/sites/${site.id}/gateways/${gw.id}`, { method: 'DELETE' });
                          onRefreshOverview();
                        }}
                        className="p-1.5 rounded-lg bg-slate-900 hover:bg-red-500/20 text-slate-400 hover:text-red-300"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="space-y-2 pt-2 border-t border-slate-800">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm text-white">
                  {tr(lang, 'Live ChirpStack MQTT Uplink Stream', 'สตรีมข้อมูล MQTT จากเซนเซอร์สด')}
                </h3>
                <span className="text-[10px] font-mono text-emerald-400 animate-pulse">● TCP :1883</span>
              </div>

              {recentPackets.length === 0 ? (
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-slate-400 text-center">
                  {tr(lang, 'Waiting for next LoRaWAN ALOHA uplink...', 'กำลังรอแพ็กเก็ต LoRaWAN รอบถัดไป...')}
                </div>
              ) : (
                <div className="space-y-2">
                  {recentPackets.map((pkt) => (
                    <div
                      key={pkt.id}
                      onClick={() => onSelectBin(pkt.binId)}
                      className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 hover:border-slate-600 cursor-pointer space-y-1 font-mono text-[10px]"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-emerald-300">{pkt.binCode}</span>
                        <span className="text-slate-400">
                          {pkt.frequencyMhz} MHz • SF{pkt.sf} • {pkt.bestRssi} dBm ({pkt.gatewayCount} GW)
                        </span>
                      </div>
                      <div className="text-sky-300 truncate">HEX[10B]: {pkt.dataHex}</div>
                      <div className="text-slate-300 flex justify-between">
                        <span>
                          Fill:{pkt.decoded.fillPct}% ({pkt.decoded.distanceMm}mm)
                        </span>
                        <span>Temp:{pkt.decoded.tempC}°C</span>
                        <span>Bat:{(pkt.decoded.vbatMv / 1000).toFixed(2)}V</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {/* ================= TAB 3: ALERTS CENTER ================= */}
        {activeTab === 'alerts' && (
          <div className="space-y-2.5">
            <h3 className="font-bold text-sm text-white">
              {tr(lang, 'Sensor & Network Incident Feed', 'รายการแจ้งเตือนเหตุผิดปกติ')}
            </h3>
            {alerts.length === 0 ? (
              <div className="p-6 rounded-xl bg-slate-950 border border-slate-800 text-center text-slate-400">
                {tr(lang, 'All bins & gateways nominal — zero active incidents.', 'ระบบปกติ ไม่มีเหตุแจ้งเตือนค้างอยู่')}
              </div>
            ) : (
              alerts.map((al) => (
                <div
                  key={al.id}
                  className={`p-3 rounded-xl border space-y-1.5 ${
                    al.status === 'resolved'
                      ? 'bg-slate-950/50 border-slate-800 opacity-60'
                      : al.severity === 'critical'
                      ? 'bg-red-950/35 border-red-500/50'
                      : 'bg-amber-950/25 border-amber-500/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-white">
                      {al.severity === 'critical' ? '🚨 ' : '⚠️ '}
                      {lang === 'th' ? al.titleTh : al.titleEn}
                    </span>
                    <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-slate-900 text-slate-300">
                      {al.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-300">{al.detail}</p>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[10px] text-slate-500">
                      {new Date(al.createdAt).toLocaleTimeString()}
                      {al.webhookSent ? ' • Webhook ✓' : ''}
                    </span>
                    {al.status !== 'resolved' && (
                      <div className="flex gap-1.5">
                        {al.status === 'open' && (
                          <button
                            onClick={async () => {
                              await apiFetch(`/api/sites/${site.id}/alerts/${al.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ status: 'acknowledged' }),
                              });
                              onRefreshOverview();
                            }}
                            className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-200"
                          >
                            Acknowledge
                          </button>
                        )}
                        <button
                          onClick={async () => {
                            await apiFetch(`/api/sites/${site.id}/alerts/${al.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ status: 'resolved' }),
                            });
                            onRefreshOverview();
                          }}
                          className="px-2 py-1 rounded bg-emerald-500/20 hover:bg-emerald-500 text-emerald-300 hover:text-slate-950 font-semibold text-[10px]"
                        >
                          Resolve
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* ================= TAB 4: SITE CONFIG & TEAM (SITE_ADMIN / SUPER_ADMIN ONLY) ================= */}
        {activeTab === 'config' && canConfigSite && (
          <div className="space-y-4">
            {/* Thresholds & Outbound Webhook */}
            <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
              <h3 className="font-bold text-sm text-white">
                {tr(lang, 'Site Policy & Discord/HTTP Alert Webhook', 'นโยบายไซต์และ Webhook แจ้งเตือนด่วน')}
              </h3>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Full Threshold (%)</label>
                  <input
                    type="number"
                    min={50}
                    max={95}
                    value={fullThreshold}
                    onChange={(e) => setFullThreshold(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white"
                  />
                </div>
                <div className="flex items-end">
                  <label className="flex items-center gap-2 p-2 rounded-lg bg-slate-900 border border-slate-800 w-full cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowSelfDispatch}
                      onChange={(e) => setAllowSelfDispatch(e.target.checked)}
                      className="accent-emerald-500"
                    />
                    <span className="text-[11px] text-slate-300">
                      {tr(lang, 'Driver Self-Start PWA', 'คนขับกดเริ่มรอบเองได้')}
                    </span>
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Discord / Slack / HTTP Webhook URL (Fire &gt;60°C &amp; Overflow Alerts)
                </label>
                <div className="flex gap-1.5">
                  <input
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    placeholder="https://discord.com/api/webhooks/..."
                    className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white font-mono text-[11px]"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await apiFetch(`/api/sites/${site.id}/test-webhook`, {
                          method: 'POST',
                          body: JSON.stringify({ webhookUrl }),
                        });
                        setWebhookStatusMsg('Test webhook delivered!');
                      } catch (e: any) {
                        setWebhookStatusMsg(`Failed: ${e.message}`);
                      }
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-300 flex items-center gap-1"
                  >
                    <Send className="w-3 h-3" /> Test
                  </button>
                </div>
                {webhookStatusMsg && <p className="text-[10px] text-emerald-400 mt-1">{webhookStatusMsg}</p>}
              </div>

              <button
                onClick={async () => {
                  await apiFetch(`/api/sites/${site.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({
                      fullThresholdPct: fullThreshold,
                      allowDriverSelfDispatch: allowSelfDispatch,
                      webhookUrl: webhookUrl.trim() || null,
                    }),
                  });
                  setWebhookStatusMsg('Saved site settings!');
                  onRefreshOverview();
                }}
                className="w-full py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold"
              >
                {tr(lang, 'Save Site Configuration', 'บันทึกการตั้งค่าไซต์')}
              </button>
            </div>

            {/* Fleet Trucks Manager */}
            <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-2.5">
              <h3 className="font-bold text-sm text-white flex items-center gap-1.5">
                <TruckIcon className="w-4 h-4 text-emerald-400" />
                {tr(lang, `Collection Fleet (${trucks.length})`, `รถเก็บขยะประจำไซต์ (${trucks.length})`)}
              </h3>
              {trucks.map((trk) => (
                <div key={trk.id} className="p-2 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-white">{trk.name}</div>
                    <div className="text-[10px] text-slate-400">
                      Plate: {trk.licensePlate} • Cap: {trk.capacityLiters}L • ฿{trk.costPerKmThb}/km
                    </div>
                  </div>
                  <button
                    onClick={async () => {
                      await apiFetch(`/api/sites/${site.id}/trucks/${trk.id}`, { method: 'DELETE' });
                      onRefreshOverview();
                    }}
                    className="p-1.5 text-slate-400 hover:text-red-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newTruckName.trim()) return;
                  await apiFetch(`/api/sites/${site.id}/trucks`, {
                    method: 'POST',
                    body: JSON.stringify({
                      name: newTruckName,
                      licensePlate: newTruckPlate || 'EV-NEW',
                      capacityLiters: newTruckCap,
                    }),
                  });
                  setNewTruckName('');
                  setNewTruckPlate('');
                  onRefreshOverview();
                }}
                className="grid grid-cols-3 gap-1.5 pt-1"
              >
                <input
                  value={newTruckName}
                  onChange={(e) => setNewTruckName(e.target.value)}
                  placeholder="Truck Name"
                  className="px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white"
                />
                <input
                  type="number"
                  value={newTruckCap}
                  onChange={(e) => setNewTruckCap(Number(e.target.value))}
                  placeholder="Liters"
                  className="px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white"
                />
                <button
                  type="submit"
                  className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-emerald-500 hover:text-slate-950 font-semibold text-emerald-300 flex items-center justify-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Truck
                </button>
              </form>
            </div>

            {/* Site Staff & RBAC Accounts Manager */}
            <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-2.5">
              <h3 className="font-bold text-sm text-white flex items-center gap-1.5">
                <Users className="w-4 h-4 text-emerald-400" />
                {tr(lang, 'Site RBAC Accounts', 'จัดการบัญชีทีมงานประจำไซต์')}
              </h3>

              <div className="space-y-1.5 max-h-44 overflow-y-auto">
                {siteUsers.map((u) => (
                  <div key={u.id} className="p-2 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-white truncate">{u.fullName}</div>
                      <div className="text-[10px] text-slate-400 truncate">
                        <span className="text-emerald-300 font-mono">{u.role}</span> • {u.email}
                      </div>
                    </div>
                    {(isSuperAdmin || u.role !== 'SITE_ADMIN') && (
                      <button
                        onClick={async () => {
                          await apiFetch(`/api/sites/${site.id}/users/${u.id}`, { method: 'DELETE' });
                          const r = await apiFetch<{ users: any[] }>(`/api/sites/${site.id}/users`);
                          setSiteUsers(r.users);
                          onRefreshOverview();
                        }}
                        className="p-1 text-slate-400 hover:text-red-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newUserEmail || !newUserName) return;
                  await apiFetch(`/api/sites/${site.id}/users`, {
                    method: 'POST',
                    body: JSON.stringify({
                      email: newUserEmail,
                      fullName: newUserName,
                      password: 'password123',
                      role: newUserRole,
                      assignedTruckId: newUserRole === 'COLLECTOR' ? newUserTruckId || null : null,
                    }),
                  });
                  setNewUserEmail('');
                  setNewUserName('');
                  const r = await apiFetch<{ users: any[] }>(`/api/sites/${site.id}/users`);
                  setSiteUsers(r.users);
                  onRefreshOverview();
                }}
                className="space-y-2 pt-2 border-t border-slate-800"
              >
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    value={newUserName}
                    onChange={(e) => setNewUserName(e.target.value)}
                    placeholder="Full Name"
                    required
                    className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white"
                  />
                  <input
                    type="email"
                    value={newUserEmail}
                    onChange={(e) => setNewUserEmail(e.target.value)}
                    placeholder="staff@domain.com"
                    required
                    className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white"
                  />
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={newUserRole}
                    onChange={(e) => setNewUserRole(e.target.value as UserRole)}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white"
                  >
                    {isSuperAdmin && <option value="SITE_ADMIN">SITE_ADMIN (Full Site Config)</option>}
                    <option value="SITE_OPERATOR">SITE_OPERATOR (Operate Only)</option>
                    <option value="COLLECTOR">COLLECTOR (Mobile Driver PWA)</option>
                  </select>
                  {newUserRole === 'COLLECTOR' ? (
                    <select
                      value={newUserTruckId}
                      onChange={(e) => setNewUserTruckId(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white"
                    >
                      <option value="">Default Truck...</option>
                      {trucks.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="text-[10px] text-slate-500 flex items-center px-2">
                      Default pwd: <code className="ml-1 text-slate-300">password123</code>
                    </div>
                  )}
                </div>
                <button
                  type="submit"
                  className="w-full py-1.5 rounded-xl bg-slate-800 hover:bg-emerald-500 hover:text-slate-950 font-semibold text-emerald-300"
                >
                  + {tr(lang, 'Create & Assign Staff Account', 'สร้างบัญชีผู้ใช้งานประจำไซต์')}
                </button>
              </form>
            </div>
          </div>
        )}

        {/* ================= TAB 5: SUPER_ADMIN ONLY — SIMULATOR GOD-MODE & FACTORY INVENTORY ================= */}
        {activeTab === 'sim' && isSuperAdmin && (
          <div className="space-y-4">
            <div className="p-3.5 rounded-2xl bg-purple-950/30 border border-purple-500/40 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm text-purple-200 flex items-center gap-1.5">
                  <Zap className="w-4 h-4 text-purple-400" />
                  Simulator God-Mode (SUPER_ADMIN Only)
                </h3>
                <span className="text-[10px] px-2 py-0.5 rounded bg-purple-500/20 text-purple-200">
                  Hidden from Customers
                </span>
              </div>

              <div className="text-[11px] text-slate-300 flex items-center justify-between bg-slate-950/80 p-2.5 rounded-xl border border-slate-800">
                <span>
                  Virtual Clock:{' '}
                  <strong className="font-mono text-purple-300">
                    {simState ? new Date(simState.virtualTimeIso).toLocaleString() : 'Syncing...'}
                  </strong>
                </span>
                <span className="font-mono text-emerald-400">
                  {simState?.totalPacketsPublished ?? 0} pkts
                </span>
              </div>

              {/* Clock Speed */}
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">Simulation Clock Speed</label>
                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    onClick={() => sendSimCmd({ action: 'toggle_pause' })}
                    className={`py-1.5 rounded-lg font-bold flex items-center justify-center gap-1 border ${
                      simState && !simState.running
                        ? 'bg-amber-500 text-slate-950 border-amber-400'
                        : 'bg-slate-900 text-slate-300 border-slate-700'
                    }`}
                  >
                    {simState?.running ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                    {simState?.running ? 'Pause' : 'Resume'}
                  </button>
                  {([1, 60, 360] as const).map((spd) => (
                    <button
                      key={spd}
                      onClick={() => sendSimCmd({ action: 'set_speed', speedMultiplier: spd })}
                      className={`py-1.5 rounded-lg font-bold border ${
                        simState?.running && simState?.speedMultiplier === spd
                          ? 'bg-purple-500 text-slate-950 border-purple-400'
                          : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-purple-400/50'
                      }`}
                    >
                      {spd}×
                    </button>
                  ))}
                </div>
              </div>

              {/* Instant Time Warp */}
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">Instant Diurnal Time-Jump ({site.slug})</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[1, 4, 12].map((hrs) => (
                    <button
                      key={hrs}
                      onClick={() => sendSimCmd({ action: 'time_jump', hours: hrs })}
                      className="py-1.5 rounded-lg bg-slate-900 hover:bg-purple-500/25 border border-slate-700 text-purple-200 font-semibold"
                    >
                      +{hrs} {hrs === 1 ? 'Hour' : 'Hours'}
                    </button>
                  ))}
                </div>
              </div>

              {/* Scenario & Anomaly Injectors */}
              <div className="space-y-1.5 pt-1">
                <label className="text-[11px] text-slate-400">Live Presentation Event Injectors</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => sendSimCmd({ action: 'lunch_rush' })}
                    className="p-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-200 font-semibold flex items-center gap-1.5"
                  >
                    <Utensils className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>Canteen Lunch Rush</span>
                  </button>
                  <button
                    onClick={() => sendSimCmd({ action: 'inject_fire' })}
                    className="p-2.5 rounded-xl bg-red-500/20 hover:bg-red-500/30 border border-red-500/50 text-red-200 font-semibold flex items-center gap-1.5"
                  >
                    <Flame className="w-4 h-4 text-red-400 shrink-0" />
                    <span>Bin Fire (&gt;68°C)</span>
                  </button>
                  <button
                    onClick={() => sendSimCmd({ action: 'inject_low_battery' })}
                    className="p-2.5 rounded-xl bg-yellow-500/15 hover:bg-yellow-500/25 border border-yellow-500/40 text-yellow-200 font-semibold flex items-center gap-1.5"
                  >
                    <BatteryWarning className="w-4 h-4 text-yellow-400 shrink-0" />
                    <span>Low Battery (3.1V)</span>
                  </button>
                  <button
                    onClick={() => sendSimCmd({ action: 'reset_site_bins' })}
                    className="p-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 font-semibold flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-4 h-4 text-sky-400 shrink-0" />
                    <span>Reset Site Bins</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Factory Hardware Batch Allocation */}
            <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-2.5">
              <h4 className="font-bold text-white">Factory Hardware Provisioning (Ship to Site)</h4>
              <p className="text-[11px] text-slate-400">
                Manufacture &amp; allocate pre-flashed RAK3172 pods or RAK7289V2 gateways into{' '}
                <strong className="text-slate-200">{site.nameEn}</strong> unassigned stock:
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  disabled={batchLoading}
                  onClick={async () => {
                    setBatchLoading(true);
                    await apiFetch('/api/admin/inventory/batch', {
                      method: 'POST',
                      body: JSON.stringify({ siteId: site.id, deviceType: 'sensor_pod', quantity: 5 }),
                    });
                    const r = await apiFetch('/api/admin/overview');
                    setPlatformStats(r.stats);
                    setBatchLoading(false);
                  }}
                  className="py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 font-semibold"
                >
                  + Ship 5 Sensor Pods
                </button>
                <button
                  disabled={batchLoading}
                  onClick={async () => {
                    setBatchLoading(true);
                    await apiFetch('/api/admin/inventory/batch', {
                      method: 'POST',
                      body: JSON.stringify({ siteId: site.id, deviceType: 'gateway', quantity: 2 }),
                    });
                    const r = await apiFetch('/api/admin/overview');
                    setPlatformStats(r.stats);
                    setBatchLoading(false);
                  }}
                  className="py-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 text-sky-300 font-semibold"
                >
                  + Ship 2 Gateways
                </button>
              </div>

              {platformStats && (
                <div className="grid grid-cols-3 gap-2 pt-2 text-center">
                  <div className="p-2 rounded-lg bg-slate-900">
                    <div className="font-bold text-white">{platformStats.totalSites}</div>
                    <div className="text-[10px] text-slate-400">Tenants</div>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-900">
                    <div className="font-bold text-emerald-400">{platformStats.totalBins}</div>
                    <div className="text-[10px] text-slate-400">Active Pods</div>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-900">
                    <div className="font-bold text-purple-300">{platformStats.unassignedInventory}</div>
                    <div className="text-[10px] text-slate-400">Spare Stock</div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
