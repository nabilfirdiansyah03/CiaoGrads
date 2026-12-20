import { createClient } from "@supabase/supabase-js";

const supabase = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const { bookingCode } = req.body;

  try {
    const { data: b, error } = await supabase
      .from("bookings")
      .select("*")
      .eq("booking_code", bookingCode)
      .single();

    if (error || !b) return res.status(404).json({ error: "Booking tidak ditemukan" });

    const sisa = b.total_harga - b.paid_amount;
    if (sisa <= 0) return res.status(400).json({ error: "Tagihan sudah lunas" });

    const orderId = `${b.booking_code}-FINAL-${Date.now().toString().slice(-4)}`;
    const baseUrl = process.env.MIDTRANS_IS_PRODUCTION === "true"
      ? "https://api.midtrans.com/v2/charge"
      : "https://api.sandbox.midtrans.com/v2/charge";

    const auth = Buffer.from(process.env.MIDTRANS_SERVER_KEY + ":").toString("base64");
    const qris = await fetch(baseUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Basic ${auth}` },
      body: JSON.stringify({
        payment_type: "qris",
        transaction_details: { order_id: orderId, gross_amount: Math.round(sisa) },
        customer_details: { first_name: b.nama_lengkap, email: b.email, phone: b.no_telp },
        qris: { acquirer: "gopay" }
      })
    }).then((r) => r.json());

    const qrAction = qris.actions?.find((a) => a.name === "generate-qr-code");
    await supabase.from("payments").insert({
      booking_id: b.id,
      order_id: orderId,
      payment_type: "PELUNASAN",
      amount: sisa,
      qris_url: qrAction?.url || "",
      qris_string: qris.qr_string || ""
    });

    return res.status(200).json({
      orderId,
      amount: sisa,
      qrisUrl: qrAction?.url,
      qrisString: qris.qr_string
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}