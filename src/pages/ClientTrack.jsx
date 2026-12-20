import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import {
  CheckCircle2, Check, Clock, Calendar, MapPin, CreditCard, RefreshCw,
  ArrowUpCircle, Image as ImageIcon, Loader2, Lock, X, XCircle, ExternalLink, AlertTriangle
} from "lucide-react";
import { supabase, formatRupiah } from "../lib/supabase";

const STEPS = [
  { key: "PENDING_DP", label: "Menunggu DP" },
  { key: "CONFIRMED", label: "Terkonfirmasi" },
  { key: "SHOT_DONE", label: "Sesi Selesai" },
  { key: "PHOTO_READY", label: "Pilih Foto" },
  { key: "PHOTO_SELECTED", label: "Foto Dipilih" },
  { key: "EDITING", label: "Editing" },
  { key: "COMPLETED", label: "Selesai" }
];

const STATUS_LABELS = {
  PENDING_DP: "Menunggu DP",
  CONFIRMED: "Terkonfirmasi",
  SHOT_DONE: "Sesi Selesai",
  PHOTO_READY: "Foto Siap Dipilih",
  PHOTO_SELECTED: "Foto Dipilih",
  EDITING: "Proses Editing",
  COMPLETED: "Selesai",
  CANCELLED: "Dibatalkan"
};

export default function ClientTrack() {
  const { code } = useParams();
  const [booking, setBooking] = useState(null);
  const [packages, setPackages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState({ type: "", text: "" });

  // Modal States
  const [qrisModal, setQrisModal] = useState(null);
  const [editModal, setEditModal] = useState(null); // 'reschedule' | 'upgrade'
  const [confirmPhotoModal, setConfirmPhotoModal] = useState(false);

  // Form Reschedule & Upgrade
  const [resForm, setResForm] = useState({ tanggalFoto: "", waktuFoto: "", namaLokasi: "", linkGmaps: "" });
  const [upgradePkgId, setUpgradePkgId] = useState("");
  const [actionLoading, setActionLoading] = useState(false);

  // Proofing Photo Selection
  const [selectedFiles, setSelectedFiles] = useState([]);

  const loadData = async () => {
    try {
      const res = await fetch(`/api/get-booking?code=${code}`).then((r) => r.json());
      if (res.booking) {
        setBooking(res.booking);
        setSelectedFiles(res.booking.selected_photos || []);
        setResForm({
          tanggalFoto: res.booking.tanggal_foto,
          waktuFoto: String(res.booking.waktu_foto).slice(0, 5),
          namaLokasi: res.booking.nama_lokasi,
          linkGmaps: res.booking.link_gmaps
        });
      }
      const { data: pkgs } = await supabase
        .from("pricing_config")
        .select("*")
        .in("category", ["package_owner", "package_team"]);
      setPackages(pkgs || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadData(); }, [code]);

  // Polling Pelunasan QRIS
  useEffect(() => {
    if (!qrisModal) return;
    const t = setInterval(async () => {
      const res = await fetch(`/api/get-booking?code=${code}`).then((r) => r.json());
      if (res.booking?.payment_status === "PAID_FULL") {
        clearInterval(t);
        setBooking(res.booking);
        setQrisModal(null);
        setNotice({ type: "success", text: "Pembayaran pelunasan berhasil diterima! Status kamu sekarang LUNAS." });
      }
    }, 4000);
    return () => clearInterval(t);
  }, [qrisModal, code]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-neutral-950 text-yellow-400">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }
  if (!booking) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 text-center">
        <p className="font-bold">Data booking <b>{code}</b> tidak ditemukan.</p>
      </div>
    );
  }

  const isCancelled = booking.booking_status === "CANCELLED";
  const sisaBayar = Math.max(0, booking.total_harga - booking.paid_amount);
  const diffDays = Math.ceil((new Date(booking.tanggal_foto) - new Date()) / 86400000);
  const canEdit = diffDays >= 3 && !["COMPLETED", "CANCELLED"].includes(booking.booking_status);
  const isH2Warning = !isCancelled && sisaBayar > 0 && diffDays <= 2;

  const paymentBadge = isCancelled
    ? { label: "DIBATALKAN", cls: "bg-red-500 text-white" }
    : booking.payment_status === "PAID_FULL"
    ? { label: "LUNAS", cls: "bg-green-500 text-white" }
    : booking.payment_status === "DP_PAID"
    ? { label: "DP TERBAYAR", cls: "bg-yellow-400 text-neutral-950" }
    : { label: "MENUNGGU DP", cls: "bg-neutral-700 text-white" };

  const handlePayPelunasan = async () => {
    setActionLoading(true);
    try {
      const res = await fetch("/api/create-pelunasan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingCode: booking.booking_code })
      }).then((r) => r.json());
      if (res.error) throw new Error(res.error);
      setQrisModal(res);
    } catch (err) {
      setNotice({ type: "error", text: err.message });
    } finally {
      setActionLoading(false);
    }
  };

  const handleReschedule = async (e) => {
    e.preventDefault();
    setActionLoading(true);
    try {
      const locRes = await fetch("/api/calculate-location", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          linkGmaps: resForm.linkGmaps,
          tanggalFoto: resForm.tanggalFoto,
          isByOwner: booking.is_by_owner
        })
      }).then((r) => r.json());
      if (locRes.error) throw new Error(locRes.error);

      const res = await fetch("/api/client-action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookingCode: booking.booking_code,
          action: "RESCHEDULE",
          payload: { ...resForm, transportFee: locRes.transportFee, ticketFee: locRes.ticketFee }
        })
      }).then((r) => r.json());
      if (res.error) throw new Error(res.error);

      setBooking(res.booking);
      setEditModal(null);
      setNotice({ type: "success", text: "Jadwal berhasil diubah. Biaya reschedule Rp150.000 otomatis ditambahkan ke sisa pelunasan." });
    } catch (err) {
      setNotice({ type: "error", text: err.message });
    } finally {
      setActionLoading(false);
    }
  };

  const handleUpgrade = async (e) => {
    e.preventDefault();
    if (!upgradePkgId) return;
    setActionLoading(true);
    try {
      const res = await fetch("/api/client-action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookingCode: booking.booking_code,
          action: "UPGRADE_PACKAGE",
          payload: { packageId: upgradePkgId }
        })
      }).then((r) => r.json());
      if (res.error) throw new Error(res.error);

      setBooking(res.booking);
      setEditModal(null);
      setNotice({ type: "success", text: "Paket berhasil di-upgrade tanpa biaya reschedule! Selisih harga masuk ke sisa pelunasan." });
    } catch (err) {
      setNotice({ type: "error", text: err.message });
    } finally {
      setActionLoading(false);
    }
  };

  const togglePhoto = (fileName) => {
    if (booking.photo_selection_locked) return;
    setSelectedFiles((prev) =>
      prev.includes(fileName) ? prev.filter((f) => f !== fileName) : [...prev, fileName]
    );
  };

  const handleSubmitPhotos = async () => {
    setActionLoading(true);
    try {
      const res = await fetch("/api/client-action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookingCode: booking.booking_code,
          action: "SUBMIT_PHOTOS",
          payload: { selectedFileNames: selectedFiles }
        })
      }).then((r) => r.json());
      if (res.error) throw new Error(res.error);
      setBooking(res.booking);
      setConfirmPhotoModal(false);
      setNotice({ type: "success", text: `${selectedFiles.length} foto pilihan berhasil dikirim ke tim editor CiaoGrads!` });
    } catch (err) {
      setNotice({ type: "error", text: err.message });
    } finally {
      setActionLoading(false);
    }
  };

  const currentStepIdx = STEPS.findIndex((s) => s.key === booking.booking_status);

  return (
    <div className="min-h-screen bg-neutral-50 pb-20">
      <header className="bg-neutral-950 text-white py-6 px-4 border-b-4 border-yellow-400">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold text-yellow-400 tracking-wider">{booking.booking_code}</p>
            <h1 className="text-xl font-extrabold mt-0.5">{booking.nama_lengkap}</h1>
            <p className="text-xs text-neutral-400">{booking.universitas} • {booking.package_name}</p>
          </div>
          <span className={`px-3 py-1 rounded-full text-xs font-extrabold shrink-0 ${paymentBadge.cls}`}>
            {paymentBadge.label}
          </span>
        </div>
      </header>

      <div className="max-w-3xl mx-auto px-4 mt-6 space-y-5">
        {notice.text && (
          <div className={`px-4 py-3 rounded-xl text-sm flex items-center gap-2 ${notice.type === "error" ? "bg-red-50 text-red-800 border border-red-200" : "bg-green-50 text-green-800 border border-green-200"}`}>
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice.text}</span>
          </div>
        )}

        {/* Progress Bar (Sinkron 100% dengan Status Admin) */}
        <div className="bg-white rounded-2xl p-5 border border-neutral-200">
          {isCancelled ? (
            <div className="flex items-center gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-red-700">
              <XCircle className="w-5 h-5 shrink-0" />
              <div>
                <p className="font-extrabold text-sm">Booking Dibatalkan</p>
                <p className="text-xs text-red-600 mt-0.5">
                  Pesanan ini telah dibatalkan. Silakan hubungi admin CiaoGrads jika ada pertanyaan.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-neutral-500">Progres Pesanan</span>
                <span className="text-xs font-extrabold text-neutral-950 bg-yellow-100 px-2.5 py-0.5 rounded-full">
                  {STATUS_LABELS[booking.booking_status] || booking.booking_status}
                </span>
              </div>
              <div className="overflow-x-auto pb-1">
                <div className="grid grid-cols-7 min-w-[540px] gap-1 text-center">
                  {STEPS.map((step, idx) => {
                    const isDone = currentStepIdx > idx || booking.booking_status === "COMPLETED";
                    const isActive = currentStepIdx === idx && booking.booking_status !== "COMPLETED";
                    const reached = isDone || isActive;

                    return (
                      <div key={step.key} className="relative flex flex-col items-center">
                        {idx < STEPS.length - 1 && (
                          <div
                            className={`absolute left-1/2 top-3.5 h-0.5 w-full ${
                              isDone ? "bg-neutral-950" : "bg-neutral-200"
                            }`}
                          />
                        )}
                        <div
                          className={`relative z-10 w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition ${
                            reached
                              ? "bg-neutral-950 text-yellow-400"
                              : "bg-neutral-200 text-neutral-500"
                          } ${isActive ? "ring-4 ring-yellow-300" : ""}`}
                        >
                          {isDone ? <Check className="w-3.5 h-3.5" /> : idx + 1}
                        </div>
                        <span
                          className={`text-[10px] sm:text-xs mt-1.5 leading-tight font-semibold ${
                            reached ? "text-neutral-950" : "text-neutral-400"
                          }`}
                        >
                          {step.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Kartu Pembayaran & Pelunasan */}
        <div className={`rounded-2xl p-5 border-2 ${isH2Warning ? "bg-yellow-50 border-yellow-400" : "bg-white border-neutral-200"}`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              {isH2Warning && (
                <p className="text-xs font-extrabold text-red-600 flex items-center gap-1">
                  <AlertTriangle className="w-4 h-4" /> Waktunya Pelunasan (H-2 Sesi Foto)
                </p>
              )}
              <p className="text-xs text-neutral-500">
                Total Tagihan: <b>{formatRupiah(booking.total_harga)}</b> • Sudah Dibayar: <b>{formatRupiah(booking.paid_amount)}</b>
              </p>
              <p className="text-lg font-extrabold">
                {isCancelled
                  ? "Pesanan Dibatalkan"
                  : sisaBayar > 0
                  ? `Sisa Pelunasan: ${formatRupiah(sisaBayar)}`
                  : "Pembayaran Sudah Lunas"}
              </p>
              {booking.reschedule_fee > 0 && (
                <p className="text-xs text-neutral-600">Termasuk biaya reschedule: {formatRupiah(booking.reschedule_fee)}</p>
              )}
            </div>
            {!isCancelled && sisaBayar > 0 && (
              <button
                onClick={handlePayPelunasan}
                disabled={actionLoading}
                className="px-5 py-3 rounded-xl bg-neutral-950 text-yellow-400 font-extrabold text-sm hover:bg-neutral-800 flex items-center justify-center gap-2"
              >
                {actionLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <CreditCard className="w-4 h-4" />}
                Bayar Pelunasan QRIS
              </button>
            )}
          </div>
        </div>

        {/* Detail Jadwal + Tombol Reschedule & Upgrade */}
        <div className="bg-white rounded-2xl p-5 border border-neutral-200 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <p className="flex items-center gap-2"><Calendar className="w-4 h-4 text-neutral-500" /> <b>{booking.tanggal_foto}</b></p>
            <p className="flex items-center gap-2"><Clock className="w-4 h-4 text-neutral-500" /> <b>{String(booking.waktu_foto).slice(0, 5)}</b> ({booking.durasi_menit} menit)</p>
            <p className="flex items-center gap-2 sm:col-span-2"><MapPin className="w-4 h-4 text-neutral-500" /> <b>{booking.nama_lokasi}</b></p>
          </div>

          <div className="flex flex-wrap gap-2.5 pt-2 border-t border-neutral-100">
            <button
              disabled={!canEdit}
              onClick={() => setEditModal("reschedule")}
              className="px-4 py-2 rounded-xl border border-neutral-950 text-xs font-bold flex items-center gap-1.5 hover:bg-neutral-100 disabled:opacity-40"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Reschedule (+150K)
            </button>
            <button
              disabled={!canEdit}
              onClick={() => setEditModal("upgrade")}
              className="px-4 py-2 rounded-xl bg-yellow-400 text-neutral-950 text-xs font-bold flex items-center gap-1.5 hover:bg-yellow-300 disabled:opacity-40"
            >
              <ArrowUpCircle className="w-3.5 h-3.5" /> Upgrade Paket (Free Reschedule)
            </button>
            {!canEdit && <span className="text-[11px] text-neutral-400 self-center">Perubahan jadwal terkunci (maksimal H-3).</span>}
          </div>

          {booking.gdrive_folder_url && (
            <a
              href={booking.gdrive_folder_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-green-600 text-white text-xs font-bold hover:bg-green-700"
            >
              <ExternalLink className="w-4 h-4" /> Buka Google Drive Hasil Foto Final
            </a>
          )}
        </div>

        {/* Galeri Pilih Foto ala Fastpik */}
        {(booking.photos || []).length > 0 && (
          <div className="bg-white rounded-2xl p-5 border border-neutral-200 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-extrabold text-base flex items-center gap-2">
                  <ImageIcon className="w-5 h-5" /> Pilih Foto untuk Diedit
                </h2>
                <p className="text-xs text-neutral-500">Klik foto untuk memilih. Terpilih: <b>{selectedFiles.length} foto</b>.</p>
              </div>
              {booking.photo_selection_locked ? (
                <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-neutral-100 text-neutral-600 text-xs font-bold">
                  <Lock className="w-3.5 h-3.5" /> Pilihan Terkunci
                </span>
              ) : (
                <button
                  disabled={selectedFiles.length === 0}
                  onClick={() => setConfirmPhotoModal(true)}
                  className="px-4 py-2 rounded-xl bg-neutral-950 text-yellow-400 text-xs font-extrabold disabled:opacity-40"
                >
                  Kirim {selectedFiles.length} Pilihan Foto
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3" onContextMenu={(e) => e.preventDefault()}>
              {booking.photos.map((p) => {
                const picked = selectedFiles.includes(p.name);
                return (
                  <div
                    key={p.id}
                    onClick={() => togglePhoto(p.name)}
                    className={`relative rounded-xl overflow-hidden cursor-pointer border-2 transition select-none ${picked ? "border-yellow-400 ring-2 ring-yellow-400" : "border-neutral-200"}`}
                  >
                    <img
                      src={`https://drive.google.com/thumbnail?id=${p.id}&sz=w1000`}
                      alt={p.name}
                      loading="lazy"
                      draggable={false}
                      className="w-full aspect-[4/5] object-cover pointer-events-none"
                    />
                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                      <span className="text-white/25 font-extrabold text-sm -rotate-12 tracking-widest">CIAOGRADS</span>
                    </div>
                    <div className="absolute bottom-0 inset-x-0 bg-black/70 text-white px-2.5 py-1.5 flex items-center justify-between text-[11px]">
                      <span className="truncate">{p.name}</span>
                      {picked && <CheckCircle2 className="w-4 h-4 text-yellow-400 shrink-0" />}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Modal Reschedule / Upgrade */}
      {editModal && (
        <div className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 relative">
            <button onClick={() => setEditModal(null)} className="absolute top-4 right-4 text-neutral-400"><X className="w-5 h-5" /></button>
            {editModal === "reschedule" ? (
              <form onSubmit={handleReschedule} className="space-y-3">
                <h3 className="font-extrabold text-lg">Reschedule Jadwal / Lokasi</h3>
                <p className="text-xs text-neutral-500">Dikenakan biaya tambahan <b>Rp150.000</b> yang masuk ke tagihan pelunasan.</p>
                <input required type="date" value={resForm.tanggalFoto} onChange={(e) => setResForm({ ...resForm, tanggalFoto: e.target.value })} className="w-full px-3 py-2 rounded-xl border text-sm" />
                <input required type="time" value={resForm.waktuFoto} onChange={(e) => setResForm({ ...resForm, waktuFoto: e.target.value })} className="w-full px-3 py-2 rounded-xl border text-sm" />
                <input required type="text" placeholder="Nama Lokasi Baru" value={resForm.namaLokasi} onChange={(e) => setResForm({ ...resForm, namaLokasi: e.target.value })} className="w-full px-3 py-2 rounded-xl border text-sm" />
                <input required type="url" placeholder="Link Google Maps Baru" value={resForm.linkGmaps} onChange={(e) => setResForm({ ...resForm, linkGmaps: e.target.value })} className="w-full px-3 py-2 rounded-xl border text-sm" />
                <button type="submit" disabled={actionLoading} className="w-full py-2.5 rounded-xl bg-neutral-950 text-yellow-400 font-bold text-sm">
                  {actionLoading ? "Menyimpan..." : "Konfirmasi Reschedule (+150K)"}
                </button>
              </form>
            ) : (
              <form onSubmit={handleUpgrade} className="space-y-3">
                <h3 className="font-extrabold text-lg">Upgrade Paket</h3>
                <p className="text-xs text-neutral-500">Bebas biaya reschedule. Hanya membayar selisih harga paket.</p>
                <select required value={upgradePkgId} onChange={(e) => setUpgradePkgId(e.target.value)} className="w-full px-3 py-2.5 rounded-xl border text-sm">
                  <option value="">-- Pilih Paket Lebih Tinggi --</option>
                  {packages.filter((p) => p.price > booking.harga_paket).map((p) => (
                    <option key={p.id} value={p.id}>{p.name} — {formatRupiah(p.price)}</option>
                  ))}
                </select>
                <button type="submit" disabled={actionLoading} className="w-full py-2.5 rounded-xl bg-yellow-400 text-neutral-950 font-extrabold text-sm">
                  {actionLoading ? "Memproses..." : "Konfirmasi Upgrade Paket"}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Pilihan Foto */}
      {confirmPhotoModal && (
        <div className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 space-y-4">
            <h3 className="font-extrabold text-lg">Kirim Pilihan Foto?</h3>
            <p className="text-xs text-neutral-600">Kamu memilih <b>{selectedFiles.length} foto</b>. Setelah dikirim, pilihan akan dikunci agar tim editor langsung memproses.</p>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setConfirmPhotoModal(false)} className="px-4 py-2 rounded-xl border text-xs font-bold">Batal</button>
              <button onClick={handleSubmitPhotos} disabled={actionLoading} className="px-4 py-2 rounded-xl bg-neutral-950 text-yellow-400 text-xs font-extrabold">
                {actionLoading ? "Mengirim..." : "Ya, Kirim Sekarang"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal QRIS Pelunasan */}
      {qrisModal && (
        <div className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 text-center space-y-4 relative">
            <button onClick={() => setQrisModal(null)} className="absolute top-4 right-4 text-neutral-400"><X className="w-5 h-5" /></button>
            <span className="inline-block bg-yellow-400 text-neutral-950 text-xs font-extrabold px-3 py-1 rounded-full">PELUNASAN QRIS</span>
            <h3 className="font-extrabold text-xl">{formatRupiah(qrisModal.amount)}</h3>
            <div className="bg-neutral-50 p-4 rounded-xl border flex justify-center">
              {qrisModal.qrisUrl ? <img src={qrisModal.qrisUrl} alt="QRIS" className="w-56 h-56 object-contain" /> : <QRCodeSVG value={qrisModal.qrisString || ""} size={220} />}
            </div>
            <p className="text-xs text-neutral-500 flex items-center justify-center gap-2"><Loader2 className="w-4 h-4 animate-spin text-yellow-500" /> Menunggu pembayaran...</p>
          </div>
        </div>
      )}
    </div>
  );
}