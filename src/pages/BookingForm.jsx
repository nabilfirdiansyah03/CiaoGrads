import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import {
  Camera, MapPin, Calendar, Clock, CheckCircle2, AlertTriangle,
  Loader2, Plus, Minus, CreditCard, X, Sparkles, ArrowUp, Info, Copy, Check
} from "lucide-react";
import { supabase, formatRupiah } from "../lib/supabase";
import LocationPicker from "../components/LocationPicker";

export default function BookingForm() {
  const navigate = useNavigate();
  const [configs, setConfigs] = useState([]);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [tier, setTier] = useState("package_owner"); // package_owner | package_team

  const [form, setForm] = useState({
    email: "", namaLengkap: "", noTelp: "", instagram: "",
    universitas: "", igMuaKebaya: "", namaLokasi: "", linkGmaps: "",
    lat: null, lng: null, tanggalFoto: "", waktuFoto: "08:00"
  });
  const [selectedPkgId, setSelectedPkgId] = useState("");
  const [addonQty, setAddonQty] = useState({});

  // Kalkulasi Lokasi (Tugu Gading Serpong + TMII)
  const [locCalc, setLocCalc] = useState({
    checked: false, loading: false, error: "",
    lat: null, lng: null, distanceKm: 0, transportFee: 0, isTmii: false, isWeekend: false, ticketFee: 0
  });

  // Modal & Error State
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [qrisModal, setQrisModal] = useState(null);
  const [copiedField, setCopiedField] = useState("");

  const handleCopyValue = async (text, key) => {
    const str = String(text || "");
    if (!str) return;
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(str);
        ok = true;
      }
    } catch {}
    if (!ok) {
      try {
        const ta = document.createElement("textarea");
        ta.value = str;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ok = document.execCommand("copy");
        document.body.removeChild(ta);
      } catch {}
    }
    if (ok) {
      setCopiedField(key);
      setTimeout(() => setCopiedField(""), 2000);
    }
  };

  useEffect(() => {
    supabase.from("pricing_config").select("*").eq("is_active", true).order("sort_order")
      .then(({ data }) => {
        setConfigs(data || []);
        const firstOwn = (data || []).find((c) => c.category === "package_owner");
        if (firstOwn) setSelectedPkgId(firstOwn.id);
        setLoadingConfig(false);
      });
  }, []);

  const packages = configs.filter((c) => c.category === tier);
  const addons = configs.filter((c) =>
    c.category === (tier === "package_owner" ? "addon_owner" : "addon_team") ||
    c.category === "addon_general"
  );
  const selectedPkg = configs.find((c) => c.id === selectedPkgId);

  const handleTierSwitch = (newTier) => {
    setTier(newTier);
    const first = configs.find((c) => c.category === newTier);
    setSelectedPkgId(first?.id || "");
    setAddonQty({});
    setLocCalc((prev) => ({ ...prev, checked: false, transportFee: 0, distanceKm: 0 }));
  };

  const toggleAddon = (cfg, delta = 0) => {
    setAddonQty((prev) => {
      const curr = prev[cfg.id] || 0;
      if (cfg.unit === "flat") {
        const next = { ...prev };
        if (curr > 0) delete next[cfg.id];
        else next[cfg.id] = 1;
        return next;
      }
      const nextVal = Math.max(0, curr + delta);
      const next = { ...prev };
      if (nextVal === 0) delete next[cfg.id];
      else next[cfg.id] = nextVal;
      return next;
    });
  };

  const handleLocationChange = (patch) => {
    setForm((prev) => ({ ...prev, ...patch }));
    setLocCalc((prev) => ({ ...prev, checked: false, error: "" }));
  };

  const handleCalculateLocation = async () => {
    if (!form.tanggalFoto) {
      setErrorMsg("Isi Tanggal Foto terlebih dahulu sebelum menghitung biaya lokasi.");
      return;
    }
    if (!form.lat || !form.lng) {
      setErrorMsg("Cari lokasi atau klik langsung di peta untuk menentukan titik pin lokasi.");
      return;
    }
    setErrorMsg("");
    setLocCalc((p) => ({ ...p, loading: true, error: "" }));
    try {
      const res = await fetch("/api/calculate-location", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lat: form.lat,
          lng: form.lng,
          namaLokasi: form.namaLokasi,
          linkGmaps: form.linkGmaps,
          tanggalFoto: form.tanggalFoto,
          isByOwner: tier === "package_owner"
        })
      }).then((r) => r.json());

      if (res.error) throw new Error(res.error);
      setLocCalc({ checked: true, loading: false, error: "", ...res });
    } catch (err) {
      setLocCalc((p) => ({ ...p, loading: false, checked: false, error: err.message }));
    }
  };

  const scrollToLocationCalc = () => {
    const el = document.getElementById("location-calc-section");
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  // Hitung Total Real-time (Full Payment 100%)
  const hargaPaket = selectedPkg?.price || 0;
  const hargaAddon = Object.entries(addonQty).reduce((sum, [id, qty]) => {
    const cfg = configs.find((c) => c.id === id);
    return sum + (cfg ? cfg.price * qty : 0);
  }, 0);
  const totalDurasi = (selectedPkg?.duration_minutes || 60) + Object.entries(addonQty).reduce((sum, [id, qty]) => {
    const cfg = configs.find((c) => c.id === id);
    return sum + (cfg ? cfg.duration_minutes * qty : 0);
  }, 0);
  const totalHarga = hargaPaket + hargaAddon + locCalc.transportFee + locCalc.ticketFee;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!locCalc.checked) {
      setErrorMsg("Klik tombol 'Hitung Jarak & Biaya Lokasi' terlebih dahulu sebelum lanjut bayar.");
      scrollToLocationCalc();
      return;
    }
    setSubmitting(true);
    setErrorMsg("");
    try {
      const selectedAddons = Object.entries(addonQty).map(([id, qty]) => ({ id, qty }));
      const res = await fetch("/api/create-booking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          packageId: selectedPkgId,
          selectedAddons,
          lat: locCalc.lat,
          lng: locCalc.lng,
          distanceKm: locCalc.distanceKm,
          transportFee: locCalc.transportFee,
          isTmii: locCalc.isTmii,
          ticketFee: locCalc.ticketFee
        })
      }).then((r) => r.json());

      if (res.error) throw new Error(res.error);
      setQrisModal(res);
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  // Polling status pembayaran QRIS tiap 4 detik (nonaktif saat mode transfer manual)
  useEffect(() => {
    if (!qrisModal?.bookingCode || qrisModal?.manualPayment) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/get-booking?code=${qrisModal.bookingCode}`).then((r) => r.json());
        if (res.booking && res.booking.payment_status !== "UNPAID") {
          clearInterval(timer);
          navigate(`/track/${qrisModal.bookingCode}`);
        }
      } catch {}
    }, 4000);
    return () => clearInterval(timer);
  }, [qrisModal, navigate]);

  if (loadingConfig) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-neutral-950 text-yellow-400">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-neutral-50 pb-40">
      {/* Header */}
      <header className="bg-neutral-950 text-white py-8 px-4 border-b-4 border-yellow-400">
        <div className="max-w-3xl mx-auto flex flex-col items-center text-center">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest bg-yellow-400 text-neutral-950 px-2.5 py-1 rounded">
            <Camera className="w-3.5 h-3.5" /> Booking Form 2027
          </span>
          <img
            src="/logo.webp"
            alt="CiaoGrads"
            className="h-14 sm:h-20 w-auto object-contain mx-auto mt-3"
          />
          <p className="text-neutral-400 text-sm mt-2 max-w-md">
            Booking sesi foto dilakukan dengan pembayaran penuh di awal. Pembatalan maksimal H-3 akan mendapatkan refund sebesar 50% dari total pembayaran.          </p>
        </div>
      </header>

      <form onSubmit={handleSubmit} className="max-w-3xl mx-auto px-4 mt-6 space-y-6">
        {errorMsg && (
          <div className="bg-red-50 border border-red-200 text-red-800 px-4 py-3 rounded-xl flex items-start gap-2.5 text-sm">
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Section 1: Data Klien */}
        <section className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm border border-neutral-200 space-y-4">
          <h2 className="font-bold text-lg flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-neutral-950 text-yellow-400 text-xs flex items-center justify-center font-bold">1</span>
            Data Diri &amp; Wisuda
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <input required type="text" placeholder="Nama Lengkap *" value={form.namaLengkap}
              onChange={(e) => setForm({ ...form, namaLengkap: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 focus:border-neutral-950 focus:outline-none text-sm" />
            <input required type="email" placeholder="Email Aktif (untuk Invoice) *" value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 focus:border-neutral-950 focus:outline-none text-sm" />
            <input required type="tel" placeholder="Nomor WhatsApp (08xxx) *" value={form.noTelp}
              onChange={(e) => setForm({ ...form, noTelp: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 focus:border-neutral-950 focus:outline-none text-sm" />
            <input type="text" placeholder="Username Instagram (@kamu)" value={form.instagram}
              onChange={(e) => setForm({ ...form, instagram: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 focus:border-neutral-950 focus:outline-none text-sm" />
            <input required type="text" placeholder="Universitas *" value={form.universitas}
              onChange={(e) => setForm({ ...form, universitas: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 focus:border-neutral-950 focus:outline-none text-sm" />
            <input type="text" placeholder="IG MUA & Kebaya (opsional)" value={form.igMuaKebaya}
              onChange={(e) => setForm({ ...form, igMuaKebaya: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 focus:border-neutral-950 focus:outline-none text-sm" />
          </div>
        </section>

        {/* Section 2: Pilih Paket */}
        <section className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm border border-neutral-200 space-y-4">
          <h2 className="font-bold text-lg flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-neutral-950 text-yellow-400 text-xs flex items-center justify-center font-bold">2</span>
            Pilih Kategori &amp; Paket
          </h2>

          <div className="grid grid-cols-2 gap-2 p-1 bg-neutral-100 rounded-xl">
            <button type="button" onClick={() => handleTierSwitch("package_owner")}
              className={`py-2.5 rounded-lg text-sm font-bold transition ${tier === "package_owner" ? "bg-neutral-950 text-yellow-400 shadow" : "text-neutral-600"}`}>
              By Owner
            </button>
            <button type="button" onClick={() => handleTierSwitch("package_team")}
              className={`py-2.5 rounded-lg text-sm font-bold transition ${tier === "package_team" ? "bg-neutral-950 text-yellow-400 shadow" : "text-neutral-600"}`}>
              By Team
            </button>
          </div>

          {tier === "package_owner" ? (
            <div className="bg-yellow-50 border border-yellow-300 text-neutral-900 px-3.5 py-2.5 rounded-xl text-xs flex items-start gap-2">
              <Sparkles className="w-4 h-4 text-yellow-600 shrink-0 mt-0.5" />
              <span>
                Paket <b>By Owner</b> sudah termasuk <b>Dreamy Effect &amp; Flash/Strobist</b> serta <b>Free Transport</b> area GS, BSD, Alam Sutera – Senayan (dihitung dari Tugu Gading Serpong). Mohon konfirmasi ketersediaan jadwal owner via WA terlebih dahulu.
              </span>
            </div>
          ) : (
            <div className="bg-neutral-100 border border-neutral-200 text-neutral-800 px-3.5 py-2.5 rounded-xl text-xs flex items-start gap-2">
              <Sparkles className="w-4 h-4 text-neutral-600 shrink-0 mt-0.5" />
              <span>
                Paket <b>By Team</b> sudah termasuk <b>Transport</b>. Efek Flash/Strobist dan Dreamy tersedia pada pilihan Add-on di bawah.
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3">
            {packages.map((pkg) => {
              const active = selectedPkgId === pkg.id;
              return (
                <button key={pkg.id} type="button" onClick={() => setSelectedPkgId(pkg.id)}
                  className={`text-left p-4 rounded-xl border-2 transition ${active ? "border-neutral-950 bg-yellow-50/60" : "border-neutral-200 hover:border-neutral-400"}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-bold text-neutral-950">{pkg.name}</p>
                      <p className="text-xs text-neutral-600 mt-1 leading-relaxed">{pkg.description}</p>
                    </div>
                    <span className="font-extrabold text-neutral-950 whitespace-nowrap">{formatRupiah(pkg.price)}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Add-ons */}
          <div className="pt-2">
            <p className="font-bold text-sm mb-2.5">Tambahan / Add-on (Opsional)</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {addons.map((a) => {
                const qty = addonQty[a.id] || 0;
                return (
                  <div key={a.id} className={`p-3 rounded-xl border flex items-center justify-between gap-2.5 ${qty > 0 ? "border-neutral-950 bg-yellow-50/40" : "border-neutral-200"}`}>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-neutral-900 leading-snug">{a.name}</p>
                      <p className="text-xs text-neutral-500 mt-0.5">
                        {formatRupiah(a.price)}{a.unit !== "flat" ? ` / ${a.unit.replace("per_", "")}` : ""}
                      </p>
                    </div>
                    {a.unit === "flat" ? (
                      <button type="button" onClick={() => toggleAddon(a)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold shrink-0 ${qty > 0 ? "bg-neutral-950 text-yellow-400" : "bg-neutral-100 text-neutral-700"}`}>
                        {qty > 0 ? "Dipilih" : "Tambah"}
                      </button>
                    ) : (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button type="button" onClick={() => toggleAddon(a, -1)} className="w-7 h-7 rounded-lg bg-neutral-100 flex items-center justify-center"><Minus className="w-3.5 h-3.5" /></button>
                        <span className="text-xs font-bold w-5 text-center">{qty}</span>
                        <button type="button" onClick={() => toggleAddon(a, 1)} className="w-7 h-7 rounded-lg bg-neutral-950 text-yellow-400 flex items-center justify-center"><Plus className="w-3.5 h-3.5" /></button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Section 3: Jadwal & Lokasi */}
        <section id="location-calc-section" className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm border border-neutral-200 space-y-4">
          <h2 className="font-bold text-lg flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-neutral-950 text-yellow-400 text-xs flex items-center justify-center font-bold">3</span>
            Jadwal &amp; Lokasi Sesi
          </h2>

          {/* Notes Lokasi & TMII */}
          <div className="bg-neutral-50 border border-neutral-200 rounded-xl p-3.5 text-xs text-neutral-700 space-y-1">
            <p className="font-bold text-neutral-900 flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5 shrink-0" /> Catatan Lokasi:
            </p>
            <ul className="list-disc pl-5 space-y-0.5">
              <li>Contoh lokasi populer: <b>Plataran Senayan / Hotel Mulia / TMII</b>.</li>
              <li>Tiket masuk <b>TMII</b>: Weekdays <b>Rp45.000</b>, Weekend <b>Rp55.000</b> (otomatis ditambahkan saat lokasi TMII dipilih).</li>
            </ul>
          </div>

          <div className="space-y-4">
            <div>
              <label className="text-xs font-semibold text-neutral-600 flex items-center gap-1 mb-1">
                <Calendar className="w-3.5 h-3.5" /> Tanggal Foto *
              </label>
              <input required type="date" value={form.tanggalFoto}
                onChange={(e) => { setForm({ ...form, tanggalFoto: e.target.value }); setLocCalc((p) => ({ ...p, checked: false })); }}
                className="w-1/2 sm:w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 text-sm block" />
            </div>
            <div>
              <label className="text-xs font-semibold text-neutral-600 flex items-center gap-1 mb-1">
                <Clock className="w-3.5 h-3.5" /> Jam Mulai * ({totalDurasi} menit)
              </label>
              <input required type="time" value={form.waktuFoto}
                onChange={(e) => setForm({ ...form, waktuFoto: e.target.value })}
                className="w-1/2 sm:w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 text-sm block" />
            </div>

            {/* Peta Interaktif Cari & Pin Lokasi (Gratis Permanen) */}
            <LocationPicker
              namaLokasi={form.namaLokasi}
              lat={form.lat}
              lng={form.lng}
              linkGmaps={form.linkGmaps}
              onChange={handleLocationChange}
            />
          </div>

          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={handleCalculateLocation}
              disabled={locCalc.loading}
              className="w-full sm:w-auto px-4 py-3 rounded-xl bg-neutral-950 text-yellow-400 font-bold text-sm flex items-center justify-center gap-2 hover:bg-neutral-800"
            >
              {locCalc.loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <MapPin className="w-4 h-4" />}
              Hitung Jarak &amp; Biaya Lokasi
            </button>
            {!locCalc.checked && (
              <div className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                <p className="leading-snug">
                  Wajib klik tombol di atas terlebih dahulu agar tombol <b>Lanjut Pembayaran</b> aktif.
                </p>
              </div>
            )}
          </div>

          {locCalc.error && <p className="text-xs text-red-600">{locCalc.error}</p>}

          {locCalc.checked && (
            <div className="bg-neutral-50 border border-neutral-200 rounded-xl p-3.5 text-xs space-y-1.5">
              <p className="font-bold text-green-700 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" /> Lokasi berhasil diverifikasi — silakan lanjut bayar di bawah
              </p>
              {tier === "package_owner" && (
                <p>Jarak dari Tugu Gading Serpong: <b>{locCalc.distanceKm} km</b> → Transport Fee: <b>{formatRupiah(locCalc.transportFee)}</b></p>
              )}
              {locCalc.isTmii && (
                <p>
                  Area TMII terdeteksi ({locCalc.isWeekend ? "Weekend" : "Weekdays"}) → Tiket Masuk TMII: <b>{formatRupiah(locCalc.ticketFee)}</b>
                </p>
              )}
            </div>
          )}
        </section>

        {/* Sticky Bottom Checkout Bar */}
        <div className="fixed bottom-0 left-0 right-0 bg-neutral-950 text-white border-t-2 border-yellow-400 z-40">
          {!locCalc.checked && (
            <button
              type="button"
              onClick={scrollToLocationCalc}
              className="w-full bg-yellow-400/15 border-b border-yellow-400/30 px-4 py-2 hover:bg-yellow-400/20 transition"
            >
              <div className="max-w-3xl mx-auto flex items-center justify-between sm:justify-center gap-2 text-left sm:text-center">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-yellow-400 shrink-0" />
                  <span className="text-[11px] sm:text-xs font-medium text-yellow-200 leading-snug">
                    Klik <strong className="font-bold text-yellow-400">Hitung Jarak &amp; Biaya Lokasi</strong> di bagian 3 dulu
                  </span>
                </div>
                <ArrowUp className="w-4 h-4 text-yellow-400 shrink-0" />
              </div>
            </button>
          )}
          <div className="max-w-3xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] text-neutral-400 truncate">
                {locCalc.checked ? "Total Pembayaran (Full 100%)" : "Estimasi (Belum cek lokasi)"}
              </p>
              <p className="text-base sm:text-xl font-extrabold text-yellow-400 leading-tight">
                {formatRupiah(totalHarga)}
              </p>
            </div>
            <button
              type="submit"
              disabled={submitting || !locCalc.checked}
              className="px-4 sm:px-5 py-2.5 sm:py-3 rounded-xl bg-yellow-400 text-neutral-950 font-extrabold text-xs sm:text-sm hover:bg-yellow-300 flex items-center gap-1.5 sm:gap-2 shrink-0 whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <CreditCard className="w-4 h-4" />}
              Lanjut Pembayaran
            </button>
          </div>
        </div>
      </form>

      {/* Custom Modal Pembayaran (Transfer Manual BCA / QRIS Midtrans) */}
      {qrisModal && (
        <div className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 text-center space-y-4 relative my-auto">
            <button onClick={() => setQrisModal(null)} className="absolute top-4 right-4 text-neutral-400 hover:text-neutral-900">
              <X className="w-5 h-5" />
            </button>
            <div className="inline-flex items-center gap-1.5 bg-yellow-400 text-neutral-950 text-xs font-extrabold px-3 py-1 rounded-full">
              {qrisModal.manualPayment ? "TRANSFER MANUAL • FULL PAYMENT" : "QRIS OTOMATIS • FULL PAYMENT"}
            </div>
            <h3 className="font-extrabold text-xl">{formatRupiah(qrisModal.amount || qrisModal.dpAmount || totalHarga)}</h3>
            <p className="text-xs text-neutral-500">Kode Booking: <b>{qrisModal.bookingCode}</b></p>

            {qrisModal.manualPayment ? (
              <div className="space-y-3 text-left">
                <div className="bg-amber-50 border border-amber-300 rounded-xl p-3 text-xs text-amber-900 space-y-1">
                  <p className="font-extrabold">Harap Transfer ke Rekening Berikut:</p>
                  <p>Nominal harus sesuai agar cepat diverifikasi oleh admin.</p>
                </div>

                <div className="bg-neutral-50 border border-neutral-200 rounded-xl p-3.5 space-y-2.5 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-neutral-500">Bank</span>
                    <span className="font-extrabold">{qrisModal.bankName || "BCA"}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="text-xs text-neutral-500 block">Nomor Rekening</span>
                      <span className="font-mono font-extrabold text-base">{qrisModal.accountNumber || "4621042569"}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyValue(qrisModal.accountNumber || "4621042569", "rek")}
                      className="px-2.5 py-1.5 rounded-lg bg-neutral-950 text-yellow-400 text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
                    >
                      {copiedField === "rek" ? <><Check className="w-3 h-3" /> Tersalin</> : <><Copy className="w-3 h-3" /> Salin</>}
                    </button>
                  </div>
                  {qrisModal.accountHolder && (
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-neutral-500">Atas Nama</span>
                      <span className="font-bold">{qrisModal.accountHolder}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between pt-2 border-t gap-2">
                    <div>
                      <span className="text-xs text-neutral-500 block">Nominal Transfer</span>
                      <span className="font-extrabold text-base text-neutral-950">
                        {formatRupiah(qrisModal.amount || qrisModal.dpAmount || totalHarga)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyValue(String(Math.round(qrisModal.amount || qrisModal.dpAmount || totalHarga)), "nom")}
                      className="px-2.5 py-1.5 rounded-lg bg-yellow-400 text-neutral-950 text-[11px] font-extrabold inline-flex items-center gap-1 shrink-0"
                    >
                      {copiedField === "nom" ? <><Check className="w-3 h-3" /> Tersalin</> : <><Copy className="w-3 h-3" /> Salin</>}
                    </button>
                  </div>
                </div>

                <p className="text-xs text-neutral-600 leading-relaxed text-center">
                  Status booking kamu saat ini <b>Pending (Menunggu Konfirmasi Admin)</b>. Setelah transfer dicek &amp; di-approve admin, <b>email invoice berisi Link Tracking</b> akan otomatis dikirim ke email kamu.
                </p>

                <button
                  type="button"
                  onClick={() => setQrisModal(null)}
                  className="w-full py-2.5 rounded-xl bg-neutral-950 text-yellow-400 font-extrabold text-xs hover:bg-neutral-800"
                >
                  Saya Mengerti, Tutup
                </button>
              </div>
            ) : (
              <>
                <div className="bg-neutral-50 p-4 rounded-xl border border-neutral-200 flex justify-center">
                  {qrisModal.qrisUrl ? (
                    <img src={qrisModal.qrisUrl} alt="QRIS Payment" className="w-56 h-56 object-contain" />
                  ) : (
                    <QRCodeSVG value={qrisModal.qrisString || ""} size={220} />
                  )}
                </div>

                <div className="flex items-center justify-center gap-2 text-xs text-neutral-600">
                  <Loader2 className="w-4 h-4 animate-spin text-yellow-500" />
                  Menunggu pembayaran... otomatis berpindah setelah lunas.
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}