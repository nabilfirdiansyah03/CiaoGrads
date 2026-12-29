import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.VITE_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();

  try {
    const {
      email,
      namaLengkap,
      noTelp,
      instagram,
      universitas,
      igMuaKebaya,
      namaLokasi,
      linkGmaps,
      tanggalFoto,
      waktuFoto,
      packageId,
      selectedAddons = [],
      lat = null,
      lng = null,
      distanceKm = 0,
      transportFee = 0,
      isTmii = false,
      ticketFee = 0
    } = req.body || {};

    if (!email || !namaLengkap || !noTelp || !universitas || !tanggalFoto || !waktuFoto || !packageId) {
      return res.status(400).json({ error: "Data booking wajib belum lengkap." });
    }

    // 1. Ambil paket & add-on resmi dari Supabase (anti manipulasi harga dari frontend)
    const { data: configs, error: cfgErr } = await supabase
      .from("pricing_config")
      .select("*")
      .eq("is_active", true);

    if (cfgErr || !configs) {
      throw new Error("Gagal memuat konfigurasi harga.");
    }

    const pkg = configs.find((c) => c.id === packageId);
    if (!pkg) {
      return res.status(404).json({ error: "Paket tidak ditemukan." });
    }

    const addonsResolved = [];
    let hargaAddon = 0;
    let extraDurasi = 0;
    let has2YearStorage = false;

    for (const item of selectedAddons) {
      const cfg = configs.find((c) => c.id === item.id);
      const qty = Math.max(0, Number(item.qty || 0));
      if (!cfg || qty === 0) continue;

      addonsResolved.push({
        id: cfg.id,
        name: cfg.name,
        price: Number(cfg.price),
        qty
      });
      hargaAddon += Number(cfg.price) * qty;
      extraDurasi += Number(cfg.duration_minutes || 0) * qty;
      if (cfg.id.includes("gdrive2y")) has2YearStorage = true;
    }

    const hargaPaket = Number(pkg.price);
    const durasiMenit = Number(pkg.duration_minutes || 60) + extraDurasi;
    const isByOwner = pkg.category === "package_owner";
    const finalTransport = isByOwner ? Number(transportFee || 0) : 0;
    const finalTicket = Number(ticketFee || 0);
    const finalIsTmii = Boolean(isTmii) || finalTicket > 0;
    const totalHarga = hargaPaket + hargaAddon + finalTransport + finalTicket;

    // 2. Generate kode booking unik (CG-2027-XXXX)
    const year = new Date().getFullYear();
    const rand = Math.floor(1000 + Math.random() * 9000);
    const bookingCode = `CG-${year}-${rand}`;

    // 3. Simpan booking ke Supabase (Full Payment 100%)
    const { data: booking, error: bookErr } = await supabase
      .from("bookings")
      .insert({
        booking_code: bookingCode,
        email,
        nama_lengkap: namaLengkap,
        no_telp: noTelp,
        instagram: instagram || "",
        universitas,
        ig_mua_kebaya: igMuaKebaya || "",
        nama_lokasi: namaLokasi,
        link_gmaps: linkGmaps,
        lat: lat !== null && lat !== "" ? Number(lat) : null,
        lng: lng !== null && lng !== "" ? Number(lng) : null,
        distance_km: Number(distanceKm || 0),
        is_tmii: finalIsTmii,
        tanggal_foto: tanggalFoto,
        waktu_foto: waktuFoto,
        package_id: pkg.id,
        package_name: pkg.name,
        harga_paket: hargaPaket,
        harga_addon: hargaAddon,
        durasi_menit: durasiMenit,
        is_by_owner: isByOwner,
        addons: addonsResolved,
        transport_fee: finalTransport,
        ticket_fee: finalTicket,
        total_harga: totalHarga,
        dp_amount: totalHarga,
        paid_amount: 0,
        payment_status: "UNPAID",
        booking_status: "PENDING_DP",
        has_2year_storage: has2YearStorage
      })
      .select()
      .single();

    if (bookErr) throw bookErr;

    // 4. Cek mode pembayaran: MANUAL (Transfer BCA) vs MIDTRANS (QRIS)
    const orderId = `${bookingCode}-FULL`;
    const manualPayment = process.env.PAYMENT_MODE === "MANUAL";
    let qrisUrl = null;
    let qrisString = null;

    if (!manualPayment) {
      const chargeUrl =
        process.env.MIDTRANS_IS_PRODUCTION === "true"
          ? "https://api.midtrans.com/v2/charge"
          : "https://api.sandbox.midtrans.com/v2/charge";

      const auth = Buffer.from(process.env.MIDTRANS_SERVER_KEY + ":").toString("base64");
      const midtransRes = await fetch(chargeUrl, {
        method: "POST",
        headers: {
          Authorization: `Basic ${auth}`,
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify({
          payment_type: "qris",
          transaction_details: {
            order_id: orderId,
            gross_amount: Math.round(totalHarga)
          },
          customer_details: {
            first_name: namaLengkap,
            email,
            phone: noTelp
          }
        })
      }).then((r) => r.json());

      if (midtransRes.status_code !== "201" && midtransRes.status_code !== "200") {
        throw new Error(midtransRes.status_message || "Gagal membuat QRIS Midtrans.");
      }

      const qrisAction = (midtransRes.actions || []).find((a) => a.name === "generate-qr-code");
      qrisUrl = qrisAction?.url || null;
      qrisString = midtransRes.qr_string || null;
    }

    // 5. Simpan record pembayaran ke tabel payments
    const { error: payErr } = await supabase.from("payments").insert({
      booking_id: booking.id,
      order_id: orderId,
      payment_type: "FULL",
      amount: totalHarga,
      status: "PENDING"
    });
    if (payErr) throw payErr;

    return res.status(200).json({
      ok: true,
      bookingCode,
      orderId,
      amount: totalHarga,
      dpAmount: totalHarga,
      manualPayment,
      bankName: process.env.MANUAL_BANK_NAME || "BCA",
      accountNumber: process.env.MANUAL_BANK_NUMBER || "4621042569",
      accountHolder: process.env.MANUAL_BANK_HOLDER || "CiaoGrads",
      qrisUrl,
      qrisString
    });
  } catch (err) {
    console.error("create-booking error:", err);
    return res.status(500).json({ error: err.message });
  }
}