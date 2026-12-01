import pg from 'pg';

const { Pool } = pg;

export const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://binpulse:binpulse_secret@localhost:5432/binpulse';

export const pool = new Pool({
  connectionString: DATABASE_URL,
  max: 15,
});

export async function waitForDatabase(maxRetries = 30): Promise<void> {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      console.log(`[db] Waiting for PostgreSQL/TimescaleDB (attempt ${attempt}/${maxRetries})...`);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw new Error('Could not connect to PostgreSQL/TimescaleDB after maximum retries');
}

export async function migrateDatabase(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query(`
      DO $$
      BEGIN
        CREATE EXTENSION IF NOT EXISTS "pgcrypto";
      EXCEPTION WHEN OTHERS THEN
        RAISE NOTICE 'pgcrypto extension check skipped: %', SQLERRM;
      END $$;
    `);

    await client.query(`
      DO $$
      BEGIN
        CREATE EXTENSION IF NOT EXISTS timescaledb CASCADE;
      EXCEPTION WHEN OTHERS THEN
        RAISE NOTICE 'TimescaleDB extension not available, using standard PostgreSQL tables: %', SQLERRM;
      END $$;
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS sites (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        slug TEXT UNIQUE NOT NULL,
        name_en TEXT NOT NULL,
        name_th TEXT NOT NULL,
        center_lat DOUBLE PRECISION NOT NULL,
        center_lng DOUBLE PRECISION NOT NULL,
        default_zoom INTEGER NOT NULL DEFAULT 15,
        depot_lat DOUBLE PRECISION NOT NULL,
        depot_lng DOUBLE PRECISION NOT NULL,
        depot_name_en TEXT NOT NULL DEFAULT 'Main Truck Depot',
        depot_name_th TEXT NOT NULL DEFAULT 'จุดจอดรถเก็บขยะหลัก',
        full_threshold_pct INTEGER NOT NULL DEFAULT 80,
        overflow_guard_pct INTEGER NOT NULL DEFAULT 85,
        default_env_profile TEXT NOT NULL DEFAULT 'campus',
        allow_driver_self_dispatch BOOLEAN NOT NULL DEFAULT TRUE,
        webhook_url TEXT,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS trucks (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        license_plate TEXT NOT NULL,
        capacity_liters INTEGER NOT NULL DEFAULT 2000,
        cost_per_km_thb DOUBLE PRECISION NOT NULL DEFAULT 4.5,
        co2_kg_per_km DOUBLE PRECISION NOT NULL DEFAULT 0.27,
        avg_speed_kmh DOUBLE PRECISION NOT NULL DEFAULT 25.0,
        service_min_per_stop DOUBLE PRECISION NOT NULL DEFAULT 2.5,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        last_lat DOUBLE PRECISION,
        last_lng DOUBLE PRECISION,
        last_heading_deg DOUBLE PRECISION DEFAULT 0,
        gps_source TEXT DEFAULT 'depot',
        last_location_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        full_name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('SUPER_ADMIN', 'SITE_ADMIN', 'SITE_OPERATOR', 'COLLECTOR')),
        assigned_truck_id UUID REFERENCES trucks(id) ON DELETE SET NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS user_sites (
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
        PRIMARY KEY (user_id, site_id)
      );

      CREATE TABLE IF NOT EXISTS hardware_inventory (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        site_id UUID REFERENCES sites(id) ON DELETE SET NULL,
        device_type TEXT NOT NULL CHECK (device_type IN ('sensor_pod', 'gateway')),
        serial_number TEXT UNIQUE NOT NULL,
        eui TEXT UNIQUE NOT NULL,
        join_eui TEXT,
        app_key TEXT,
        model TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'unassigned' CHECK (status IN ('unassigned', 'deployed', 'retired')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS gateways (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
        serial_number TEXT NOT NULL,
        gateway_eui TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        lat DOUBLE PRECISION NOT NULL,
        lng DOUBLE PRECISION NOT NULL,
        antenna_height_m DOUBLE PRECISION NOT NULL DEFAULT 20.0,
        tx_gain_dbi DOUBLE PRECISION NOT NULL DEFAULT 5.8,
        env_profile TEXT NOT NULL DEFAULT 'campus',
        backhaul_type TEXT NOT NULL DEFAULT 'ethernet_poe',
        is_online BOOLEAN NOT NULL DEFAULT TRUE,
        last_seen_at TIMESTAMPTZ DEFAULT NOW(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS bins (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
        serial_number TEXT NOT NULL,
        dev_eui TEXT UNIQUE NOT NULL,
        join_eui TEXT NOT NULL DEFAULT 'AC1F09FFFEC45200',
        app_key TEXT NOT NULL,
        code TEXT NOT NULL,
        name_en TEXT NOT NULL,
        name_th TEXT NOT NULL,
        lat DOUBLE PRECISION NOT NULL,
        lng DOUBLE PRECISION NOT NULL,
        zone_type TEXT NOT NULL DEFAULT 'academic',
        capacity_liters INTEGER NOT NULL DEFAULT 240,
        bin_height_mm INTEGER NOT NULL DEFAULT 980,
        fill_pct INTEGER NOT NULL DEFAULT 20,
        distance_mm INTEGER NOT NULL DEFAULT 790,
        temp_c DOUBLE PRECISION NOT NULL DEFAULT 31.5,
        vbat_mv INTEGER NOT NULL DEFAULT 3590,
        last_rssi INTEGER,
        last_snr DOUBLE PRECISION,
        last_sf INTEGER DEFAULT 7,
        receiving_gateway_ids TEXT[] NOT NULL DEFAULT '{}',
        network_status TEXT NOT NULL DEFAULT 'online',
        fill_rate_pct_hr DOUBLE PRECISION NOT NULL DEFAULT 2.0,
        est_full_at TIMESTAMPTZ,
        est_overflow_at TIMESTAMPTZ,
        last_telemetry_at TIMESTAMPTZ DEFAULT NOW(),
        last_collected_at TIMESTAMPTZ,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS sensor_telemetry (
        recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        bin_id UUID NOT NULL REFERENCES bins(id) ON DELETE CASCADE,
        site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
        msg_type INTEGER NOT NULL DEFAULT 0,
        fill_pct INTEGER NOT NULL,
        distance_mm INTEGER NOT NULL,
        temp_c DOUBLE PRECISION NOT NULL,
        vbat_mv INTEGER NOT NULL,
        echo_spread_mm INTEGER NOT NULL DEFAULT 8,
        rssi INTEGER,
        snr DOUBLE PRECISION,
        sf INTEGER,
        gateway_count INTEGER NOT NULL DEFAULT 1,
        raw_payload_hex TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_telemetry_bin_time ON sensor_telemetry (bin_id, recorded_at DESC);
      CREATE INDEX IF NOT EXISTS idx_telemetry_site_time ON sensor_telemetry (site_id, recorded_at DESC);
    `);

    await client.query(`
      DO $$
      BEGIN
        PERFORM create_hypertable('sensor_telemetry', 'recorded_at', if_not_exists => TRUE);
      EXCEPTION WHEN OTHERS THEN
        RAISE NOTICE 'Hypertable conversion skipped (standard table indexed): %', SQLERRM;
      END $$;
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS routes (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'finished', 'cancelled')),
        shift_window_hours INTEGER NOT NULL DEFAULT 6,
        routing_source TEXT NOT NULL DEFAULT 'osrm',
        planned_distance_km DOUBLE PRECISION NOT NULL DEFAULT 0,
        actual_distance_km DOUBLE PRECISION,
        fixed_baseline_km DOUBLE PRECISION NOT NULL DEFAULT 0,
        distance_saved_km DOUBLE PRECISION NOT NULL DEFAULT 0,
        time_saved_min INTEGER NOT NULL DEFAULT 0,
        fuel_saved_thb DOUBLE PRECISION NOT NULL DEFAULT 0,
        co2_saved_kg DOUBLE PRECISION NOT NULL DEFAULT 0,
        summary_json JSONB,
        started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        finished_at TIMESTAMPTZ
      );

      CREATE TABLE IF NOT EXISTS route_trips (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        route_id UUID NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
        trip_number INTEGER NOT NULL,
        truck_id UUID REFERENCES trucks(id) ON DELETE SET NULL,
        assigned_collector_id UUID REFERENCES users(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned', 'in_progress', 'completed')),
        planned_load_liters INTEGER NOT NULL DEFAULT 0,
        truck_capacity_liters INTEGER NOT NULL DEFAULT 2000,
        planned_distance_km DOUBLE PRECISION NOT NULL DEFAULT 0,
        planned_duration_min INTEGER NOT NULL DEFAULT 0,
        polyline_coords JSONB NOT NULL DEFAULT '[]'::jsonb,
        started_at TIMESTAMPTZ,
        completed_at TIMESTAMPTZ
      );

      CREATE TABLE IF NOT EXISTS route_stops (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        route_id UUID NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
        trip_id UUID NOT NULL REFERENCES route_trips(id) ON DELETE CASCADE,
        bin_id UUID NOT NULL REFERENCES bins(id) ON DELETE CASCADE,
        stop_order INTEGER NOT NULL,
        selection_reason TEXT NOT NULL DEFAULT 'FULL_NOW',
        fill_at_start INTEGER NOT NULL,
        predicted_fill_at_window INTEGER NOT NULL,
        est_liters INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'collected', 'skipped')),
        skip_reason TEXT,
        collected_at TIMESTAMPTZ
      );

      CREATE TABLE IF NOT EXISTS alerts (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
        bin_id UUID REFERENCES bins(id) ON DELETE CASCADE,
        gateway_id UUID REFERENCES gateways(id) ON DELETE CASCADE,
        severity TEXT NOT NULL CHECK (severity IN ('critical', 'warning', 'info')),
        alert_type TEXT NOT NULL,
        title_en TEXT NOT NULL,
        title_th TEXT NOT NULL,
        detail TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved')),
        webhook_sent BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        resolved_at TIMESTAMPTZ
      );
    `);

    console.log('[db] Schema & TimescaleDB hypertable ready.');
  } finally {
    client.release();
  }
}
