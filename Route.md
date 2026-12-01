# Route.md — เส้นทางการเก็บประจำวัน (Route & Collection)

> เอกสารออกแบบ algorithm (ยังไม่ลงมือเขียนโค้ด)

## 1. ขอบเขตฟีเจอร์

| # | ความต้องการ | ส่วนที่รับผิดชอบ |
|---|---|---|
| 1 | ปุ่ม **"เริ่มเส้นทางการเก็บ"** → เลือกถังที่เต็ม → เรียงลำดับ → วาดเส้นทางบนแผนที่ | `planRoute()` + `drawRoute()` |
| 2 | กด **"เก็บแล้ว"** ทีละจุด → ถังนั้นรีเซ็ตเป็น 0% | `collectStop()` |
| 3 | จบรอบ → **สรุปผล** (จำนวนถังที่เก็บ, ระยะทางโดยประมาณ ฯลฯ) | `finishRoute()` → `buildSummary()` |

---

## 2. โมเดลข้อมูล

```ts
Bin {
  id: string
  name: string
  lat: number
  lng: number
  fillLevel: number        // 0–100 (%)
  capacityL?: number       // ความจุ (ลิตร) ใช้คำนวณปริมาณขยะที่เก็บได้ (ถ้ามี)
  lastCollectedAt?: string // ISO time
}

Depot {                    // จุดเริ่ม/จุดจบของรถเก็บขยะ
  lat: number
  lng: number
}

RouteStop {
  binId: string
  order: number            // ลำดับที่วางแผนไว้ (1, 2, 3, ...)
  fillAtStart: number      // % ตอนวางแผน (snapshot)
  status: 'pending' | 'collected' | 'skipped'
  collectedAt?: string
}

Route {
  id: string
  status: 'active' | 'finished' | 'cancelled'
  startedAt: string
  finishedAt?: string
  depot: Depot
  stops: RouteStop[]
  plannedDistanceKm: number
}

RouteSummary {
  plannedCount: number
  collectedCount: number
  skippedCount: number
  plannedDistanceKm: number
  actualDistanceKm: number   // คิดตามลำดับที่เก็บจริง
  durationMin: number
  wasteCollectedL?: number   // Σ (fillAtStart/100 × capacityL)
}
```

**ค่าคงที่ (ปรับได้)**

| ชื่อ | ค่าเริ่มต้น | ความหมาย |
|---|---|---|
| `FULL_THRESHOLD` | `80` | ถังที่ `fillLevel ≥ 80%` ถือว่า "เต็ม" |
| `ROAD_FACTOR` | `1.3` | ตัวคูณแปลงระยะเส้นตรงเป็นระยะถนนโดยประมาณ |
| `RETURN_TO_DEPOT` | `true` | รวมระยะเดินทางกลับจุดเริ่มหรือไม่ |
| `TWO_OPT_MAX_ITER` | `1000` | กันลูปไม่จบของ 2-opt |

---

## 3. ภาพรวม State Machine

```
        ┌──────────┐  กด "เริ่มเส้นทางการเก็บ"   ┌──────────┐
        │   IDLE   │ ─────────────────────────▶ │  ACTIVE  │
        └──────────┘   (มีถังเต็ม ≥ 1 ใบ)         └──────────┘
             ▲                                    │   │  กด "เก็บแล้ว"/"ข้าม"
             │                                    │   └──▶ (อัปเดต stop, วนอยู่ใน ACTIVE)
             │ กด "ปิด"                             │
        ┌──────────┐   ทุก stop ไม่เป็น pending      │
        │ SUMMARY  │ ◀──────────────────────────────┘
        └──────────┘   หรือกด "จบรอบ" เอง
```

- **IDLE**: แสดงแผนที่ถังทั้งหมดตามปกติ
- **ACTIVE**: แสดงเส้นทาง + หมุดลำดับ + ไฮไลต์ "จุดถัดไป" + ปุ่ม เก็บแล้ว/ข้าม
- **SUMMARY**: แสดงผลสรุป, บันทึกประวัติ, เคลียร์เส้นทางออกจากแผนที่เมื่อปิด

---

## 4. Algorithm หลัก

### 4.1 คำนวณระยะทาง — Haversine

ระยะเส้นตรงบนผิวโลกระหว่าง 2 พิกัด (ไม่ต้องพึ่ง API ภายนอก):

```
function haversineKm(a, b):
    R = 6371                         // รัศมีโลก (km)
    dLat = toRad(b.lat - a.lat)
    dLng = toRad(b.lng - a.lng)
    h = sin²(dLat/2) + cos(toRad(a.lat)) · cos(toRad(b.lat)) · sin²(dLng/2)
    return 2 · R · asin(√h)

function roadKm(a, b):
    return haversineKm(a, b) × ROAD_FACTOR
```

> ทำไมไม่ใช้ระยะถนนจริง: ระยะจริงต้องเรียก routing API (เช่น OSRM / Google Directions) ซึ่งเพิ่มความซับซ้อนและต้องต่อเน็ต — โจทย์ต้องการแค่ "ระยะทางโดยประมาณ" จึงใช้ Haversine × `ROAD_FACTOR` ก่อน และเผื่อช่องให้เปลี่ยนเป็น routing API ได้ภายหลัง (ดูหัวข้อ 8)

### 4.2 สร้าง Distance Matrix

คำนวณครั้งเดียวแล้วใช้ซ้ำ เพื่อไม่ต้องคำนวณ Haversine ซ้ำใน 2-opt

```
function buildMatrix(points):          // points[0] = depot, points[1..n] = bins
    m = (n+1)×(n+1)
    for i in 0..n:
        for j in i+1..n:
            m[i][j] = m[j][i] = roadKm(points[i], points[j])
    return m
```

### 4.3 เลือกถังที่ต้องเก็บ

```
function selectFullBins(bins):
    return bins.filter(b => b.fillLevel >= FULL_THRESHOLD)
```

### 4.4 เรียงลำดับ — Nearest Neighbor + 2-opt

ปัญหานี้คือ **Traveling Salesman Problem (TSP)** ซึ่งหาคำตอบที่ดีที่สุดแท้จริงได้ช้า (NP-hard)
จำนวนถังต่อวันมีไม่มาก (หลักสิบ) จึงใช้ heuristic 2 ขั้นที่เร็วและได้ผลดีพอ:

**ขั้นที่ 1 — Nearest Neighbor (สร้างเส้นทางเริ่มต้น)**
เริ่มที่ depot แล้วไปถังที่ใกล้ที่สุดที่ยังไม่ไป วนจนครบ

```
function nearestNeighbor(m, n):
    tour = [0]                         // เริ่มที่ depot
    visited = {0}
    current = 0
    while |visited| < n+1:
        next = argmin_{j ∉ visited} m[current][j]
        tour.push(next); visited.add(next); current = next
    return tour                        // [0, b1, b2, ..., bn]
```

**ขั้นที่ 2 — 2-opt (ปรับปรุงเส้นทาง)**
ลองกลับด้านช่วงย่อยของเส้นทาง ถ้าทำให้สั้นลงก็ใช้ — ผลคือ "คลายเส้นที่ตัดกัน" ออก

```
            ก่อน (เส้นตัดกัน)              หลัง 2-opt
        A ──────╲  ╱────── D          A ─────────── D
                 ╳                    
        C ──────╱  ╲────── B          C ─────────── B
```

```
function twoOpt(tour, m, returnToDepot):
    improved = true; iter = 0
    while improved and iter < TWO_OPT_MAX_ITER:
        improved = false; iter++
        for i in 1 .. len(tour)-2:              // ไม่ย้าย depot (index 0)
            for k in i+1 .. len(tour)-1:
                a = tour[i-1]; b = tour[i]
                c = tour[k];   d = (k+1 < len(tour)) ? tour[k+1]
                                 : (returnToDepot ? tour[0] : null)
                before = m[a][b] + (d≠null ? m[c][d] : 0)
                after  = m[a][c] + (d≠null ? m[b][d] : 0)
                if after < before - ε:           // ε = 1e-9 กันปัดเศษ
                    reverse(tour, i, k)
                    improved = true
    return tour
```

**รวมเป็น planRoute**

```
function planRoute(bins, depot):
    full = selectFullBins(bins)
    if full.length == 0: return { error: 'NO_FULL_BINS' }

    points = [depot, ...full]
    m = buildMatrix(points)
    tour = nearestNeighbor(m, full.length)
    if full.length >= 3: tour = twoOpt(tour, m, RETURN_TO_DEPOT)

    stops = tour[1..].map((idx, i) => RouteStop{
        binId: points[idx].id, order: i+1,
        fillAtStart: points[idx].fillLevel, status: 'pending'
    })
    return Route{ status:'active', startedAt: now(), depot, stops,
                  plannedDistanceKm: tourLength(tour, m, RETURN_TO_DEPOT) }

function tourLength(tour, m, returnToDepot):
    sum = Σ m[tour[i]][tour[i+1]]  for i in 0..len-2
    if returnToDepot: sum += m[tour[last]][tour[0]]
    return sum
```

**ความซับซ้อน**

| ขั้น | Time | หมายเหตุ |
|---|---|---|
| Distance matrix | O(n²) | |
| Nearest Neighbor | O(n²) | |
| 2-opt (ต่อ 1 รอบ) | O(n²) | ปกติจบใน ไม่กี่รอบ |
| **รวม** | ≈ O(n²·k) | n = 50 ถัง ใช้เวลา < 10 ms บนเบราว์เซอร์ |

### 4.5 วาดเส้นทางบนแผนที่

```
function drawRoute(route):
    coords = [depot, ...route.stops.map(s => bin(s.binId))]
    if RETURN_TO_DEPOT: coords.push(depot)
    drawPolyline(coords)                         // เช่น Leaflet L.polyline
    for s in route.stops:
        drawNumberedMarker(bin(s.binId), s.order, colorOf(s.status))
    highlight(nextPendingStop(route))            // จุดถัดไปที่ควรไป
    fitBounds(coords)
```

| สถานะ stop | สีหมุด |
|---|---|
| pending (จุดถัดไป) | น้ำเงิน + กระพริบ/ขนาดใหญ่ |
| pending | ส้ม |
| collected | เขียว ✓ |
| skipped | เทา |

### 4.6 กด "เก็บแล้ว" / "ข้าม"

ผู้ใช้กดได้ **ทุกจุด ไม่จำเป็นต้องเรียงตามลำดับ** (หน้างานจริงอาจสลับ) แต่ UI จะแนะนำจุดถัดไปเสมอ

```
function collectStop(route, binId):
    stop = route.stops.find(s => s.binId == binId)
    if route.status != 'active' or stop == null or stop.status != 'pending':
        return                                    // idempotent: กดซ้ำไม่มีผล
    stop.status = 'collected'
    stop.collectedAt = now()

    bin = getBin(binId)
    bin.fillLevel = 0                             // ⬅ รีเซ็ตเป็น 0%
    bin.lastCollectedAt = stop.collectedAt
    saveBin(bin); saveRoute(route)
    redraw(route)

    if route.stops.every(s => s.status != 'pending'):
        finishRoute(route)

function skipStop(route, binId):                  // เช่น เข้าไม่ได้/ถังหาย
    ...เหมือนข้างบน แต่ status = 'skipped' และ "ไม่" รีเซ็ต fillLevel
```

### 4.7 สรุปผลหลังจบรอบ

```
function finishRoute(route):          // เรียกอัตโนมัติ หรือกด "จบรอบ" เอง
    route.status = 'finished'
    route.finishedAt = now()
    // stop ที่ยัง pending ตอนกดจบเอง → นับเป็น skipped
    route.stops.filter(pending).forEach(s => s.status = 'skipped')
    summary = buildSummary(route)
    saveHistory(route, summary)
    showSummary(summary)

function buildSummary(route):
    collected = route.stops.filter(s => s.status == 'collected')
                           .sortBy(s => s.collectedAt)   // ลำดับที่เก็บจริง
    path = [depot, ...collected.map(bin)]
    if RETURN_TO_DEPOT and collected.length > 0: path.push(depot)

    return RouteSummary{
        plannedCount:      route.stops.length,
        collectedCount:    collected.length,
        skippedCount:      count(status == 'skipped'),
        plannedDistanceKm: round(route.plannedDistanceKm, 2),
        actualDistanceKm:  round(Σ roadKm(path[i], path[i+1]), 2),
        durationMin:       minutes(route.finishedAt - route.startedAt),
        wasteCollectedL:   Σ (s.fillAtStart/100 × bin(s).capacityL)  // ถ้ามี capacity
    }
```

**ตัวอย่างหน้าสรุป**

```
┌─────────── สรุปรอบการเก็บ 26/11/2026 ───────────┐
│ ถังที่วางแผน          8 ถัง                       │
│ เก็บแล้ว             7 ถัง   ✓                    │
│ ข้าม                 1 ถัง   (ถัง #B-12)          │
│ ระยะทางตามแผน        12.40 km                    │
│ ระยะทางจริง (ประมาณ)  13.05 km                    │
│ เวลาที่ใช้            1 ชม. 25 นาที                 │
│ ปริมาณขยะโดยประมาณ    1,320 ลิตร                  │
└──────────────────────────────────────────────┘
```

---

## 5. Flow ทั้งหมด (End-to-end)

```
[ผู้ใช้กด "เริ่มเส้นทางการเก็บ"]
        │
        ▼
 มี route active ค้างอยู่? ──ใช่──▶ ถาม "ทำต่อ / ยกเลิกแล้วเริ่มใหม่"
        │ไม่
        ▼
 selectFullBins() ──ว่าง──▶ แจ้ง "ไม่มีถังที่เต็ม" → จบ
        │
        ▼
 buildMatrix → nearestNeighbor → twoOpt
        │
        ▼
 สร้าง Route (snapshot) → บันทึก → drawRoute()
        │
        ▼
 ┌─▶ ผู้ใช้กด "เก็บแล้ว"/"ข้าม" ที่จุดใดจุดหนึ่ง
 │      │
 │      ▼
 │   อัปเดต stop + (เก็บแล้ว → fillLevel = 0) → redraw
 │      │
 │   ยังมี pending? ──ใช่──┘
 │      │ไม่ (หรือกด "จบรอบ")
 │      ▼
 │   finishRoute → buildSummary → แสดงสรุป → บันทึกประวัติ
```

---

## 6. Edge Cases

| กรณี | การจัดการ |
|---|---|
| ไม่มีถังเต็มเลย | ไม่สร้าง route, แสดงข้อความแจ้ง |
| มีถังเต็ม 1–2 ใบ | ข้าม 2-opt (ไม่มีผล) ใช้ผล Nearest Neighbor ได้เลย |
| ถังพิกัดซ้ำกัน | ระยะ = 0 ไม่มีปัญหา, หมุดลำดับแสดงซ้อนกัน (เลื่อนเล็กน้อยเพื่อให้เห็น) |
| ถังอื่นเต็มเพิ่มระหว่างรอบ | **ไม่เพิ่มเข้า route อัตโนมัติ** (route เป็น snapshot) — แสดงแจ้งเตือนเล็ก ๆ ให้รอบหน้า |
| fillLevel ของถังใน route เปลี่ยนระหว่างรอบ (จาก sensor) | ไม่กระทบ route; ตอนกด "เก็บแล้ว" จะรีเซ็ตเป็น 0 ตามปกติ |
| กด "เก็บแล้ว" ซ้ำ / กดจุดที่ไม่อยู่ใน route | idempotent — ไม่ทำอะไร |
| รีเฟรชหน้า / ปิดเบราว์เซอร์ระหว่างรอบ | route บันทึกไว้ (DB หรือ storage) → โหลดกลับมาเป็น ACTIVE ต่อได้ |
| กด "จบรอบ" ก่อนเก็บครบ | stop ที่เหลือ → `skipped`, ถังเหล่านั้นไม่รีเซ็ต |
| ยกเลิก route | status = `cancelled`, ไม่สร้างสรุป, ถังที่ "เก็บแล้ว" ไปแล้วยังคงเป็น 0% |
| ไม่มีพิกัด depot | ใช้ถังที่ใกล้ตำแหน่งปัจจุบันของผู้ใช้ (GPS) หรือถังแรกเป็นจุดเริ่ม |

---

## 7. Test Cases (สำหรับตอนเขียนโค้ด)

| # | Input | Expected |
|---|---|---|
| T1 | ถังทุกใบ < 80% | `NO_FULL_BINS`, ไม่มี route |
| T2 | ถังเต็ม 1 ใบ | route มี 1 stop, ระยะ = depot→ถัง(→depot) |
| T3 | ถังเต็ม 4 ใบที่มุมสี่เหลี่ยม | เส้นทางเดินรอบขอบ ไม่มีเส้นตัดกัน |
| T4 | ข้อมูลที่ Nearest Neighbor ให้เส้นตัดกัน | หลัง 2-opt ระยะรวมลดลงและไม่มีเส้นตัด |
| T5 | `planRoute` | ระยะหลัง 2-opt ≤ ระยะ NN เสมอ |
| T6 | `collectStop` | `fillLevel` = 0, `status` = collected, มี `collectedAt` |
| T7 | `collectStop` ซ้ำ 2 ครั้ง | ผลเหมือนกดครั้งเดียว |
| T8 | เก็บครบทุกจุด | เปลี่ยนเป็น SUMMARY อัตโนมัติ, `collectedCount` = จำนวน stop |
| T9 | เก็บ 3 จาก 5 แล้วกดจบ | collected 3, skipped 2, ถังที่ skip ค่า fill ไม่เปลี่ยน |
| T10 | `haversineKm` กรุงเทพฯ (13.7563, 100.5018) → เชียงใหม่ (18.7883, 98.9853) | ≈ 580 km (คลาดเคลื่อนได้ ±5 km) |

---

## 8. การต่อยอด (ยังไม่ทำในเฟสนี้)

- **ระยะถนนจริง**: เปลี่ยน `roadKm()` ให้เรียก OSRM `/table` (ได้ matrix ทีเดียว) และใช้ `/route` เพื่อวาดเส้นตามถนนจริงแทนเส้นตรง — ส่วนที่เหลือของ algorithm ไม่ต้องแก้
- **เก็บแบบฉวยโอกาส**: ถังที่ 60–79% และอยู่ห่างจากเส้นทางไม่เกิน X เมตร ให้เพิ่มเข้า route ด้วย
- **ความจุรถ (CVRP)**: ถ้ารถเต็มก่อนครบ ให้แบ่งเป็นหลายเที่ยว/หลายคัน
- **Or-opt / 3-opt**: ปรับปรุงเส้นทางเพิ่มถ้าจำนวนถังเยอะขึ้น
- **คำนวณ ETA**: ระยะ ÷ ความเร็วเฉลี่ย + เวลาเก็บต่อถัง
