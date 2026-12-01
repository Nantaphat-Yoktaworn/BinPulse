import bcrypt from 'bcryptjs';
import {
  computeBinForecast,
  DEFAULT_AS923_JOIN_EUI,
  encodeBinPayloadBytes,
  bytesToHex,
  evaluateLoRaLinks,
  fillPctToDistanceMm,
  generateLoRaAppKey,
  type Gateway,
  type ZoneType,
} from '@binpulse/shared';
import { pool } from './db.js';

interface SeedBinSpec {
  code: string;
  nameEn: string;
  nameTh: string;
  lat: number;
  lng: number;
  zoneType: ZoneType;
  capacityLiters: number;
  binHeightMm: number;
  initialFillPct: number;
}

const BU_CAMPUS_BINS: SeedBinSpec[] = [
  { code: 'BU-DMD-01', nameEn: 'BU Diamond Building — Front Plaza', nameTh: 'ตึกเพชร (BU Diamond) — ลานหน้าตึก', lat: 14.0395, lng: 100.6153, zoneType: 'academic', capacityLiters: 240, binHeightMm: 980, initialFillPct: 84 },
  { code: 'BU-DMD-02', nameEn: 'BU Diamond Building — Atrium Dropoff', nameTh: 'ตึกเพชร — จุดรับส่งผู้โดยสาร', lat: 14.0391, lng: 100.6149, zoneType: 'academic', capacityLiters: 240, binHeightMm: 980, initialFillPct: 42 },
  { code: 'BU-CAN-01', nameEn: 'Main Canteen 1 — Beverage Zone', nameTh: 'โรงอาหารกลาง 1 — โซนเครื่องดื่ม', lat: 14.0396, lng: 100.6132, zoneType: 'canteen', capacityLiters: 660, binHeightMm: 1150, initialFillPct: 89 },
  { code: 'BU-CAN-02', nameEn: 'Main Canteen 1 — Dish Return', nameTh: 'โรงอาหารกลาง 1 — จุดเก็บจาน', lat: 14.0394, lng: 100.6129, zoneType: 'canteen', capacityLiters: 660, binHeightMm: 1150, initialFillPct: 72 },
  { code: 'BU-CAN-03', nameEn: 'Main Canteen 1 — West Exit', nameTh: 'โรงอาหารกลาง 1 — ทางออกฝั่งตะวันตก', lat: 14.0393, lng: 100.6124, zoneType: 'canteen', capacityLiters: 240, binHeightMm: 980, initialFillPct: 68 },
  { code: 'BU-A1-01', nameEn: 'Building A1 — Ground Walkway', nameTh: 'อาคาร A1 — ทางเดินชั้นล่าง', lat: 14.0389, lng: 100.6138, zoneType: 'academic', capacityLiters: 240, binHeightMm: 980, initialFillPct: 35 },
  { code: 'BU-A3-01', nameEn: 'Building A3 — Student Lounge', nameTh: 'อาคาร A3 — โถงนักศึกษา', lat: 14.0387, lng: 100.6128, zoneType: 'academic', capacityLiters: 240, binHeightMm: 980, initialFillPct: 51 },
  { code: 'BU-ENG-01', nameEn: 'School of Engineering (B4) — Main Entrance', nameTh: 'คณะวิศวกรรมศาสตร์ (B4) — ทางเข้าหลัก', lat: 14.0392, lng: 100.6115, zoneType: 'academic', capacityLiters: 240, binHeightMm: 980, initialFillPct: 86 },
  { code: 'BU-ENG-02', nameEn: 'School of Engineering (B4) — IoT Lab Courtyard', nameTh: 'คณะวิศวกรรมศาสตร์ (B4) — ลานหน้าแล็บ IoT', lat: 14.0389, lng: 100.6111, zoneType: 'academic', capacityLiters: 240, binHeightMm: 980, initialFillPct: 64 },
  { code: 'BU-IT-01', nameEn: 'IT & Innovation Center (B1) — Plaza', nameTh: 'อาคารเทคโนโลยีสารสนเทศ (B1)', lat: 14.0397, lng: 100.6118, zoneType: 'academic', capacityLiters: 240, binHeightMm: 980, initialFillPct: 29 },
  { code: 'BU-CAF-01', nameEn: 'Cafeteria 2 (Central Lake) — East', nameTh: 'โรงอาหาร 2 (ริมสระน้ำ) — ฝั่งตะวันออก', lat: 14.0384, lng: 100.6104, zoneType: 'canteen', capacityLiters: 660, binHeightMm: 1150, initialFillPct: 91 },
  { code: 'BU-CAF-02', nameEn: 'Cafeteria 2 (Central Lake) — Food Court', nameTh: 'โรงอาหาร 2 — ศูนย์อาหาร', lat: 14.0382, lng: 100.6100, zoneType: 'canteen', capacityLiters: 660, binHeightMm: 1150, initialFillPct: 71 },
  { code: 'BU-SAC-01', nameEn: 'Student Activity Center (SAC) — Plaza', nameTh: 'ศูนย์กิจกรรมนักศึกษา (SAC)', lat: 14.0386, lng: 100.6094, zoneType: 'park', capacityLiters: 240, binHeightMm: 980, initialFillPct: 82 },
  { code: 'BU-COM-01', nameEn: 'Communication Arts Complex — Studio Gate', nameTh: 'กลุ่มอาคารนิเทศศาสตร์ — หน้าสตูดิโอ', lat: 14.0381, lng: 100.6088, zoneType: 'academic', capacityLiters: 240, binHeightMm: 980, initialFillPct: 48 },
  { code: 'BU-COM-02', nameEn: 'Communication Arts — Coffee Kiosk', nameTh: 'นิเทศศาสตร์ — ซุ้มกาแฟ', lat: 14.0384, lng: 100.6085, zoneType: 'canteen', capacityLiters: 240, binHeightMm: 980, initialFillPct: 74 },
  { code: 'BU-LIB-01', nameEn: 'Surat Osathanugrah Library (C6) — Front Steps', nameTh: 'หอสมุดสุรัตน์ โอสถานุเคราะห์ (C6) — หน้าตึก', lat: 14.0378, lng: 100.6076, zoneType: 'academic', capacityLiters: 240, binHeightMm: 980, initialFillPct: 38 },
  { code: 'BU-LIB-02', nameEn: 'Surat Library (C6) — 24h Reading Corner', nameTh: 'หอสมุดสุรัตน์ (C6) — โซนอ่านหนังสือ', lat: 14.0376, lng: 100.6072, zoneType: 'academic', capacityLiters: 120, binHeightMm: 850, initialFillPct: 57 },
  { code: 'BU-LAK-01', nameEn: 'BU Central Pond — Jogging Track North', nameTh: 'สระน้ำกลาง ม.กรุงเทพ — ทางวิ่งทิศเหนือ', lat: 14.0390, lng: 100.6098, zoneType: 'park', capacityLiters: 120, binHeightMm: 850, initialFillPct: 22 },
  { code: 'BU-LAK-02', nameEn: 'BU Central Pond — Pavilion Bridge', nameTh: 'สระน้ำกลาง — ศาลาสะพานไม้', lat: 14.0380, lng: 100.6096, zoneType: 'park', capacityLiters: 120, binHeightMm: 850, initialFillPct: 31 },
  { code: 'BU-TOU-01', nameEn: 'Tourism & Hospitality Tower — Lobby', nameTh: 'อาคารการท่องเที่ยวและการโรงแรม', lat: 14.0383, lng: 100.6067, zoneType: 'canteen', capacityLiters: 240, binHeightMm: 980, initialFillPct: 69 },
  { code: 'BU-FAA-01', nameEn: 'Fine & Applied Arts — Workshop Yard', nameTh: 'คณะศิลปกรรมศาสตร์ — ลานเวิร์กชอป', lat: 14.0377, lng: 100.6062, zoneType: 'academic', capacityLiters: 240, binHeightMm: 980, initialFillPct: 83 },
  { code: 'BU-SPT-01', nameEn: 'BU Stadium & Sports Complex — Entrance', nameTh: 'สนามกีฬาและศูนย์กีฬา — ทางเข้า', lat: 14.0374, lng: 100.6056, zoneType: 'park', capacityLiters: 240, binHeightMm: 980, initialFillPct: 45 },
  { code: 'BU-SPT-02', nameEn: 'Indoor Gymnasium — Hydration Point', nameTh: 'ยิมเนเซียมในร่ม — จุดพักนักกีฬา', lat: 14.0379, lng: 100.6054, zoneType: 'park', capacityLiters: 240, binHeightMm: 980, initialFillPct: 27 },
  { code: 'BU-RPR-01', nameEn: 'Soi Rangsit Phirom — Student Walkway Gate', nameTh: 'ประตูทางเชื่อมซอยรังสิตภิรมย์', lat: 14.0412, lng: 100.6156, zoneType: 'dorm', capacityLiters: 660, binHeightMm: 1150, initialFillPct: 93 },
  { code: 'BU-RPR-02', nameEn: 'Soi Rangsit Phirom — Night Food Stall Corner', nameTh: 'ปากซอยรังสิตภิรมย์ — โซนร้านอาหารนักศึกษา', lat: 14.0416, lng: 100.6159, zoneType: 'market', capacityLiters: 660, binHeightMm: 1150, initialFillPct: 88 },
];

// Deterministic pseudo-random helper so seeded municipal bins are reproducible
function seededRand(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

function generateRangsitMunicipalBins(): SeedBinSpec[] {
  const rand = seededRand(4522026);
  const hubs: Array<{
    prefix: string;
    labelEn: string;
    labelTh: string;
    lat: number;
    lng: number;
    spreadLat: number;
    spreadLng: number;
    zones: ZoneType[];
    count: number;
  }> = [
    {
      prefix: 'RGS-FPK',
      labelEn: 'Future Park & Major Rangsit Transit Hub',
      labelTh: 'ท่ารถฟิวเจอร์พาร์ค-เมเจอร์รังสิต',
      lat: 13.9896,
      lng: 100.6178,
      spreadLat: 0.006,
      spreadLng: 0.008,
      zones: ['market', 'canteen', 'park'],
      count: 20,
    },
    {
      prefix: 'RGS-MKT',
      labelEn: 'Suchart & Pornpat Fresh Market',
      labelTh: 'ตลาดสุชาติ-ตลาดพรพัฒน์ รังสิต',
      lat: 13.9955,
      lng: 100.6235,
      spreadLat: 0.006,
      spreadLng: 0.007,
      zones: ['market', 'residential'],
      count: 20,
    },
    {
      prefix: 'RGS-KL1',
      labelEn: 'Khlong Nueng Community & Dormitory Belt',
      labelTh: 'ชุมชนคลองหนึ่ง-โซนหอพัก',
      lat: 14.0225,
      lng: 100.6185,
      spreadLat: 0.011,
      spreadLng: 0.009,
      zones: ['dorm', 'residential', 'canteen'],
      count: 22,
    },
    {
      prefix: 'RGS-TUC',
      labelEn: 'Chiang Rak — TU Rangsit Perimeter',
      labelTh: 'ถนนเชียงราก — รอบ มธ.รังสิต',
      lat: 14.0625,
      lng: 100.6085,
      spreadLat: 0.008,
      spreadLng: 0.010,
      zones: ['dorm', 'canteen', 'market'],
      count: 18,
    },
    {
      prefix: 'RGS-KLM',
      labelEn: 'Khlong Luang Municipal & Talad Thai East',
      labelTh: 'เทศบาลเมืองคลองหลวง — คลองสอง',
      lat: 14.0580,
      lng: 100.6385,
      spreadLat: 0.012,
      spreadLng: 0.012,
      zones: ['residential', 'market', 'park'],
      count: 20,
    },
  ];

  const out: SeedBinSpec[] = [];
  for (const hub of hubs) {
    for (let i = 1; i <= hub.count; i++) {
      const lat = Number((hub.lat + (rand() - 0.5) * 2 * hub.spreadLat).toFixed(6));
      const lng = Number((hub.lng + (rand() - 0.5) * 2 * hub.spreadLng).toFixed(6));
      const zone = hub.zones[Math.floor(rand() * hub.zones.length)];
      const capPick = rand();
      const capacityLiters = capPick > 0.65 ? 1100 : capPick > 0.25 ? 660 : 240;
      const binHeightMm = capacityLiters === 1100 ? 1280 : capacityLiters === 660 ? 1150 : 980;
      // Realistic distribution: ~24% >= 80% full, ~18% 65..79%, ~58% 15..64%
      const rFill = rand();
      const initialFillPct =
        rFill > 0.76
          ? Math.floor(80 + rand() * 17)
          : rFill > 0.58
          ? Math.floor(65 + rand() * 14)
          : Math.floor(14 + rand() * 50);

      const numStr = String(i).padStart(2, '0');
      out.push({
        code: `${hub.prefix}-${numStr}`,
        nameEn: `${hub.labelEn} #${numStr}`,
        nameTh: `${hub.labelTh} จุดที่ ${numStr}`,
        lat,
        lng,
        zoneType: zone,
        capacityLiters,
        binHeightMm,
        initialFillPct,
      });
    }
  }
  return out;
}

export async function seedInitialDataIfEmpty(): Promise<void> {
  const existing = await pool.query('SELECT COUNT(*)::int AS cnt FROM sites');
  if ((existing.rows[0]?.cnt ?? 0) > 0) {
    console.log('[seed] Database already seeded — skipping initial seed.');
    return;
  }

  console.log('[seed] Seeding multi-tenant sites, 4-tier RBAC users, BU Campus (25 bins) & Rangsit City (100 bins)...');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const passwordHash = await bcrypt.hash('password123', 10);

    // 1. Insert Site 1: Bangkok University — Rangsit Campus
    const buRes = await client.query<{ id: string }>(
      `INSERT INTO sites (
        slug, name_en, name_th, center_lat, center_lng, default_zoom,
        depot_lat, depot_lng, depot_name_en, depot_name_th,
        full_threshold_pct, overflow_guard_pct, default_env_profile, allow_driver_self_dispatch
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
      [
        'bu-rangsit',
        'Bangkok University — Rangsit Campus',
        'มหาวิทยาลัยกรุงเทพ วิทยาเขตรังสิต',
        14.0389,
        100.6108,
        16,
        14.0402,
        100.6146,
        'BU Facilities & Fleet Maintenance Depot',
        'ศูนย์ซ่อมบำรุงและจุดจอดรถเก็บขยะ ม.กรุงเทพ',
        80,
        85,
        'campus',
        true,
      ]
    );
    const buSiteId = buRes.rows[0].id;

    // 2. Insert Site 2: Rangsit — Khlong Luang Municipality
    const rgsRes = await client.query<{ id: string }>(
      `INSERT INTO sites (
        slug, name_en, name_th, center_lat, center_lng, default_zoom,
        depot_lat, depot_lng, depot_name_en, depot_name_th,
        full_threshold_pct, overflow_guard_pct, default_env_profile, allow_driver_self_dispatch
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
      [
        'rangsit-municipality',
        'Rangsit — Khlong Luang Municipality',
        'เทศบาลนครรังสิต — คลองหลวง',
        14.0280,
        100.6220,
        13,
        14.0185,
        100.6210,
        'Rangsit Municipal Waste Transfer Station',
        'สถานีขนถ่ายขยะมูลฝอยเทศบาลรังสิต',
        80,
        85,
        'urban',
        true,
      ]
    );
    const rgsSiteId = rgsRes.rows[0].id;

    // 3. Insert Trucks
    const buTruck1Res = await client.query<{ id: string }>(
      `INSERT INTO trucks (site_id, name, license_plate, capacity_liters, cost_per_km_thb, co2_kg_per_km, avg_speed_kmh, service_min_per_stop, last_lat, last_lng)
       VALUES ($1,'BU EV Utility Cart #1','BU-EV-01',1200,0.95,0.08,18,2.0,14.0402,100.6146) RETURNING id`,
      [buSiteId]
    );
    const buTruck2Res = await client.query<{ id: string }>(
      `INSERT INTO trucks (site_id, name, license_plate, capacity_liters, cost_per_km_thb, co2_kg_per_km, avg_speed_kmh, service_min_per_stop, last_lat, last_lng)
       VALUES ($1,'BU Mini Rear-Loader #2','ปท 4520',2400,3.80,0.24,22,2.5,14.0402,100.6146) RETURNING id`,
      [buSiteId]
    );

    const rgsTruck1Res = await client.query<{ id: string }>(
      `INSERT INTO trucks (site_id, name, license_plate, capacity_liters, cost_per_km_thb, co2_kg_per_km, avg_speed_kmh, service_min_per_stop, last_lat, last_lng)
       VALUES ($1,'Municipal Compactor #1 (South)','64-8811 ปทุมธานี',5500,6.20,0.62,28,3.0,14.0185,100.6210) RETURNING id`,
      [rgsSiteId]
    );
    const rgsTruck2Res = await client.query<{ id: string }>(
      `INSERT INTO trucks (site_id, name, license_plate, capacity_liters, cost_per_km_thb, co2_kg_per_km, avg_speed_kmh, service_min_per_stop, last_lat, last_lng)
       VALUES ($1,'Municipal Compactor #2 (Central)','64-8812 ปทุมธานี',5500,6.20,0.62,28,3.0,14.0185,100.6210) RETURNING id`,
      [rgsSiteId]
    );
    await client.query(
      `INSERT INTO trucks (site_id, name, license_plate, capacity_liters, cost_per_km_thb, co2_kg_per_km, avg_speed_kmh, service_min_per_stop, last_lat, last_lng)
       VALUES ($1,'Municipal Compactor #3 (North)','64-8813 ปทุมธานี',5500,6.20,0.62,28,3.0,14.0185,100.6210)`,
      [rgsSiteId]
    );

    // 4. Insert 4-Tier RBAC Users
    // Platform SUPER_ADMIN
    await client.query(
      `INSERT INTO users (email, password_hash, full_name, role) VALUES ($1,$2,$3,'SUPER_ADMIN')`,
      ['admin@binpulse.io', passwordHash, 'Nantaphat (BinPulse Super Admin)']
    );

    // BU Rangsit Users
    const buAdmin = await client.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name, role) VALUES ($1,$2,$3,'SITE_ADMIN') RETURNING id`,
      ['admin@bu.ac.th', passwordHash, 'Somchai — BU Facilities Director']
    );
    await client.query(`INSERT INTO user_sites (user_id, site_id) VALUES ($1,$2)`, [buAdmin.rows[0].id, buSiteId]);

    const buOperator = await client.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name, role) VALUES ($1,$2,$3,'SITE_OPERATOR') RETURNING id`,
      ['operator@bu.ac.th', passwordHash, 'Ploy — BU Campus Control Room']
    );
    await client.query(`INSERT INTO user_sites (user_id, site_id) VALUES ($1,$2)`, [buOperator.rows[0].id, buSiteId]);

    const buDriver1 = await client.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name, role, assigned_truck_id) VALUES ($1,$2,$3,'COLLECTOR',$4) RETURNING id`,
      ['driver1@bu.ac.th', passwordHash, 'Natee — BU EV Driver #1', buTruck1Res.rows[0].id]
    );
    await client.query(`INSERT INTO user_sites (user_id, site_id) VALUES ($1,$2)`, [buDriver1.rows[0].id, buSiteId]);

    const buDriver2 = await client.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name, role, assigned_truck_id) VALUES ($1,$2,$3,'COLLECTOR',$4) RETURNING id`,
      ['driver2@bu.ac.th', passwordHash, 'Wichai — BU Utility Driver #2', buTruck2Res.rows[0].id]
    );
    await client.query(`INSERT INTO user_sites (user_id, site_id) VALUES ($1,$2)`, [buDriver2.rows[0].id, buSiteId]);

    // Rangsit Municipality Users
    const rgsAdmin = await client.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name, role) VALUES ($1,$2,$3,'SITE_ADMIN') RETURNING id`,
      ['admin@rangsit-city.go.th', passwordHash, 'Kittisak — Rangsit Municipal Director']
    );
    await client.query(`INSERT INTO user_sites (user_id, site_id) VALUES ($1,$2)`, [rgsAdmin.rows[0].id, rgsSiteId]);

    const rgsOperator = await client.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name, role) VALUES ($1,$2,$3,'SITE_OPERATOR') RETURNING id`,
      ['dispatch@rangsit-city.go.th', passwordHash, 'Arisa — Rangsit Fleet Dispatcher']
    );
    await client.query(`INSERT INTO user_sites (user_id, site_id) VALUES ($1,$2)`, [rgsOperator.rows[0].id, rgsSiteId]);

    const rgsDriver1 = await client.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name, role, assigned_truck_id) VALUES ($1,$2,$3,'COLLECTOR',$4) RETURNING id`,
      ['driver1@rangsit-city.go.th', passwordHash, 'Prasert — Compactor Crew #1', rgsTruck1Res.rows[0].id]
    );
    await client.query(`INSERT INTO user_sites (user_id, site_id) VALUES ($1,$2)`, [rgsDriver1.rows[0].id, rgsSiteId]);

    const rgsDriver2 = await client.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name, role, assigned_truck_id) VALUES ($1,$2,$3,'COLLECTOR',$4) RETURNING id`,
      ['driver2@rangsit-city.go.th', passwordHash, 'Manop — Compactor Crew #2', rgsTruck2Res.rows[0].id]
    );
    await client.query(`INSERT INTO user_sites (user_id, site_id) VALUES ($1,$2)`, [rgsDriver2.rows[0].id, rgsSiteId]);

    // 5. Insert Gateways (1 for BU Campus, 4 for Rangsit Municipality)
    const buGateways: Gateway[] = [];
    const buGwInsert = await client.query<{ id: string }>(
      `INSERT INTO gateways (site_id, serial_number, gateway_eui, name, lat, lng, antenna_height_m, tx_gain_dbi, env_profile, backhaul_type, is_online)
       VALUES ($1,'BP-GW-BU01','AC1F09FFFE900101','GW-BU-01 (Engineering B4 Rooftop)',14.0391,100.6113,26,5.8,'campus','ethernet_poe',TRUE) RETURNING id`,
      [buSiteId]
    );
    buGateways.push({
      id: buGwInsert.rows[0].id,
      siteId: buSiteId,
      serialNumber: 'BP-GW-BU01',
      gatewayEui: 'AC1F09FFFE900101',
      name: 'GW-BU-01 (Engineering B4 Rooftop)',
      lat: 14.0391,
      lng: 100.6113,
      antennaHeightM: 26,
      txGainDbi: 5.8,
      envProfile: 'campus',
      backhaulType: 'ethernet_poe',
      isOnline: true,
    });
    await client.query(
      `INSERT INTO hardware_inventory (site_id, device_type, serial_number, eui, model, status)
       VALUES ($1,'gateway','BP-GW-BU01','AC1F09FFFE900101','RAK7289V2 WisGate Edge Pro','deployed')`,
      [buSiteId]
    );

    const rgsGatewaySpecs = [
      { sn: 'BP-GW-RGS01', eui: 'AC1F09FFFE900201', name: 'GW-RGS-SOUTH (Future Park Tower)', lat: 13.9920, lng: 100.6202, h: 35, env: 'urban' as const, bh: 'ethernet_poe' as const },
      { sn: 'BP-GW-RGS02', eui: 'AC1F09FFFE900202', name: 'GW-RGS-CENTRAL (Khlong Nueng)', lat: 14.0230, lng: 100.6188, h: 30, env: 'campus' as const, bh: 'ethernet_poe' as const },
      { sn: 'BP-GW-RGS03', eui: 'AC1F09FFFE900203', name: 'GW-RGS-NORTH (Chiang Rak Corridor)', lat: 14.0615, lng: 100.6105, h: 28, env: 'campus' as const, bh: 'cellular_4g' as const },
      { sn: 'BP-GW-RGS04', eui: 'AC1F09FFFE900204', name: 'GW-RGS-EAST (Khlong Luang Hall)', lat: 14.0575, lng: 100.6380, h: 32, env: 'campus' as const, bh: 'ethernet_poe' as const },
    ];
    const rgsGateways: Gateway[] = [];
    for (const g of rgsGatewaySpecs) {
      const ins = await client.query<{ id: string }>(
        `INSERT INTO gateways (site_id, serial_number, gateway_eui, name, lat, lng, antenna_height_m, tx_gain_dbi, env_profile, backhaul_type, is_online)
         VALUES ($1,$2,$3,$4,$5,$6,$7,5.8,$8,$9,TRUE) RETURNING id`,
        [rgsSiteId, g.sn, g.eui, g.name, g.lat, g.lng, g.h, g.env, g.bh]
      );
      rgsGateways.push({
        id: ins.rows[0].id,
        siteId: rgsSiteId,
        serialNumber: g.sn,
        gatewayEui: g.eui,
        name: g.name,
        lat: g.lat,
        lng: g.lng,
        antennaHeightM: g.h,
        txGainDbi: 5.8,
        envProfile: g.env,
        backhaulType: g.bh,
        isOnline: true,
      });
      await client.query(
        `INSERT INTO hardware_inventory (site_id, device_type, serial_number, eui, model, status)
         VALUES ($1,'gateway',$2,$3,'RAK7289V2 WisGate Edge Pro','deployed')`,
        [rgsSiteId, g.sn, g.eui]
      );
    }

    // 6. Helper to insert bins + inventory + initial telemetry
    const now = new Date();
    const insertSiteBins = async (siteId: string, prefixTag: string, specs: SeedBinSpec[], gateways: Gateway[]) => {
      for (let i = 0; i < specs.length; i++) {
        const s = specs[i];
        const idxHex = (i + 1).toString(16).padStart(4, '0').toUpperCase();
        const siteHex = prefixTag === 'BU' ? '01' : '02';
        const devEui = `AC1F09FFFE${siteHex}${idxHex}`;
        const serialNumber = `BP-POD-${prefixTag}${String(i + 1).padStart(3, '0')}`;
        const appKey = generateLoRaAppKey();

        const distMm = fillPctToDistanceMm(s.initialFillPct, s.binHeightMm);
        const link = evaluateLoRaLinks({ lat: s.lat, lng: s.lng }, gateways, 1.2);
        const forecast = computeBinForecast({
          currentFillPct: s.initialFillPct,
          zoneType: s.zoneType,
          now,
          fullThresholdPct: 80,
        });
        const tempC = Number((30.5 + (i % 5) * 0.8).toFixed(1));
        const vbatMv = 3595 - (i % 9) * 12;
        const netStatus = !link.reachable
          ? 'dead_zone'
          : (link.bestRssi ?? -125) < -121
          ? 'marginal'
          : 'online';

        const binRes = await client.query<{ id: string }>(
          `INSERT INTO bins (
            site_id, serial_number, dev_eui, join_eui, app_key, code, name_en, name_th,
            lat, lng, zone_type, capacity_liters, bin_height_mm, fill_pct, distance_mm,
            temp_c, vbat_mv, last_rssi, last_snr, last_sf, receiving_gateway_ids,
            network_status, fill_rate_pct_hr, est_full_at, est_overflow_at
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25
          ) RETURNING id`,
          [
            siteId,
            serialNumber,
            devEui,
            DEFAULT_AS923_JOIN_EUI,
            appKey,
            s.code,
            s.nameEn,
            s.nameTh,
            s.lat,
            s.lng,
            s.zoneType,
            s.capacityLiters,
            s.binHeightMm,
            s.initialFillPct,
            distMm,
            tempC,
            vbatMv,
            link.bestRssi,
            link.bestSnr,
            link.assignedSf,
            link.rxInfo.map((r) => r.gatewayId),
            netStatus,
            forecast.currentFillRatePctHr,
            forecast.estFullAtIso,
            forecast.estOverflowAtIso,
          ]
        );
        const binId = binRes.rows[0].id;

        await client.query(
          `INSERT INTO hardware_inventory (site_id, device_type, serial_number, eui, join_eui, app_key, model, status)
           VALUES ($1,'sensor_pod',$2,$3,$4,$5,'BinPulse Pod v1 (RAK3172 + A02YYUW)','deployed')`,
          [siteId, serialNumber, devEui, DEFAULT_AS923_JOIN_EUI, appKey]
        );

        // Seed 6 historical points over past 10 hours for sparkline/history charts
        for (let step = 5; step >= 0; step--) {
          const histTime = new Date(now.getTime() - step * 2 * 3600 * 1000);
          const histFill = Math.max(4, Math.round(s.initialFillPct - step * Math.max(1.5, forecast.currentFillRatePctHr * 1.4)));
          const histDist = fillPctToDistanceMm(histFill, s.binHeightMm);
          const rawHex = bytesToHex(
            encodeBinPayloadBytes({
              msgType: 0,
              flags: { lowBattery: false, unstableEcho: false, highTemp: false, rapidDrop: false },
              fillPct: histFill,
              distanceMm: histDist,
              tempC,
              vbatMv,
              echoSpreadMm: 9,
            })
          );
          await client.query(
            `INSERT INTO sensor_telemetry (
              recorded_at, bin_id, site_id, msg_type, fill_pct, distance_mm, temp_c, vbat_mv, echo_spread_mm, rssi, snr, sf, gateway_count, raw_payload_hex
            ) VALUES ($1,$2,$3,0,$4,$5,$6,$7,9,$8,$9,$10,$11,$12)`,
            [
              histTime.toISOString(),
              binId,
              siteId,
              histFill,
              histDist,
              tempC,
              vbatMv,
              link.bestRssi,
              link.bestSnr,
              link.assignedSf,
              Math.max(1, link.rxInfo.length),
              rawHex,
            ]
          );
        }
      }
    };

    await insertSiteBins(buSiteId, 'BU', BU_CAMPUS_BINS, buGateways);
    await insertSiteBins(rgsSiteId, 'RGS', generateRangsitMunicipalBins(), rgsGateways);

    // 7. Seed Unassigned Factory Hardware Inventory (ready to claim in "Add Trash Can" & "Add Gateway"!)
    for (let k = 26; k <= 33; k++) {
      const sn = `BP-POD-BU${String(k).padStart(3, '0')}`;
      const eui = `AC1F09FFFE01${k.toString(16).padStart(4, '0').toUpperCase()}`;
      await client.query(
        `INSERT INTO hardware_inventory (site_id, device_type, serial_number, eui, join_eui, app_key, model, status)
         VALUES ($1,'sensor_pod',$2,$3,$4,$5,'BinPulse Pod v1 (RAK3172 + A02YYUW)','unassigned')`,
        [buSiteId, sn, eui, DEFAULT_AS923_JOIN_EUI, generateLoRaAppKey()]
      );
    }
    for (let k = 2; k <= 3; k++) {
      const sn = `BP-GW-BU0${k}`;
      const eui = `AC1F09FFFE90010${k}`;
      await client.query(
        `INSERT INTO hardware_inventory (site_id, device_type, serial_number, eui, model, status)
         VALUES ($1,'gateway',$2,$3,'RAK7289V2 WisGate Edge Pro','unassigned')`,
        [buSiteId, sn, eui]
      );
    }

    for (let k = 101; k <= 108; k++) {
      const sn = `BP-POD-RGS${k}`;
      const eui = `AC1F09FFFE02${k.toString(16).padStart(4, '0').toUpperCase()}`;
      await client.query(
        `INSERT INTO hardware_inventory (site_id, device_type, serial_number, eui, join_eui, app_key, model, status)
         VALUES ($1,'sensor_pod',$2,$3,$4,$5,'BinPulse Pod v1 (RAK3172 + A02YYUW)','unassigned')`,
        [rgsSiteId, sn, eui, DEFAULT_AS923_JOIN_EUI, generateLoRaAppKey()]
      );
    }
    for (let k = 5; k <= 6; k++) {
      const sn = `BP-GW-RGS0${k}`;
      const eui = `AC1F09FFFE90020${k}`;
      await client.query(
        `INSERT INTO hardware_inventory (site_id, device_type, serial_number, eui, model, status)
         VALUES ($1,'gateway',$2,$3,'RAK7289V2 WisGate Edge Pro','unassigned')`,
        [rgsSiteId, sn, eui]
      );
    }

    // Also seed 4 global warehouse unassigned pods (not yet assigned to any site) for SUPER_ADMIN demos
    for (let k = 1; k <= 4; k++) {
      const sn = `BP-POD-FACTORY-0${k}`;
      const eui = `AC1F09FFFEFF000${k}`;
      await client.query(
        `INSERT INTO hardware_inventory (site_id, device_type, serial_number, eui, join_eui, app_key, model, status)
         VALUES (NULL,'sensor_pod',$1,$2,$3,$4,'BinPulse Pod v1 (RAK3172 + A02YYUW)','unassigned')`,
        [sn, eui, DEFAULT_AS923_JOIN_EUI, generateLoRaAppKey()]
      );
    }

    await client.query('COMMIT');
    console.log('[seed] Seeding completed successfully!');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[seed] Error seeding database:', err);
    throw err;
  } finally {
    client.release();
  }
}
