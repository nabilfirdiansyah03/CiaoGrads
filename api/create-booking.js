import { createClient } from "@supabase/supabase-js";

const supabase = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

async function createMidtransQris(orderId, grossAmount, customer) {
  const baseUrl = process.env.MIDTRANS_IS_PRODUCTION === "true"
    ? "https://api.midtrans.com/v2/charge"
    : "https://api.sandbox.midtrans.com/v2/charge";

  const auth = Buffer.from(process.env.MIDTRANS_SERVER_KEY + ":").toString("base64");
  const resp = await fetch(baseUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Basic ${auth}` },
    body: JSON.stringify({
      payment_type: "qris",
      transaction_details: { order_id: orderId, gross_amount: Math.round(grossAmount) },
      customer_details: { first_name: customer.nama, email: customer.email, phone: customer.phone },
      qris: { acquirer: "gopay" }
    })
  });
  return resp.json();
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const body = req.body;

  try {
    // Validasi harga murni dari database (anti manipulasi frontend)
    const { data: configs } = await supabase.from("pricing_config").select("*");
    const pkg = configs.find((c) => c.id === body.packageId);
    if (!pkg) return res.status(400).json({ error: "Paket tidak valid" });

    let hargaAddon = 0;
    let extraMenit = 0;
    let has2Yr = false;
    const validAddons = (body.selectedAddons || []).map((a) => {
      const cfg = configs.find((c) => c.id === a.id);
      if (!cfg) return null;
      const qty = Math.max(1, Number(a.qty || 1));
      hargaAddon += cfg.price * qty;
      extraMenit += cfg.duration_minutes * qty;
      if (cfg.id === "ag-gdrive2y") has2Yr = true;
      return { id: cfg.id, name: cfg.name, price: cfg.price, qty, duration: cfg.duration_minutes };
    }).filter(Boolean);

    const totalHarga = pkg.price + hargaAddon + Number(body.transportFee || 0) + Number(body.ticketFee || 0);
    const dpAmount = Math.ceil(totalHarga / 2);
    const bookingCode = `CG-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;

    const { data: booking, error } = await supabase.from("bookings").insert({
      booking_code: bookingCode,
      email: body.email,
      nama_lengkap: body.namaLengkap,
      no_telp: body.noTelp,
      instagram: body.instagram,
      universitas: body.universitas,
      ig_mua_kebaya: body.igMuaKebaya,
      nama_lokasi: body.namaLokasi,
      link_gmaps: body.linkGmaps,
      lat: body.lat,
      lng: body.lng,
      distance_km: body.distanceKm || 0,
      is_tmii: Boolean(body.isTmii),
      tanggal_foto: body.tanggalFoto,
      waktu_foto: body.waktuFoto,
      durasi_menit: pkg.duration_minutes + extraMenit,
      is_by_owner: pkg.category === "package_owner",
      package_id: pkg.id,
      package_name: pkg.name,
      addons: validAddons,
      harga_paket: pkg.price,
      harga_addon: hargaAddon,
      transport_fee: Number(body.transportFee || 0),
      ticket_fee: Number(body.ticketFee || 0),
      total_harga: totalHarga,
      dp_amount: dpAmount,
      has_2year_storage: has2Yr
    }).select().single();

    if (error) throw error;

    const orderId = `${bookingCode}-DP`;
    const qris = await createMidtransQris(orderId, dpAmount, {
      nama: body.namaLengkap, email: body.email, phone: body.noTelp
    });

    const qrAction = qris.actions?.find((a) => a.name === "generate-qr-code");
    await supabase.from("payments").insert({
      booking_id: booking.id,
      order_id: orderId,
      payment_type: "DP",
      amount: dpAmount,
      qris_url: qrAction?.url || "",
      qris_string: qris.qr_string || ""
    });

    return res.status(200).json({
      bookingCode,
      orderId,
      dpAmount,
      totalHarga,
      qrisUrl: qrAction?.url,
      qrisString: qris.qr_string
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}