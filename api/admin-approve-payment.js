import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.VITE_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

async function triggerGas(payload) {
  if (!process.env.GAS_WEBAPP_URL) return null;
  try {
    const resp = await fetch(process.env.GAS_WEBAPP_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secret: process.env.GAS_SECRET_KEY,
        ...payload
      })
    });
    return await resp.json();
  } catch (err) {
    console.error("GAS trigger error:", err.message);
    return null;
  }
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();

  try {
    // 1. Validasi Token Login Admin
    const authHeader = req.headers.authorization || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) return res.status(401).json({ error: "Unauthorized: token tidak ditemukan." });

    const { data: userData, error: authErr } = await supabase.auth.getUser(token);
    if (authErr || !userData?.user) {
      return res.status(401).json({ error: "Sesi admin tidak valid. Silakan login ulang." });
    }

    const { paymentId, action = "APPROVE" } = req.body || {};
    if (!paymentId) return res.status(400).json({ error: "paymentId wajib diisi." });

    // 2. Ambil data payment & booking
    const { data: payment, error: payErr } = await supabase
      .from("payments")
      .select("*")
      .eq("id", paymentId)
      .single();

    if (payErr || !payment) {
      return res.status(404).json({ error: "Data pembayaran tidak ditemukan." });
    }

    if (payment.status === "PAID") {
      return res.status(400).json({ error: "Pembayaran ini sudah pernah disetujui." });
    }

    // Jika Admin klik TOLAK
    if (action === "REJECT") {
      await supabase.from("payments").update({ status: "CANCELLED" }).eq("id", payment.id);
      return res.status(200).json({ ok: true, rejected: true });
    }

    const { data: booking, error: bookErr } = await supabase
      .from("bookings")
      .select("*")
      .eq("id", payment.booking_id)
      .single();

    if (bookErr || !booking) {
      return res.status(404).json({ error: "Data booking terkait tidak ditemukan." });
    }

    // 3. Tandai payment PAID
    await supabase
      .from("payments")
      .update({ status: "PAID" })
      .eq("id", payment.id);

    const amount = Number(payment.amount || 0);
    const meta = payment.metadata || {};
    const pType = String(payment.payment_type || "").toUpperCase();
    let updatedBooking = booking;

    // A. PEMBAYARAN RESCHEDULE
    if (pType === "RESCHEDULE") {
      const patch = {
        tanggal_foto: meta.tanggal_foto || booking.tanggal_foto,
        waktu_foto: meta.waktu_foto || booking.waktu_foto,
        nama_lokasi: meta.nama_lokasi || booking.nama_lokasi,
        link_gmaps: meta.link_gmaps || booking.link_gmaps,
        transport_fee: Number(meta.transport_fee ?? booking.transport_fee ?? 0),
        ticket_fee: Number(meta.ticket_fee ?? booking.ticket_fee ?? 0),
        reschedule_fee: Number(booking.reschedule_fee || 0) + Number(meta.reschedule_fee_add || 150000),
        total_harga: Number(booking.total_harga || 0) + amount,
        paid_amount: Number(booking.paid_amount || 0) + amount
      };
      const { data, error } = await supabase.from("bookings").update(patch).eq("id", booking.id).select().single();
      if (error) throw error;
      updatedBooking = data;

      await triggerGas({ action: "UPDATE_GCAL", booking: updatedBooking, payment });
      return res.status(200).json({ ok: true, booking: updatedBooking });
    }

    // B. PEMBAYARAN UPGRADE PAKET
    if (pType === "UPGRADE") {
      const patch = {
        package_id: meta.package_id || booking.package_id,
        package_name: meta.package_name || booking.package_name,
        harga_paket: Number(meta.harga_paket ?? booking.harga_paket),
        durasi_menit: Number(meta.durasi_menit ?? booking.durasi_menit),
        is_by_owner: meta.is_by_owner !== undefined ? Boolean(meta.is_by_owner) : booking.is_by_owner,
        total_harga: Number(booking.total_harga || 0) + amount,
        paid_amount: Number(booking.paid_amount || 0) + amount
      };
      const { data, error } = await supabase.from("bookings").update(patch).eq("id", booking.id).select().single();
      if (error) throw error;
      updatedBooking = data;

      await triggerGas({ action: "UPDATE_GCAL", booking: updatedBooking, payment });
      return res.status(200).json({ ok: true, booking: updatedBooking });
    }

    // C. PEMBAYARAN ADDITIONAL SERVICES (ADDON)
    if (pType === "ADDON") {
      const items = Array.isArray(meta.items) ? meta.items : [];
      const existingAddons = Array.isArray(booking.addons) ? booking.addons : [];
      const patch = {
        addons: [...existingAddons, ...items],
        total_harga: Number(booking.total_harga || 0) + amount,
        paid_amount: Number(booking.paid_amount || 0) + amount,
        extra_tone_quota: Number(booking.extra_tone_quota || 0),
        extra_removal_quota: Number(booking.extra_removal_quota || 0),
        detail_retouch_quota: Number(booking.detail_retouch_quota || 0),
        has_2year_storage: Boolean(booking.has_2year_storage),
        has_carousel_edit: Boolean(booking.has_carousel_edit),
        has_all_raw_files: Boolean(booking.has_all_raw_files),
        has_all_tone_edit: Boolean(booking.has_all_tone_edit)
      };

      for (const it of items) {
        const id = String(it.id || "").toLowerCase();
        const name = String(it.name || "").toLowerCase();
        const qty = Number(it.qty || 1);

        if (id === "ap-gdrive2y" || name.includes("2-year") || name.includes("2 year")) patch.has_2year_storage = true;
        else if (id === "ap-carousel" || name.includes("carousel")) patch.has_carousel_edit = true;
        else if (id === "ap-allraw" || name.includes("all raw")) patch.has_all_raw_files = true;
        else if (id === "ap-alltone" || name.includes("all tone")) patch.has_all_tone_edit = true;
        else if (id.includes("tone") || name.includes("tone")) patch.extra_tone_quota += qty;
        else if (id.includes("removal") || name.includes("remove") || name.includes("removal")) patch.extra_removal_quota += qty;
        else if (id.includes("retouch") || name.includes("retouch")) patch.detail_retouch_quota += qty;
      }

      const { data, error } = await supabase.from("bookings").update(patch).eq("id", booking.id).select().single();
      if (error) throw error;
      updatedBooking = data;

      await triggerGas({ action: "UPDATE_GCAL", booking: updatedBooking, payment });
      return res.status(200).json({ ok: true, booking: updatedBooking });
    }

    // D. PEMBAYARAN PELUNASAN
    if (pType === "PELUNASAN") {
      const newPaid = Number(booking.paid_amount || 0) + amount;
      const patch = {
        paid_amount: newPaid,
        payment_status: newPaid >= Number(booking.total_harga || 0) ? "PAID_FULL" : "DP_PAID"
      };
      const { data, error } = await supabase.from("bookings").update(patch).eq("id", booking.id).select().single();
      if (error) throw error;
      updatedBooking = data;

      await triggerGas({ action: "ON_PELUNASAN_PAID", booking: updatedBooking });
      return res.status(200).json({ ok: true, booking: updatedBooking });
    }

    // E. PEMBAYARAN BOOKING BARU (DP / FULL)
    const newPaid = Number(booking.paid_amount || 0) + amount;
    const isFull = newPaid >= Number(booking.total_harga || 0);
    const patch = {
      paid_amount: newPaid,
      payment_status: isFull ? "PAID_FULL" : "DP_PAID",
      booking_status: booking.booking_status === "PENDING_DP" ? "CONFIRMED" : booking.booking_status
    };

    const { data, error } = await supabase.from("bookings").update(patch).eq("id", booking.id).select().single();
    if (error) throw error;
    updatedBooking = data;

    // Buat Folder GDrive, Event GCal, Backup Sheet & Kirim Email Invoice + Link Tracking
    if (!updatedBooking.gdrive_folder_id) {
      const gasRes = await triggerGas({ action: "ON_DP_PAID", booking: updatedBooking });
      if (gasRes?.ok) {
        const { data: synced } = await supabase
          .from("bookings")
          .update({
            gdrive_folder_id: gasRes.folderId || null,
            gdrive_folder_url: gasRes.folderUrl || null,
            gcal_event_id: gasRes.eventId || null
          })
          .eq("id", updatedBooking.id)
          .select()
          .single();
        if (synced) updatedBooking = synced;
      }
    }

    return res.status(200).json({ ok: true, booking: updatedBooking });
  } catch (err) {
    console.error("admin-approve-payment error:", err);
    return res.status(500).json({ error: err.message });
  }
}