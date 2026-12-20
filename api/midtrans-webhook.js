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

    // 1. Verifikasi langsung ke Midtrans Core API (bebas error mismatch signature Access Keys baru)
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

    // Jika status masih pending, langsung balas 200 agar Midtrans tidak retry terus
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

    // 4. Jika pembayaran sukses (settlement / capture)
    const isPaid =
      transaction_status === "settlement" ||
      (transaction_status === "capture" && fraud_status !== "challenge");

    if (!isPaid) {
      return res.status(200).json({ ok: true, status: transaction_status });
    }

    // Cegah double-proses jika Midtrans mengirim notifikasi ulang
    if (payment.status === "PAID") {
      return res.status(200).json({ ok: true, message: "Sudah diproses sebelumnya" });
    }

    // Update status payment
    await supabase
      .from("payments")
      .update({ status: "PAID" })
      .eq("id", payment.id);

    // Ambil data booking terkait
    const { data: booking, error: bookErr } = await supabase
      .from("bookings")
      .select("*")
      .eq("id", payment.booking_id)
      .single();

    if (bookErr || !booking) {
      return res.status(404).json({ error: "Data booking tidak ditemukan" });
    }

    const newPaidAmount = Number(booking.paid_amount || 0) + Number(payment.amount || 0);
    const newPaymentStatus = newPaidAmount >= Number(booking.total_harga) ? "PAID_FULL" : "DP_PAID";
    const newBookingStatus =
      booking.booking_status === "PENDING_DP" ? "CONFIRMED" : booking.booking_status;

    // Update Supabase lebih dulu agar polling di frontend langsung berhasil
    const { data: updatedBooking } = await supabase
      .from("bookings")
      .update({
        paid_amount: newPaidAmount,
        payment_status: newPaymentStatus,
        booking_status: newBookingStatus
      })
      .eq("id", booking.id)
      .select()
      .single();

    // 5. Panggil Google Apps Script (GDrive, GCal, Email Invoice, Backup Sheet)
   // 5. Panggil Google Apps Script (GDrive, GCal, Email Invoice, Backup Sheet)
    if (process.env.GAS_WEBAPP_URL) {
      try {
        const gasAction = payment.payment_type === "PELUNASAN" ? "ON_PELUNASAN_PAID" : "ON_DP_PAID";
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

        console.log("GAS Response:", JSON.stringify(gasRes));

        // Tangkap format camelCase, snake_case, maupun yang dibungkus dalam .data
        const payload = gasRes?.data || gasRes || {};
        const folderId =
          payload.gdrive_folder_id || payload.gdriveFolderId || payload.folder_id || payload.folderId;
        const folderUrl =
          payload.gdrive_folder_url || payload.gdriveFolderUrl || payload.folder_url || payload.folderUrl;
        const eventId =
          payload.gcal_event_id || payload.gcalEventId || payload.event_id || payload.eventId;

        const patch = {};
        if (folderId) patch.gdrive_folder_id = folderId;
        if (folderUrl) patch.gdrive_folder_url = folderUrl;
        if (eventId) patch.gcal_event_id = eventId;

        if (Object.keys(patch).length > 0) {
          await supabase.from("bookings").update(patch).eq("id", booking.id);
        }
      } catch (gasErr) {
        console.error("GAS Worker error:", gasErr.message);
      }
    }

    return res.status(200).json({
      ok: true,
      order_id,
      payment_status: newPaymentStatus,
      booking_status: newBookingStatus
    });
  } catch (err) {
    console.error("Webhook error:", err);
    return res.status(500).json({ error: err.message });
  }
}