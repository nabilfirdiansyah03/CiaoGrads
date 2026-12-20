import { createClient } from "@supabase/supabase-js";

const supabase = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function extractCoords(rawUrl) {
  let finalUrl = rawUrl.trim();
  if (!/^https?:\/\//i.test(finalUrl)) finalUrl = "https://" + finalUrl;
  const resp = await fetch(finalUrl, { redirect: "follow" });
  finalUrl = resp.url;

  // Cari pola @lat,lng atau !3dlat!4dlng
  let m = finalUrl.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || finalUrl.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if (!m) return null;
  return { lat: parseFloat(m[1]), lng: parseFloat(m[2]) };
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const { linkGmaps, tanggalFoto, isByOwner } = req.body;

  try {
    const coords = await extractCoords(linkGmaps);
    if (!coords) {
      return res.status(400).json({ error: "Link Google Maps tidak valid atau koordinat tidak terbaca." });
    }

    const { data: settingsRows } = await supabase.from("app_settings").select("*");
    const settings = Object.fromEntries(settingsRows.map((r) => [r.key, r.value]));

    // 1. Hitung Jarak Jalan Raya dari Allogio Kolam Renang (khusus By Owner)
    let distanceKm = 0;
    let transportFee = 0;

    if (isByOwner) {
      const origin = settings.origin_point;
      try {
        const orsUrl = `https://api.openrouteservice.org/v2/directions/driving-car?api_key=${process.env.ORS_API_KEY}&start=${origin.lng},${origin.lat}&end=${coords.lng},${coords.lat}`;
        const orsRes = await fetch(orsUrl);
        const orsJson = await orsRes.json();
        distanceKm = Number((orsJson.features[0].properties.summary.distance / 1000).toFixed(1));
      } catch {
        // Fallback jika ORS sedang sibuk
        distanceKm = Number((haversineKm(origin.lat, origin.lng, coords.lat, coords.lng) * 1.3).toFixed(1));
      }

      const tiers = settings.transport_tiers;
      const matched = tiers.find((t) => distanceKm <= t.max_km);
      transportFee = matched ? matched.fee : tiers[tiers.length - 1].fee;
    }

    // 2. Cek Geofencing TMII + Weekday (45k) vs Weekend (55k)
    const tmii = settings.tmii_rule;
    const distToTmii = haversineKm(tmii.lat, tmii.lng, coords.lat, coords.lng);
    const isTmii = distToTmii <= tmii.radius_km;
    let ticketFee = 0;

    if (isTmii && tanggalFoto) {
      const day = new Date(tanggalFoto + "T00:00:00").getDay(); // 0=Minggu, 6=Sabtu
      const isWeekend = day === 0 || day === 6;
      ticketFee = isWeekend ? tmii.weekend_fee : tmii.weekday_fee;
    }

    return res.status(200).json({ ...coords, distanceKm, transportFee, isTmii, ticketFee });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}