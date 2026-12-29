import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.VITE_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

function getDaysUntilSession(tanggalFoto) {
  const [y, m, d] = String(tanggalFoto).split("-").map(Number);
  const nowWib = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Jakarta" }));
  const todayUtc = Date.UTC(nowWib.getFullYear(), nowWib.getMonth(), nowWib.getDate());
  const sessionUtc = Date.UTC(y, m - 1, d);
  return Math.round((sessionUtc - todayUtc) / 86400000);
}

async function createMidtransQris(orderId, amount, booking) {
  if (process.env.PAYMENT_MODE === "MANUAL") {
    return {
      manualPayment: true,
      bankName: process.env.MANUAL_BANK_NAME || "BCA",
      accountNumber: process.env.MANUAL_BANK_NUMBER || "4621042569",
      accountHolder: process.env.MANUAL_BANK_HOLDER || "CiaoGrads",
      qrisUrl: null,
      qrisString: null
    };
  }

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
    manualPayment: false,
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

    // 1. SUBMIT PILIHAN FOTO + OBJECT REMOVAL + DETAIL RETOUCH + NOTIF EMAIL ADMIN
    if (action === "SUBMIT_PHOTOS") {
      if (booking.photo_selection_locked) {
        return res.status(400).json({ error: "Pilihan foto sudah terkunci." });
      }

      const baseToneQuota = booking.is_by_owner ? 40 : 30;
      const maxTone = baseToneQuota + Number(booking.extra_tone_quota || 0);
      const maxRemoval = 10 + Number(booking.extra_removal_quota || 0);
      const maxRetouch = Number(booking.detail_retouch_quota || 0);

      const allPhotoNames = (booking.photos || []).map((p) => p.name);
      const selectedFileNames = booking.has_all_tone_edit
        ? allPhotoNames
        : Array.from(new Set(payload.selectedFileNames || []));

      const removalPhotos = (payload.removalPhotos || [])
        .filter((r) => r && r.name && selectedFileNames.includes(r.name))
        .map((r) => ({ name: String(r.name), note: String(r.note || "").trim() }));

      const retouchPhotos = (payload.retouchPhotos || [])
        .filter((r) => r && r.name && selectedFileNames.includes(r.name))
        .map((r) => ({ name: String(r.name), note: String(r.note || "").trim() }));

      if (!booking.has_all_tone_edit && selectedFileNames.length === 0) {
        return res.status(400).json({ error: "Pilih minimal 1 foto terlebih dahulu." });
      }
      if (!booking.has_all_tone_edit && selectedFileNames.length > maxTone) {
        return res.status(400).json({
          error: `Pilihan Tone Edit melebihi kuota (${selectedFileNames.length}/${maxTone} foto). Tambah Extra Edit Tone jika ingin lebih.`
        });
      }
      if (removalPhotos.length > maxRemoval) {
        return res.status(400).json({
          error: `Pilihan Object Removal melebihi kuota (${removalPhotos.length}/${maxRemoval} foto).`
        });
      }
      if (retouchPhotos.length > maxRetouch) {
        return res.status(400).json({
          error: `Pilihan Detail Retouch melebihi kuota (${retouchPhotos.length}/${maxRetouch} foto).`
        });
      }

      const { data: updated, error } = await supabase
        .from("bookings")
        .update({
          selected_photos: selectedFileNames,
          removal_photos: removalPhotos,
          retouch_photos: retouchPhotos,
          photo_selection_locked: true,
          booking_status: "PHOTO_SELECTED",
          photo_selected_at: new Date().toISOString()
        })
        .eq("id", booking.id)
        .select()
        .single();

      if (error) throw error;

      // Kirim notifikasi email otomatis ke CiaoGrads & Govin via GAS
      if (process.env.GAS_WEBAPP_URL) {
        try {
          await fetch(process.env.GAS_WEBAPP_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              secret: process.env.GAS_SECRET_KEY,
              action: "ON_PHOTOS_SELECTED",
              booking: updated
            })
          });
        } catch (gasErr) {
          console.error("GAS notify photos selected error:", gasErr.message);
        }
      }

      return res.status(200).json({ ok: true, booking: updated });
    }

    // 2. BELI ADDITIONAL SERVICES DI HALAMAN TRACKER -> QRIS / TRANSFER MANUAL
    if (action === "BUY_ADDONS") {
      if (booking.booking_status === "CANCELLED") {
        return res.status(400).json({ error: "Booking yang dibatalkan tidak dapat menambah layanan." });
      }

      const requestedItems = payload?.items || [];
      if (!Array.isArray(requestedItems) || requestedItems.length === 0) {
        return res.status(400).json({ error: "Pilih minimal 1 layanan tambahan." });
      }

      const { data: configs, error: cfgErr } = await supabase
        .from("pricing_config")
        .select("*")
        .eq("category", "addon_post")
        .eq("is_active", true);

      if (cfgErr || !configs) {
        throw new Error("Gagal memuat daftar Additional Services.");
      }

      const resolvedItems = [];
      let totalAmount = 0;

      for (const reqItem of requestedItems) {
        const cfg = configs.find((c) => c.id === reqItem.id);
        const qty = cfg?.unit === "flat" ? 1 : Math.max(0, Math.floor(Number(reqItem.qty || 0)));
        if (!cfg || qty <= 0) continue;

        if (cfg.id === "ap-gdrive2y" && booking.has_2year_storage) continue;
        if (cfg.id === "ap-carousel" && booking.has_carousel_edit) continue;
        if (cfg.id === "ap-allraw" && booking.has_all_raw_files) continue;
        if (cfg.id === "ap-alltone" && booking.has_all_tone_edit) continue;

        resolvedItems.push({
          id: cfg.id,
          name: cfg.name,
          price: Number(cfg.price),
          qty
        });
        totalAmount += Number(cfg.price) * qty;
      }

      if (resolvedItems.length === 0 || totalAmount <= 0) {
        return res.status(400).json({ error: "Tidak ada layanan tambahan baru yang valid untuk dibayar." });
      }

      const orderId = `${booking.booking_code}-ADD-${Date.now().toString().slice(-4)}`;
      const qris = await createMidtransQris(orderId, totalAmount, booking);

      const { error: payErr } = await supabase.from("payments").insert({
        booking_id: booking.id,
        order_id: orderId,
        payment_type: "ADDON",
        amount: totalAmount,
        status: "PENDING",
        metadata: { items: resolvedItems }
      });
      if (payErr) throw payErr;

      return res.status(200).json({
        ok: true,
        requiresPayment: true,
        paymentType: "ADDON",
        orderId,
        amount: totalAmount,
        items: resolvedItems,
        ...qris
      });
    }

    // Validasi H-3 (WIB) untuk Cancel/Refund, Reschedule & Upgrade Paket
    const diffDays = getDaysUntilSession(booking.tanggal_foto);
    if (diffDays < 3 || ["COMPLETED", "CANCELLED"].includes(booking.booking_status)) {
      return res.status(400).json({
        error:
          action === "CANCEL_REFUND"
            ? "Pengajuan cancel/refund sudah ditutup (non-refundable mulai H-2 sebelum sesi)."
            : "Perubahan hanya dapat dilakukan maksimal H-3 sebelum sesi."
      });
    }

    // 3. CANCEL & PENGAJUAN REFUND MANUAL (50% DARI YANG DIBAYAR, TANPA AUTO-GCAL)
    if (action === "CANCEL_REFUND") {
      const bank = String(payload?.bank || "").trim();
      const accountNumber = String(payload?.accountNumber || "").trim();
      const accountName = String(payload?.accountName || "").trim();

      if (!bank || !accountNumber || !accountName) {
        return res.status(400).json({
          error: "Nama bank, nomor rekening tujuan, dan nama pemilik rekening wajib diisi."
        });
      }

      const paidAmount = Number(booking.paid_amount || 0);
      const refundAmount = Math.floor(paidAmount * 0.5);

      const { data: updated, error } = await supabase
        .from("bookings")
        .update({
          booking_status: "CANCELLED",
          refund_status: paidAmount > 0 ? "REQUESTED" : null,
          refund_bank: bank,
          refund_account_number: accountNumber,
          refund_account_name: accountName,
          refund_amount: refundAmount,
          refund_requested_at: new Date().toISOString()
        })
        .eq("id", booking.id)
        .select()
        .single();

      if (error) throw error;
      return res.status(200).json({ ok: true, booking: updated });
    }

    // 4. RESCHEDULE -> QRIS / TRANSFER MANUAL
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

    // 5. UPGRADE PAKET -> QRIS / TRANSFER MANUAL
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