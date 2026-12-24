import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.VITE_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

async function createMidtransQris(orderId, amount, booking) {
  const chargeUrl =
    process.env.MIDTRANS_IS_PRODUCTION === "true"
      ? "https://api.midtrans.com/v2/charge"
      : "https://api.sandbox.midtrans.com/v2/charge";

  const auth = Buffer.from(process.env.MIDTRANS_SERVER_KEY + ":").toString("base64");
  const resp = await fetch(chargeUrl, {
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
        gross_amount: Math.round(amount)
      },
      customer_details: {
        first_name: booking.nama_lengkap,
        email: booking.email,
        phone: booking.no_telp
      }
    })
  }).then((r) => r.json());

  if (resp.status_code !== "201" && resp.status_code !== "200") {
    throw new Error(resp.status_message || "Gagal membuat QRIS Midtrans");
  }

  const qrisAction = (resp.actions || []).find((a) => a.name === "generate-qr-code");
  return {
    qrisUrl: qrisAction?.url || null,
    qrisString: resp.qr_string || null
  };
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();

  try {
    const { bookingCode, action, payload } = req.body || {};
    if (!bookingCode || !action) {
      return res.status(400).json({ error: "bookingCode dan action wajib diisi" });
    }

    const { data: booking, error: bookErr } = await supabase
      .from("bookings")
      .select("*")
      .eq("booking_code", bookingCode)
      .single();

    if (bookErr || !booking) {
      return res.status(404).json({ error: "Booking tidak ditemukan" });
    }

    // 1. SUBMIT PILIHAN FOTO (Tetap langsung simpan tanpa bayar)
    if (action === "SUBMIT_PHOTOS") {
      if (booking.photo_selection_locked) {
        return res.status(400).json({ error: "Pilihan foto sudah terkunci" });
      }
      const { data: updated, error } = await supabase
        .from("bookings")
        .update({
          selected_photos: payload.selectedFileNames || [],
          photo_selection_locked: true,
          booking_status: "PHOTO_SELECTED"
        })
        .eq("id", booking.id)
        .select()
        .single();

      if (error) throw error;
      return res.status(200).json({ ok: true, booking: updated });
    }

    // Validasi H-3 untuk Reschedule & Upgrade
    const diffDays = Math.ceil((new Date(booking.tanggal_foto) - new Date()) / 86400000);
    if (diffDays < 3 || ["COMPLETED", "CANCELLED"].includes(booking.booking_status)) {
      return res.status(400).json({ error: "Perubahan hanya dapat dilakukan maksimal H-3 sebelum sesi." });
    }

    // 2. RESCHEDULE -> BUAT QRIS DULU (Rp 150.000 + selisih ongkir/tiket jika naik)
    if (action === "RESCHEDULE") {
      const rescheduleFeeAdd = 150000;
      const newTransport = Number(payload.transportFee ?? booking.transport_fee ?? 0);
      const newTicket = Number(payload.ticketFee ?? booking.ticket_fee ?? 0);
      const extraTransport = Math.max(0, newTransport - Number(booking.transport_fee || 0));
      const extraTicket = Math.max(0, newTicket - Number(booking.ticket_fee || 0));
      const amount = rescheduleFeeAdd + extraTransport + extraTicket;

      const orderId = `${booking.booking_code}-RES-${Date.now().toString().slice(-4)}`;
      const qris = await createMidtransQris(orderId, amount, booking);

      const { error: payErr } = await supabase.from("payments").insert({
        booking_id: booking.id,
        order_id: orderId,
        payment_type: "RESCHEDULE",
        amount,
        status: "PENDING",
        metadata: {
          tanggal_foto: payload.tanggalFoto,
          waktu_foto: payload.waktuFoto,
          nama_lokasi: payload.namaLokasi,
          link_gmaps: payload.linkGmaps,
          transport_fee: newTransport,
          ticket_fee: newTicket,
          reschedule_fee_add: rescheduleFeeAdd
        }
      });
      if (payErr) throw payErr;

      return res.status(200).json({
        ok: true,
        requiresPayment: true,
        paymentType: "RESCHEDULE",
        orderId,
        amount,
        ...qris
      });
    }

    // 3. UPGRADE PAKET -> BUAT QRIS SELISIH HARGA DULU
    if (action === "UPGRADE_PACKAGE") {
      const { data: newPkg, error: pkgErr } = await supabase
        .from("pricing_config")
        .select("*")
        .eq("id", payload.packageId)
        .single();

      if (pkgErr || !newPkg) {
        return res.status(404).json({ error: "Paket tujuan tidak ditemukan" });
      }

      const diffPrice = Number(newPkg.price) - Number(booking.harga_paket || 0);
      if (diffPrice <= 0) {
        return res.status(400).json({ error: "Pilih paket dengan harga yang lebih tinggi." });
      }

      const orderId = `${booking.booking_code}-UPG-${Date.now().toString().slice(-4)}`;
      const qris = await createMidtransQris(orderId, diffPrice, booking);

      const { error: payErr } = await supabase.from("payments").insert({
        booking_id: booking.id,
        order_id: orderId,
        payment_type: "UPGRADE",
        amount: diffPrice,
        status: "PENDING",
        metadata: {
          package_id: newPkg.id,
          package_name: newPkg.name,
          harga_paket: Number(newPkg.price),
          durasi_menit: Number(newPkg.duration_minutes || 60),
          is_by_owner: newPkg.category === "package_owner"
        }
      });
      if (payErr) throw payErr;

      return res.status(200).json({
        ok: true,
        requiresPayment: true,
        paymentType: "UPGRADE",
        orderId,
        amount: diffPrice,
        ...qris
      });
    }

    return res.status(400).json({ error: "Action tidak dikenali" });
  } catch (err) {
    console.error("client-action error:", err);
    return res.status(500).json({ error: err.message });
  }
}