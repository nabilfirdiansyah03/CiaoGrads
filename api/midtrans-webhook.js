import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.VITE_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();

  try {
    const { order_id } = req.body || {};
    if (!order_id) {
      return res.status(400).json({ error: "order_id tidak ditemukan" });
    }

    // 1. Verifikasi langsung ke Midtrans Core API
    const statusBase =
      process.env.MIDTRANS_IS_PRODUCTION === "true"
        ? "https://api.midtrans.com/v2"
        : "https://api.sandbox.midtrans.com/v2";

    const auth = Buffer.from(process.env.MIDTRANS_SERVER_KEY + ":").toString("base64");
    const verifyRes = await fetch(`${statusBase}/${order_id}/status`, {
      headers: {
        Authorization: `Basic ${auth}`,
        Accept: "application/json"
      }
    }).then((r) => r.json());

    if (verifyRes.status_code !== "200" && verifyRes.status_code !== "201") {
      return res.status(403).json({ error: "Transaksi tidak valid di Midtrans", detail: verifyRes });
    }

    const transaction_status = verifyRes.transaction_status;
    const fraud_status = verifyRes.fraud_status;

    if (transaction_status === "pending") {
      return res.status(200).json({ ok: true, status: "pending" });
    }

    // 2. Ambil data payment dari Supabase
    const { data: payment, error: payErr } = await supabase
      .from("payments")
      .select("*")
      .eq("order_id", order_id)
      .single();

    if (payErr || !payment) {
      return res.status(404).json({ error: "Data payment tidak ditemukan di Supabase" });
    }

    // 3. Jika pembayaran gagal / expired
    if (["expire", "cancel", "deny"].includes(transaction_status)) {
      await supabase
        .from("payments")
        .update({ status: transaction_status.toUpperCase() })
        .eq("id", payment.id);

      return res.status(200).json({ ok: true, status: transaction_status });
    }

    // 4. Cek apakah sudah lunas (settlement / capture)
    const isPaid =
      transaction_status === "settlement" ||
      (transaction_status === "capture" && fraud_status !== "challenge");

    if (!isPaid) {
      return res.status(200).json({ ok: true, status: transaction_status });
    }

    // Cegah double-proses jika Midtrans retry
    if (payment.status === "PAID") {
      return res.status(200).json({ ok: true, message: "Sudah diproses sebelumnya" });
    }

    await supabase.from("payments").update({ status: "PAID" }).eq("id", payment.id);

    const { data: booking, error: bookErr } = await supabase
      .from("bookings")
      .select("*")
      .eq("id", payment.booking_id)
      .single();

    if (bookErr || !booking) {
      return res.status(404).json({ error: "Data booking tidak ditemukan" });
    }

    const meta = payment.metadata || {};
    let bookingPatch = {};
    let gasAction = "ON_DP_PAID";

    if (payment.payment_type === "RESCHEDULE") {
      const newTotal = Number(booking.total_harga || 0) + Number(payment.amount || 0);
      const newPaid = Number(booking.paid_amount || 0) + Number(payment.amount || 0);

      bookingPatch = {
        tanggal_foto: meta.tanggal_foto || booking.tanggal_foto,
        waktu_foto: meta.waktu_foto || booking.waktu_foto,
        nama_lokasi: meta.nama_lokasi || booking.nama_lokasi,
        link_gmaps: meta.link_gmaps || booking.link_gmaps,
        transport_fee: meta.transport_fee ?? booking.transport_fee,
        ticket_fee: meta.ticket_fee ?? booking.ticket_fee,
        reschedule_fee: Number(booking.reschedule_fee || 0) + Number(meta.reschedule_fee_add || 150000),
        total_harga: newTotal,
        paid_amount: newPaid,
        payment_status: newPaid >= newTotal ? "PAID_FULL" : "DP_PAID"
      };
      gasAction = "UPDATE_GCAL";
    } else if (payment.payment_type === "UPGRADE") {
      const newTotal = Number(booking.total_harga || 0) + Number(payment.amount || 0);
      const newPaid = Number(booking.paid_amount || 0) + Number(payment.amount || 0);

      bookingPatch = {
        package_id: meta.package_id || booking.package_id,
        package_name: meta.package_name || booking.package_name,
        harga_paket: meta.harga_paket ?? booking.harga_paket,
        durasi_menit: meta.durasi_menit ?? booking.durasi_menit,
        is_by_owner: meta.is_by_owner ?? booking.is_by_owner,
        total_harga: newTotal,
        paid_amount: newPaid,
        payment_status: newPaid >= newTotal ? "PAID_FULL" : "DP_PAID"
      };
      gasAction = "UPDATE_GCAL";
    } else {
      // Pembayaran Booking Baru (FULL 100%) atau Pelunasan lama
      const newPaid = Number(booking.paid_amount || 0) + Number(payment.amount || 0);
      const newPaymentStatus = newPaid >= Number(booking.total_harga) ? "PAID_FULL" : "DP_PAID";
      const newBookingStatus =
        booking.booking_status === "PENDING_DP" ? "CONFIRMED" : booking.booking_status;

      bookingPatch = {
        paid_amount: newPaid,
        payment_status: newPaymentStatus,
        booking_status: newBookingStatus
      };
      gasAction = payment.payment_type === "PELUNASAN" ? "ON_PELUNASAN_PAID" : "ON_DP_PAID";
    }

    const { data: updatedBooking } = await supabase
      .from("bookings")
      .update(bookingPatch)
      .eq("id", booking.id)
      .select()
      .single();

    // 5. Panggil Google Apps Script (GDrive, GCal, Sheet, Email)
    if (process.env.GAS_WEBAPP_URL) {
      try {
        const gasRes = await fetch(process.env.GAS_WEBAPP_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            secret: process.env.GAS_SECRET_KEY,
            action: gasAction,
            booking: updatedBooking || booking,
            payment
          })
        }).then((r) => r.json());

        const payload = gasRes?.data || gasRes || {};
        const folderId =
          payload.gdrive_folder_id || payload.gdriveFolderId || payload.folder_id || payload.folderId;
        const folderUrl =
          payload.gdrive_folder_url || payload.gdriveFolderUrl || payload.folder_url || payload.folderUrl;
        const eventId =
          payload.gcal_event_id || payload.gcalEventId || payload.event_id || payload.eventId;

        const gasPatch = {};
        if (folderId) gasPatch.gdrive_folder_id = folderId;
        if (folderUrl) gasPatch.gdrive_folder_url = folderUrl;
        if (eventId) gasPatch.gcal_event_id = eventId;

        if (Object.keys(gasPatch).length > 0) {
          await supabase.from("bookings").update(gasPatch).eq("id", booking.id);
        }
      } catch (gasErr) {
        console.error("GAS Worker error:", gasErr.message);
      }
    }

    return res.status(200).json({
      ok: true,
      order_id,
      payment_type: payment.payment_type,
      booking_status: updatedBooking?.booking_status,
      payment_status: updatedBooking?.payment_status
    });
  } catch (err) {
    console.error("Webhook error:", err);
    return res.status(500).json({ error: err.message });
  }
}