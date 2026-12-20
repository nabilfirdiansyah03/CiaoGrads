import crypto from "crypto";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const notif = req.body;

  // 1. Validasi Signature Midtrans (Wajib untuk keamanan)
  const rawSig = `${notif.order_id}${notif.status_code}${notif.gross_amount}${process.env.MIDTRANS_SERVER_KEY}`;
  const expectedSig = crypto.createHash("sha512").update(rawSig).digest("hex");
  if (expectedSig !== notif.signature_key) {
    return res.status(403).json({ error: "Invalid signature" });
  }

  if (notif.transaction_status === "settlement" || notif.transaction_status === "capture") {
    const { data: pay } = await supabase
      .from("payments")
      .select("*, bookings(*)")
      .eq("order_id", notif.order_id)
      .single();

    if (!pay || pay.status === "SETTLEMENT") return res.status(200).json({ ok: true });

    await supabase.from("payments").update({ status: "SETTLEMENT", paid_at: new Date().toISOString() }).eq("id", pay.id);

    const b = pay.bookings;
    const newPaid = b.paid_amount + pay.amount;
    const isFull = newPaid >= b.total_harga;

    await supabase.from("bookings").update({
      paid_amount: newPaid,
      payment_status: isFull ? "PAID_FULL" : "DP_PAID",
      booking_status: b.booking_status === "PENDING_DP" ? "CONFIRMED" : b.booking_status
    }).eq("id", b.id);

    // 2. Panggil Google Apps Script di latar belakang
    const updatedBooking = { ...b, paid_amount: newPaid };
    if (pay.payment_type === "DP") {
      const gasRes = await fetch(process.env.GAS_WEBAPP_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret: process.env.GAS_SECRET_KEY, action: "ON_DP_PAID", booking: updatedBooking })
      }).then((r) => r.json());

      if (gasRes.ok) {
        await supabase.from("bookings").update({
          gdrive_folder_id: gasRes.folderId,
          gdrive_folder_url: gasRes.folderUrl,
          gcal_event_id: gasRes.eventId
        }).eq("id", b.id);
      }
    } else {
      await fetch(process.env.GAS_WEBAPP_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret: process.env.GAS_SECRET_KEY, action: "SEND_FULL_PAID_EMAIL", booking: updatedBooking })
      });
    }
  }

  return res.status(200).json({ ok: true });
}