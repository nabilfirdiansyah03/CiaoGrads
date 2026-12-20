import { createClient } from "@supabase/supabase-js";

const supabase = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const { bookingCode, action, payload } = req.body;

  const { data: b } = await supabase.from("bookings").select("*").eq("booking_code", bookingCode).single();
  if (!b) return res.status(404).json({ error: "Booking tidak ditemukan" });

  // A. RESCHEDULE (Ubah tanggal/jam/lokasi -> +Rp150.000, maksimal H-3)
  if (action === "RESCHEDULE") {
    const diffDays = (new Date(b.tanggal_foto) - new Date()) / 86400000;
    if (diffDays < 3) {
      return res.status(400).json({ error: "Reschedule maksimal H-3 sebelum sesi. Hubungi admin untuk booking ulang." });
    }
    const newRescheduleFee = b.reschedule_fee + 150000;
    const newTotal = b.harga_paket + b.harga_addon + (payload.transportFee ?? b.transport_fee) + (payload.ticketFee ?? b.ticket_fee) + newRescheduleFee;

    const { data: updated } = await supabase.from("bookings").update({
      tanggal_foto: payload.tanggalFoto,
      waktu_foto: payload.waktuFoto,
      nama_lokasi: payload.namaLokasi,
      link_gmaps: payload.linkGmaps,
      transport_fee: payload.transportFee ?? b.transport_fee,
      ticket_fee: payload.ticketFee ?? b.ticket_fee,
      reschedule_fee: newRescheduleFee,
      reschedule_count: b.reschedule_count + 1,
      total_harga: newTotal,
      payment_status: b.paid_amount >= newTotal ? "PAID_FULL" : "DP_PAID"
    }).eq("id", b.id).select().single();

    // Sinkronkan perubahan ke Google Calendar
    await fetch(process.env.GAS_WEBAPP_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: process.env.GAS_SECRET_KEY, action: "UPDATE_GCAL", booking: updated })
    });
    return res.status(200).json({ ok: true, booking: updated });
  }

  // B. UPGRADE PAKET (Tanpa denda 150k, hanya selisih harga paket)
  if (action === "UPGRADE_PACKAGE") {
    const { data: newPkg } = await supabase.from("pricing_config").select("*").eq("id", payload.packageId).single();
    if (!newPkg || newPkg.price < b.harga_paket) {
      return res.status(400).json({ error: "Hanya diperbolehkan upgrade ke paket yang lebih tinggi." });
    }
    const newTotal = newPkg.price + b.harga_addon + b.transport_fee + b.ticket_fee + b.reschedule_fee;
    const { data: updated } = await supabase.from("bookings").update({
      package_id: newPkg.id,
      package_name: newPkg.name,
      harga_paket: newPkg.price,
      is_by_owner: newPkg.category === "package_owner",
      total_harga: newTotal,
      payment_status: b.paid_amount >= newTotal ? "PAID_FULL" : "DP_PAID"
    }).eq("id", b.id).select().single();

    await fetch(process.env.GAS_WEBAPP_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: process.env.GAS_SECRET_KEY, action: "UPDATE_GCAL", booking: updated })
    });
    return res.status(200).json({ ok: true, booking: updated });
  }

  // C. SUBMIT PILIHAN FOTO ALA FASTPIK
  if (action === "SUBMIT_PHOTOS") {
    if (b.photo_selection_locked) return res.status(400).json({ error: "Pilihan foto sudah dikunci." });
    const { data: updated } = await supabase.from("bookings").update({
      selected_photos: payload.selectedFileNames, // array ["DSC001.JPG", "DSC003.JPG"]
      photo_selection_locked: true,
      booking_status: "PHOTO_SELECTED"
    }).eq("id", b.id).select().single();

    return res.status(200).json({ ok: true, booking: updated });
  }

  return res.status(400).json({ error: "Action tidak dikenali" });
}