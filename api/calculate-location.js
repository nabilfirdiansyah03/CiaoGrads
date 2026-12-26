// Titik awal: Tugu Gading Serpong (Jl. Gading Serpong Boulevard, Pakulonan Barat)
const ORIGIN_LAT = -6.2386;
const ORIGIN_LNG = 106.6462;

// Titik pusat TMII untuk deteksi otomatis radius area TMII
const TMII_LAT = -6.3024;
const TMII_LNG = 106.8952;
const TMII_RADIUS_KM = 2.0;

// Tarif Tiket Masuk TMII
const TMII_WEEKDAY_FEE = 45000;
const TMII_WEEKEND_FEE = 55000;

function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function getDrivingDistanceKm(destLat, destLng) {
  // 1. Coba OSRM Public Router (100% gratis, tanpa API key)
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    const url = `https://router.project-osrm.org/route/v1/driving/${ORIGIN_LNG},${ORIGIN_LAT};${destLng},${destLat}?overview=false`;
    const res = await fetch(url, { signal: controller.signal }).then((r) => r.json());
    clearTimeout(timeout);

    const meters = res?.routes?.[0]?.distance;
    if (typeof meters === "number" && meters >= 0) {
      return Number((meters / 1000).toFixed(1));
    }
  } catch {}

  // 2. Fallback Haversine x 1.3 (estimasi rute jalan)
  const straight = haversineKm(ORIGIN_LAT, ORIGIN_LNG, destLat, destLng);
  return Number((straight * 1.3).toFixed(1));
}

// Hitung transport fee khusus By Owner dari Tugu Gading Serpong:
// 0 - 34.9 km: Gratis | 35 - 49.9 km: 50K | 50 - 99.9 km: 100K | >= 100 km (Non-Jabodeta): 500K
function calculateOwnerTransportFee(distanceKm) {
  if (distanceKm < 35) return 0;
  if (distanceKm < 50) return 50000;
  if (distanceKm < 100) return 100000;
  return 500000;
}

// Ambil koordinat akurat dari link Google Maps (prioritaskan !3d!4d = pin asli)
async function extractCoordsFromGmaps(linkGmaps) {
  if (!linkGmaps) return null;
  let targetUrl = linkGmaps.trim();

  if (targetUrl.includes("maps.app.goo.gl") || targetUrl.includes("goo.gl/maps")) {
    try {
      const resp = await fetch(targetUrl, {
        redirect: "follow",
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; CiaoGradsBot/1.0)"
        }
      });
      if (resp.url) targetUrl = resp.url;
    } catch {}
  }

  const patterns = [
    /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/,
    /[?&]q=(-?\d+\.\d+),(-?\d+\.\d+)/,
    /@(-?\d+\.\d+),(-?\d+\.\d+)/
  ];
  for (const regex of patterns) {
    const m = targetUrl.match(regex);
    if (m) return { lat: Number(m[1]), lng: Number(m[2]), resolvedUrl: targetUrl };
  }
  return null;
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();

  try {
    const {
      lat: rawLat,
      lng: rawLng,
      namaLokasi = "",
      linkGmaps = "",
      tanggalFoto,
      isByOwner = false,
      resolveOnly = false
    } = req.body || {};

    // Mode khusus untuk resolve pin link Google Maps dari LocationPicker
    if (resolveOnly) {
      if (!linkGmaps) {
        return res.status(400).json({ error: "Link Google Maps kosong." });
      }
      const parsed = await extractCoordsFromGmaps(linkGmaps);
      if (!parsed) {
        return res.status(400).json({ error: "Gagal membaca koordinat dari link Google Maps tersebut." });
      }
      return res.status(200).json({
        ok: true,
        lat: parsed.lat,
        lng: parsed.lng,
        resolvedUrl: parsed.resolvedUrl
      });
    }

    if (!tanggalFoto) {
      return res.status(400).json({ error: "Tanggal foto wajib diisi terlebih dahulu." });
    }

    let lat = rawLat !== undefined && rawLat !== null && rawLat !== "" ? Number(rawLat) : null;
    let lng = rawLng !== undefined && rawLng !== null && rawLng !== "" ? Number(rawLng) : null;
    let resolvedUrl = linkGmaps;

    if ((lat === null || lng === null || Number.isNaN(lat) || Number.isNaN(lng)) && linkGmaps) {
      const parsed = await extractCoordsFromGmaps(linkGmaps);
      if (parsed) {
        lat = parsed.lat;
        lng = parsed.lng;
        resolvedUrl = parsed.resolvedUrl;
      }
    }

    if (lat === null || lng === null || Number.isNaN(lat) || Number.isNaN(lng)) {
      return res.status(400).json({
        error: "Titik pin lokasi belum dipilih. Silakan cari lokasi atau klik langsung di peta."
      });
    }

    // 1. Hitung jarak dari Tugu Gading Serpong
    const distanceKm = await getDrivingDistanceKm(lat, lng);
    const isNonJabodeta = distanceKm >= 100;
    const transportFee = isByOwner ? calculateOwnerTransportFee(distanceKm) : 0;

    // 2. Deteksi area TMII (berdasarkan radius koordinat ATAU nama lokasi/link)
    const distToTmii = haversineKm(lat, lng, TMII_LAT, TMII_LNG);
    const combinedText = `${namaLokasi} ${resolvedUrl}`.toLowerCase();
    const isTmii =
      distToTmii <= TMII_RADIUS_KM ||
      combinedText.includes("tmii") ||
      combinedText.includes("taman mini");

    // 3. Tarif TMII: Weekdays 45K, Weekend 55K
    const [y, m, d] = String(tanggalFoto).split("-").map(Number);
    const dayOfWeek = new Date(y, m - 1, d).getDay(); // 0 = Minggu, 6 = Sabtu
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
    const ticketFee = isTmii ? (isWeekend ? TMII_WEEKEND_FEE : TMII_WEEKDAY_FEE) : 0;

    return res.status(200).json({
      ok: true,
      lat,
      lng,
      distanceKm,
      isNonJabodeta,
      transportFee,
      isTmii,
      isWeekend,
      ticketFee
    });
  } catch (err) {
    console.error("calculate-location error:", err);
    return res.status(500).json({ error: err.message });
  }
}