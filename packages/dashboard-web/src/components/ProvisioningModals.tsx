import React, { useEffect, useState } from 'react';
import { X, Cpu, Radio, Sparkles, Building2 } from 'lucide-react';
import {
  BIN_SIZE_PRESETS,
  generateLoRaAppKey,
  generateRakDevEui,
  generateRakGatewayEui,
  type BackhaulType,
  type Bin,
  type EnvProfile,
  type Gateway,
  type HardwareInventoryItem,
  type LatLng,
  type Site,
  type ZoneType,
} from '@binpulse/shared';
import { apiFetch } from '../api';
import { tr, type Lang } from '../i18n';

interface AddBinModalProps {
  lang: Lang;
  site: Site;
  coords: LatLng;
  onClose: () => void;
  onCreated: (bin: Bin) => void;
}

export const AddBinModal: React.FC<AddBinModalProps> = ({
  lang,
  site,
  coords,
  onClose,
  onCreated,
}) => {
  const [mode, setMode] = useState<'inventory' | 'manual_otaa'>('inventory');
  const [pods, setPods] = useState<HardwareInventoryItem[]>([]);
  const [selectedInvId, setSelectedInvId] = useState('');
  const [devEui, setDevEui] = useState(() => generateRakDevEui('0B'));
  const [appKey, setAppKey] = useState(() => generateLoRaAppKey());
  const [customSerial, setCustomSerial] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [presetId, setPresetId] = useState('240L');
  const [capacityLiters, setCapacityLiters] = useState(240);
  const [binHeightCm, setBinHeightCm] = useState(98);
  const [zoneType, setZoneType] = useState<ZoneType>('canteen');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ items: HardwareInventoryItem[] }>(`/api/sites/${site.id}/inventory`)
      .then((res) => {
        const sensorPods = res.items.filter((i) => i.deviceType === 'sensor_pod');
        setPods(sensorPods);
        if (sensorPods.length > 0) {
          setSelectedInvId(sensorPods[0].id);
        } else {
          setMode('manual_otaa');
        }
      })
      .catch(() => setMode('manual_otaa'));
  }, [site.id]);

  const handlePresetChange = (id: string) => {
    setPresetId(id);
    const found = BIN_SIZE_PRESETS.find((p) => p.id === id);
    if (found) {
      setCapacityLiters(found.capacityLiters);
      setBinHeightCm(Math.round(found.binHeightMm / 10));
    }
  };

  const selectedPod = pods.find((p) => p.id === selectedInvId);
  const previewSerial =
    mode === 'inventory'
      ? selectedPod?.serialNumber ?? 'BP-POD-XXXX'
      : customSerial.trim() || `BP-POD-${devEui.slice(-6)}`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setSubmitting(true);
    try {
      const payload: Record<string, any> = {
        lat: coords.lat,
        lng: coords.lng,
        nameEn: nameEn.trim(), // Backend defaults to serialNumber if empty!
        nameTh: nameEn.trim(),
        zoneType,
        capacityLiters,
        binHeightMm: Math.round(binHeightCm * 10),
      };
      if (mode === 'inventory') {
        payload.inventoryId = selectedInvId;
      } else {
        payload.devEui = devEui;
        payload.appKey = appKey;
        payload.serialNumber = customSerial.trim();
      }
      const res = await apiFetch<{ bin: Bin }>(`/api/sites/${site.id}/bins`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      onCreated(res.bin);
    } catch (error: any) {
      setErr(error.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[1000] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl p-5 space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Cpu className="w-5 h-5 text-emerald-400" />
            <div>
              <h2 className="font-bold text-base text-white">
                {tr(lang, 'Deploy New Smart Trash Can (LoRaWAN Pod)', 'ติดตั้งถังขยะอัจฉริยะใบใหม่ (LoRaWAN Pod)')}
              </h2>
              <p className="text-[11px] text-slate-400">
                GPS: {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)} • AS923 OTAA (Non-IP Radio)
              </p>
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        {err && <div className="p-2.5 rounded-xl bg-red-500/20 border border-red-500/40 text-xs text-red-200">{err}</div>}

        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          {/* Pairing Mode Tabs */}
          <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-950 border border-slate-800">
            <button
              type="button"
              onClick={() => setMode('inventory')}
              className={`py-2 rounded-lg font-medium transition ${
                mode === 'inventory' ? 'bg-emerald-500 text-slate-950 font-semibold' : 'text-slate-400 hover:text-white'
              }`}
            >
              {tr(lang, `1. Site Pod Inventory (${pods.length})`, `1. เลือกจากคลังเซนเซอร์ (${pods.length})`)}
            </button>
            <button
              type="button"
              onClick={() => setMode('manual_otaa')}
              className={`py-2 rounded-lg font-medium transition ${
                mode === 'manual_otaa' ? 'bg-emerald-500 text-slate-950 font-semibold' : 'text-slate-400 hover:text-white'
              }`}
            >
              {tr(lang, '2. Manual LoRaWAN OTAA', '2. กรอกรหัส DevEUI / OTAA เอง')}
            </button>
          </div>

          {mode === 'inventory' ? (
            <div className="space-y-1.5">
              <label className="block text-slate-300 font-medium">
                {tr(lang, 'Unassigned BinPulse Sensor Pod (Serial / QR Claim)', 'เซนเซอร์ในคลังที่ยังไม่ผูกถัง (Serial / QR)')}
              </label>
              {pods.length === 0 ? (
                <p className="text-amber-300 bg-amber-500/10 border border-amber-500/30 p-2.5 rounded-xl">
                  {tr(
                    lang,
                    'No unassigned pods left in site inventory — switch to Manual LoRaWAN OTAA or ask Super Admin for a new batch.',
                    'ไม่มีเซนเซอร์ว่างในคลัง — กรุณาใช้โหมดกรอก DevEUI เอง'
                  )}
                </p>
              ) : (
                <select
                  value={selectedInvId}
                  onChange={(e) => setSelectedInvId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono"
                >
                  {pods.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.serialNumber} — DevEUI: {p.eui}
                    </option>
                  ))}
                </select>
              )}
            </div>
          ) : (
            <div className="space-y-2.5 p-3 rounded-xl bg-slate-950/80 border border-slate-800">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-emerald-300">RAK3172 LoRaWAN OTAA Credentials</span>
                <button
                  type="button"
                  onClick={() => {
                    setDevEui(generateRakDevEui('0B'));
                    setAppKey(generateLoRaAppKey());
                  }}
                  className="flex items-center gap-1 text-[11px] px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-emerald-300"
                >
                  <Sparkles className="w-3 h-3" />
                  {tr(lang, 'Generate Virtual Pod Keys', 'สุ่มรหัสเซนเซอร์จำลอง')}
                </button>
              </div>
              <div>
                <label className="block text-slate-400 mb-1">DevEUI (64-bit / 16 Hex — IEEE RAK OUI AC1F09)</label>
                <input
                  value={devEui}
                  onChange={(e) => setDevEui(e.target.value.toUpperCase())}
                  maxLength={16}
                  required
                  className="w-full px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 font-mono text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">AppKey (128-bit AES Root Key / 32 Hex)</label>
                <input
                  value={appKey}
                  onChange={(e) => setAppKey(e.target.value.toUpperCase())}
                  maxLength={32}
                  required
                  className="w-full px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 font-mono text-white text-[11px]"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Pod Serial Sticker (Optional)</label>
                <input
                  value={customSerial}
                  onChange={(e) => setCustomSerial(e.target.value)}
                  placeholder={`BP-POD-${devEui.slice(-6)}`}
                  className="w-full px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 font-mono text-white"
                />
              </div>
            </div>
          )}

          {/* Optional Trash Can Name (defaults to Serial!) */}
          <div>
            <label className="block text-slate-300 font-medium mb-1">
              {tr(lang, 'Trash Can Name (Optional — defaults to Pod Serial)', 'ชื่อจุดติดตั้งถังขยะ (ไม่บังคับ — หากเว้นว่างจะใช้หมายเลข Serial)')}
            </label>
            <input
              value={nameEn}
              onChange={(e) => setNameEn(e.target.value)}
              placeholder={`${previewSerial} (e.g., Engineering Bldg Lobby)`}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white"
            />
          </div>

          {/* Standard Bin Size Calibration Presets */}
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                {tr(lang, 'Bin Size Preset (Ultrasonic Calibration)', 'ขนาดถังมาตรฐาน (ตั้งค่าระยะอัลตราโซนิก)')}
              </label>
              <select
                value={presetId}
                onChange={(e) => handlePresetChange(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white"
              >
                {BIN_SIZE_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {lang === 'th' ? p.labelTh : p.labelEn}
                  </option>
                ))}
                <option value="custom">{tr(lang, 'Custom Dimensions...', 'กำหนดความสูงเอง...')}</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-300 font-medium mb-1">
                {tr(lang, 'Zone Usage Profile (Forecast Curve)', 'ประเภทพื้นที่ (ใช้พยากรณ์เวลาเต็ม)')}
              </label>
              <select
                value={zoneType}
                onChange={(e) => setZoneType(e.target.value as ZoneType)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white"
              >
                <option value="canteen">{tr(lang, 'Canteen / Cafeteria', 'โรงอาหาร / คาเฟ่')}</option>
                <option value="academic">{tr(lang, 'Academic / Office Bldg', 'อาคารเรียน / สำนักงาน')}</option>
                <option value="dorm">{tr(lang, 'Dormitory / Condo', 'หอพักนักศึกษา / คอนโด')}</option>
                <option value="market">{tr(lang, 'Fresh / Night Market', 'ตลาดสด / ตลาดนัด')}</option>
                <option value="residential">{tr(lang, 'Residential Street', 'ชุมชนที่พักอาศัย')}</option>
                <option value="park">{tr(lang, 'Park / Sports / Walkway', 'สวนสาธารณะ / สนามกีฬา')}</option>
              </select>
            </div>
          </div>

          {presetId === 'custom' && (
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-slate-400 mb-1">Capacity (Liters)</label>
                <input
                  type="number"
                  min={40}
                  max={5000}
                  value={capacityLiters}
                  onChange={(e) => setCapacityLiters(Number(e.target.value))}
                  className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Interior Lid Height (cm)</label>
                <input
                  type="number"
                  min={30}
                  max={300}
                  value={binHeightCm}
                  onChange={(e) => setBinHeightCm(Number(e.target.value))}
                  className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white"
                />
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200"
            >
              {tr(lang, 'Cancel', 'ยกเลิก')}
            </button>
            <button
              type="submit"
              disabled={submitting || (mode === 'inventory' && !selectedInvId)}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-bold"
            >
              {submitting ? '...' : tr(lang, 'Pair & Deploy Trash Can', 'บันทึกและเปิดใช้งานเซนเซอร์')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface AddGatewayModalProps {
  lang: Lang;
  site: Site;
  coords: LatLng;
  onClose: () => void;
  onCreated: (gw: Gateway) => void;
}

export const AddGatewayModal: React.FC<AddGatewayModalProps> = ({
  lang,
  site,
  coords,
  onClose,
  onCreated,
}) => {
  const [mode, setMode] = useState<'inventory' | 'manual'>('inventory');
  const [gwItems, setGwItems] = useState<HardwareInventoryItem[]>([]);
  const [selectedInvId, setSelectedInvId] = useState('');
  const [gatewayEui, setGatewayEui] = useState(() => generateRakGatewayEui());
  const [name, setName] = useState('');
  const [antennaHeightM, setAntennaHeightM] = useState(25);
  const [envProfile, setEnvProfile] = useState<EnvProfile>(site.defaultEnvProfile || 'campus');
  const [backhaulType, setBackhaulType] = useState<BackhaulType>('ethernet_poe');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ items: HardwareInventoryItem[] }>(`/api/sites/${site.id}/inventory`)
      .then((res) => {
        const gws = res.items.filter((i) => i.deviceType === 'gateway');
        setGwItems(gws);
        if (gws.length > 0) setSelectedInvId(gws[0].id);
        else setMode('manual');
      })
      .catch(() => setMode('manual'));
  }, [site.id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setSubmitting(true);
    try {
      const payload: Record<string, any> = {
        lat: coords.lat,
        lng: coords.lng,
        name: name.trim(),
        antennaHeightM,
        envProfile,
        backhaulType,
      };
      if (mode === 'inventory') payload.inventoryId = selectedInvId;
      else payload.gatewayEui = gatewayEui;

      const res = await apiFetch<{ gateway: Gateway }>(`/api/sites/${site.id}/gateways`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      onCreated(res.gateway);
    } catch (error: any) {
      setErr(error.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[1000] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Radio className="w-5 h-5 text-emerald-400" />
            <div>
              <h2 className="font-bold text-base text-white">
                {tr(lang, 'Deploy Outdoor LoRaWAN Gateway (RAK7289V2)', 'ติดตั้งเกตเวย์ LoRaWAN ภาคสนาม (AS923)')}
              </h2>
              <p className="text-[11px] text-slate-400">
                Rooftop GPS: {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)} • Outbound ChirpStack MQTT
              </p>
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        {err && <div className="p-2.5 rounded-xl bg-red-500/20 border border-red-500/40 text-xs text-red-200">{err}</div>}

        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-950 border border-slate-800">
            <button
              type="button"
              onClick={() => setMode('inventory')}
              className={`py-2 rounded-lg font-medium ${
                mode === 'inventory' ? 'bg-emerald-500 text-slate-950 font-semibold' : 'text-slate-400'
              }`}
            >
              {tr(lang, `1. Site Gateway Stock (${gwItems.length})`, `1. คลังเกตเวย์ (${gwItems.length})`)}
            </button>
            <button
              type="button"
              onClick={() => setMode('manual')}
              className={`py-2 rounded-lg font-medium ${
                mode === 'manual' ? 'bg-emerald-500 text-slate-950 font-semibold' : 'text-slate-400'
              }`}
            >
              {tr(lang, '2. Manual 16-Hex Gateway EUI', '2. กรอกรหัส Gateway EUI เอง')}
            </button>
          </div>

          {mode === 'inventory' && gwItems.length > 0 ? (
            <div>
              <label className="block text-slate-300 font-medium mb-1">Unassigned RAK7289V2 Gateway</label>
              <select
                value={selectedInvId}
                onChange={(e) => setSelectedInvId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono"
              >
                {gwItems.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.serialNumber} — EUI: {g.eui}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-slate-300 font-medium">Gateway EUI (16 Hex)</label>
                <button
                  type="button"
                  onClick={() => setGatewayEui(generateRakGatewayEui())}
                  className="text-[11px] text-emerald-300 hover:underline"
                >
                  Generate EUI
                </button>
              </div>
              <input
                value={gatewayEui}
                onChange={(e) => setGatewayEui(e.target.value.toUpperCase())}
                maxLength={16}
                required
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono"
              />
            </div>
          )}

          <div>
            <label className="block text-slate-300 font-medium mb-1">
              {tr(lang, 'Gateway Station Name (Optional — defaults to Serial)', 'ชื่อสถานีเกตเวย์ (หากเว้นว่างจะใช้หมายเลข Serial)')}
            </label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., GW-NORTH-TOWER (Building C6 Roof)"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white"
            />
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                {tr(lang, 'Roof Height (m)', 'ความสูงเสา (เมตร)')}
              </label>
              <input
                type="number"
                min={3}
                max={120}
                value={antennaHeightM}
                onChange={(e) => setAntennaHeightM(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white"
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                {tr(lang, 'RF Environment', 'สภาพแวดล้อมคลื่น')}
              </label>
              <select
                value={envProfile}
                onChange={(e) => setEnvProfile(e.target.value as EnvProfile)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white"
              >
                <option value="campus">Campus (n=2.9)</option>
                <option value="urban">Dense Urban (n=3.3)</option>
                <option value="open">Open / Village (n=2.6)</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">
                {tr(lang, 'Backhaul', 'การเชื่อมต่อเน็ต')}
              </label>
              <select
                value={backhaulType}
                onChange={(e) => setBackhaulType(e.target.value as BackhaulType)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white"
              >
                <option value="ethernet_poe">PoE LAN</option>
                <option value="cellular_4g">4G LTE SIM</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-slate-800 text-slate-200">
              {tr(lang, 'Cancel', 'ยกเลิก')}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold"
            >
              {submitting ? '...' : tr(lang, 'Deploy Gateway & Render RF Rings', 'ติดตั้งเกตเวย์และแสดงรัศมีคลื่น')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface CreateSiteModalProps {
  lang: Lang;
  onClose: () => void;
  onCreated: (site: Site) => void;
}

export const CreateSiteModal: React.FC<CreateSiteModalProps> = ({ lang, onClose, onCreated }) => {
  const [nameEn, setNameEn] = useState('');
  const [nameTh, setNameTh] = useState('');
  const [centerLat, setCenterLat] = useState('13.7563');
  const [centerLng, setCenterLng] = useState('100.5018');
  const [envProfile, setEnvProfile] = useState<EnvProfile>('campus');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const QUICK_TEMPLATES = [
    { label: 'BU City Campus (Kluaynamthai)', th: 'ม.กรุงเทพ วิทยาเขตกล้วยน้ำไท', lat: '13.7116', lng: '100.5819', env: 'urban' as EnvProfile },
    { label: 'Thammasat Rangsit Village', th: 'ศูนย์รังสิต — ม.ธรรมศาสตร์', lat: '14.0725', lng: '100.6022', env: 'campus' as EnvProfile },
    { label: 'Chiang Mai Nimman District', th: 'ย่านนิมมานเหมินท์ เชียงใหม่', lat: '18.7965', lng: '98.9685', env: 'urban' as EnvProfile },
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ site: Site }>('/api/sites', {
        method: 'POST',
        body: JSON.stringify({
          nameEn,
          nameTh: nameTh || nameEn,
          centerLat: Number(centerLat),
          centerLng: Number(centerLng),
          depotLat: Number(centerLat),
          depotLng: Number(centerLng),
          defaultEnvProfile: envProfile,
        }),
      });
      onCreated(res.site);
    } catch (error: any) {
      setErr(error.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[1000] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Building2 className="w-5 h-5 text-purple-400" />
            <h2 className="font-bold text-base text-white">
              {tr(lang, 'Onboard New Customer Site (Tenant)', 'สร้างไซต์ลูกค้าใหม่ (Multi-Tenant)')}
            </h2>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        {err && <div className="p-2.5 rounded-xl bg-red-500/20 text-xs text-red-200">{err}</div>}

        <div className="space-y-1.5">
          <span className="text-[11px] text-slate-400">{tr(lang, 'Quick Location Presets:', 'พิกัดตัวอย่างด่วน:')}</span>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_TEMPLATES.map((tpl) => (
              <button
                key={tpl.label}
                type="button"
                onClick={() => {
                  setNameEn(tpl.label);
                  setNameTh(tpl.th);
                  setCenterLat(tpl.lat);
                  setCenterLng(tpl.lng);
                  setEnvProfile(tpl.env);
                }}
                className="text-[11px] px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-purple-200 border border-slate-700"
              >
                {tpl.label}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div>
            <label className="block text-slate-300 font-medium mb-1">Site Name (English)</label>
            <input
              value={nameEn}
              onChange={(e) => setNameEn(e.target.value)}
              required
              placeholder="e.g., Smart Village Muang Ek"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white"
            />
          </div>
          <div>
            <label className="block text-slate-300 font-medium mb-1">ชื่อไซต์ภาษาไทย</label>
            <input
              value={nameTh}
              onChange={(e) => setNameTh(e.target.value)}
              placeholder="เช่น หมู่บ้านเมืองเอก รังสิต"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-slate-300 font-medium mb-1">Center Latitude</label>
              <input
                value={centerLat}
                onChange={(e) => setCenterLat(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">Center Longitude</label>
              <input
                value={centerLng}
                onChange={(e) => setCenterLng(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono"
              />
            </div>
          </div>

          <p className="text-[11px] text-slate-400 bg-slate-950 p-2.5 rounded-xl border border-slate-800">
            {tr(
              lang,
              'Auto-provisions 1 default Truck + 5 unassigned RAK3172 Sensor Pods + 2 unassigned RAK7289V2 Gateways into this new tenant inventory.',
              'ระบบจะเตรียมรถเก็บขยะเริ่มต้น 1 คัน + เซนเซอร์ในคลัง 5 ชุด + เกตเวย์ 2 เครื่องให้พร้อมใช้งานทันที'
            )}
          </p>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-slate-800 text-slate-200">
              {tr(lang, 'Cancel', 'ยกเลิก')}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-xl bg-purple-500 hover:bg-purple-400 text-slate-950 font-bold"
            >
              {submitting ? '...' : tr(lang, 'Create Tenant Site', 'สร้างไซต์ใหม่')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
