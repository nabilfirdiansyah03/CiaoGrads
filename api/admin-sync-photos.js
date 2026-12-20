import { createClient } from "@supabase/supabase-js";

const supabase = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();

  // Pastikan pemanggil adalah Admin yang sudah login Supabase
  const token = req.headers.authorization?.replace("Bearer ", "");
  if (!token) return res.status(401).json({ error: "Unauthorized" });
  const { data: authData, error: authErr } = await supabase.auth.getUser(token);
  if (authErr || !authData?.user) return res.status(401).json({ error: "Sesi admin tidak valid" });

  const { bookingId } = req.body;
  try {
    const { data: b } = await supabase.from("bookings").select("*").eq("id", bookingId).single();
    if (!b?.gdrive_folder_id) return res.status(400).json({ error: "Folder Google Drive belum tersedia" });

    const gasRes = await fetch(process.env.GAS_WEBAPP_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secret: process.env.GAS_SECRET_KEY,
        action: "SYNC_PHOTOS",
        folderId: b.gdrive_folder_id
      })
    }).then((r) => r.json());

    if (!gasRes.ok) throw new Error(gasRes.error || "Gagal membaca folder Google Drive");

    await supabase.from("bookings").update({
      photos: gasRes.photos,
      booking_status: b.booking_status === "CONFIRMED" || b.booking_status === "SHOT_DONE" ? "PHOTO_READY" : b.booking_status
    }).eq("id", b.id);

    return res.status(200).json({ ok: true, count: gasRes.photos.length, photos: gasRes.photos });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}