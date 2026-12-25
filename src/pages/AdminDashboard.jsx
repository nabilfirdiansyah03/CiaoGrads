import { useEffect, useState } from "react";
import {
  LogOut, Search, RefreshCw, Copy, MessageCircle, Wallet,
  Settings, ClipboardList, ExternalLink, Loader2, X, Plus, Check,
  AlertTriangle, CheckCircle2
} from "lucide-react";
import { supabase, formatRupiah, buildWaLink } from "../lib/supabase";

const STATUS_LIST = ["PENDING_DP", "CONFIRMED", "SHOT_DONE", "PHOTO_READY", "PHOTO_SELECTED", "EDITING", "COMPLETED", "CANCELLED"];

function formatDateID(dateStr) {
  if (!dateStr) return "-";
  return new Date(dateStr).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric"
  });
}

export default function AdminDashboard() {
  const [session, setSession] = useState(null);
  const [loginForm, setLoginForm] = useState({ email: "", password: "" });
  const [tab, setTab] = useState("bookings"); // bookings | finance | pricelist

  const [bookings, setBookings] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [pricelist, setPricelist] = useState([]);
  const [waTemplates, setWaTemplates] = useState([]);

  const [search, setSearch] = useState("");
  const [selectedBooking, setSelectedBooking] = useState(null);
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [selectedMonth, setSelectedMonth] = useState("ALL"); // ALL | 1..12
  const [newExpense, setNewExpense] = useState({ tanggal: new Date().toISOString().slice(0, 10), kategori: "Operasional", keterangan: "", nominal: "" });

  const [toast, setToast] = useState("");
  const [copiedKey, setCopiedKey] = useState("");
  const [syncingId, setSyncingId] = useState(null);
  const [refundLoading, setRefundLoading] = useState(false);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 3000);
  };

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const fetchAll = async () => {
    const [{ data: b }, { data: ex }, { data: pr }, { data: st }] = await Promise.all([
      supabase.from("bookings").select("*").order("created_at", { ascending: false }),
      supabase.from("expenses").select("*").order("tanggal", { ascending: false }),
      supabase.from("pricing_config").select("*").order("sort_order"),
      supabase.from("app_settings").select("*").eq("key", "wa_templates").single()
    ]);
    setBookings(b || []);
    setExpenses(ex || []);
    setPricelist(pr || []);
    setWaTemplates(st?.value || []);
    if (selectedBooking) {
      const updated = (b || []).find((x) => x.id === selectedBooking.id);
      if (updated) setSelectedBooking(updated);
    }
  };

  useEffect(() => { if (session) fetchAll(); }, [session]);

  const handleLogin = async (e) => {
    e.preventDefault();
    const { error } = await supabase.auth.signInWithPassword(loginForm);
    if (error) showToast("Login gagal: " + error.message);
  };

  const handleUpdateStatus = async (id, booking_status) => {
    const patch = { booking_status };
    if (booking_status === "COMPLETED") {
      patch.completed_at = new Date().toISOString();
    }
    await supabase.from("bookings").update(patch).eq("id", id);
    setBookings((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));
    if (selectedBooking?.id === id) setSelectedBooking((p) => ({ ...p, ...patch }));
    showToast("Status booking diperbarui.");
  };

  const handleMarkRefunded = async (booking) => {
    setRefundLoading(true);
    try {
      const patch = {
        refund_status: "REFUNDED",
        refunded_at: new Date().toISOString()
      };
      const { error } = await supabase.from("bookings").update(patch).eq("id", booking.id);
      if (error) throw error;

      setBookings((prev) => prev.map((b) => (b.id === booking.id ? { ...b, ...patch } : b)));
      if (selectedBooking?.id === booking.id) setSelectedBooking((p) => ({ ...p, ...patch }));
      showToast("Status refund diubah menjadi SUDAH DI-REFUND.");
    } catch (err) {
      showToast("Gagal update refund: " + err.message);
    } finally {
      setRefundLoading(false);
    }
  };

  const handleSyncPhotos = async (bookingId) => {
    setSyncingId(bookingId);
    try {
      const res = await fetch("/api/admin-sync-photos", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ bookingId })
      }).then((r) => r.json());
      if (res.error) throw new Error(res.error);
      showToast(`Berhasil sync ${res.count} foto dari Google Drive.`);
      fetchAll();
    } catch (err) {
      showToast("Gagal sync: " + err.message);
    } finally {
      setSyncingId(null);
    }
  };

  const copyToClipboard = async (text) => {
    const str = String(text || "");
    if (!str) return false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(str);
        return true;
      }
    } catch {}

    // Fallback jika Clipboard API diblokir browser
    try {
      const textarea = document.createElement("textarea");
      textarea.value = str;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  };

  const handleCopyLightroom = async (files, label = "Tone Edit") => {
    const names = (files || []).map((f) => (typeof f === "string" ? f : f.name));
    const text = names.map((f) => f.replace(/\.[^/.]+$/, "")).join(", ");
    const ok = await copyToClipboard(text);
    showToast(ok ? `Daftar ${label} disalin untuk filter Lightroom!` : "Gagal menyalin otomatis.");
  };

  const handleCopyText = async (text, label, key = "rek") => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(""), 2000);
      showToast(`${label} disalin!`);
    } else {
      showToast("Gagal menyalin otomatis. Silakan salin manual.");
    }
  };

  const handleAddExpense = async (e) => {
    e.preventDefault();
    await supabase.from("expenses").insert({ ...newExpense, nominal: Number(newExpense.nominal) });
    setNewExpense({ tanggal: new Date().toISOString().slice(0, 10), kategori: "Operasional", keterangan: "", nominal: "" });
    showToast("Pengeluaran dicatat.");
    fetchAll();
  };

  const handleUpdatePrice = async (item) => {
    await supabase.from("pricing_config").update({ name: item.name, price: Number(item.price), is_active: item.is_active }).eq("id", item.id);
    showToast(`Harga "${item.name}" disimpan.`);
  };

  if (!session) {
    return (
      <div className="min-h-screen bg-neutral-950 flex items-center justify-center p-4">
        <form onSubmit={handleLogin} className="bg-white rounded-2xl max-w-sm w-full p-6 space-y-4">
          <h1 className="text-xl font-extrabold">Admin CiaoGrads</h1>
          {toast && <p className="text-xs text-red-600">{toast}</p>}
          <input required type="email" placeholder="Email Admin" value={loginForm.email}
            onChange={(e) => setLoginForm({ ...loginForm, email: e.target.value })}
            className="w-full px-3.5 py-2.5 rounded-xl border text-sm" />
          <input required type="password" placeholder="Password" value={loginForm.password}
            onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
            className="w-full px-3.5 py-2.5 rounded-xl border text-sm" />
          <button type="submit" className="w-full py-2.5 rounded-xl bg-yellow-400 text-neutral-950 font-extrabold text-sm">Masuk Dashboard</button>
        </form>
      </div>
    );
  }

  // Filter Keuangan Bulanan / Tahunan (potong refund yang sudah ditransfer)
  const matchPeriod = (dateStr) => {
    const d = new Date(dateStr);
    if (d.getFullYear() !== Number(selectedYear)) return false;
    if (selectedMonth !== "ALL" && d.getMonth() + 1 !== Number(selectedMonth)) return false;
    return true;
  };
  const finBookings = bookings.filter((b) => b.payment_status !== "UNPAID" && matchPeriod(b.tanggal_foto));
  const finExpenses = expenses.filter((e) => matchPeriod(e.tanggal));
  const totalRefunded = finBookings.reduce((s, b) => s + (b.refund_status === "REFUNDED" ? Number(b.refund_amount || 0) : 0), 0);
  const totalOmzet = finBookings.reduce((s, b) => s + (b.booking_status === "CANCELLED" ? Number(b.paid_amount || 0) : Number(b.total_harga || 0)), 0) - totalRefunded;
  const totalMasuk = finBookings.reduce((s, b) => s + Number(b.paid_amount || 0), 0) - totalRefunded;
  const totalPiutang = Math.max(0, totalOmzet - totalMasuk);
  const totalKeluar = finExpenses.reduce((s, e) => s + Number(e.nominal || 0), 0);

  const pendingRefundCount = bookings.filter((b) => b.refund_status === "REQUESTED").length;

  const filteredBookings = bookings.filter((b) =>
    `${b.nama_lengkap} ${b.booking_code} ${b.universitas}`.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="min-h-screen bg-neutral-50 pb-16">
      {toast && (
        <div className="fixed top-4 right-4 z-[100] bg-neutral-950 text-yellow-400 px-4 py-2.5 rounded-xl text-xs font-bold shadow-lg flex items-center gap-2">
          <Check className="w-4 h-4" /> {toast}
        </div>
      )}

      {/* Navbar */}
      <nav className="bg-neutral-950 text-white px-4 py-4 border-b-4 border-yellow-400">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <span className="font-extrabold text-lg tracking-tight">CIAOGRADS <span className="text-yellow-400">ADMIN</span></span>
          <div className="flex items-center gap-2">
            {[
              { id: "bookings", label: "Booking", icon: ClipboardList },
              { id: "finance", label: "Keuangan", icon: Wallet },
              { id: "pricelist", label: "Pricelist", icon: Settings }
            ].map((t) => (
              <button key={t.id} onClick={() => setTab(t.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 ${tab === t.id ? "bg-yellow-400 text-neutral-950" : "bg-neutral-800 text-neutral-300"}`}>
                <t.icon className="w-3.5 h-3.5" /> {t.label}
                {t.id === "bookings" && pendingRefundCount > 0 && (
                  <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-red-600 text-white text-[10px] font-extrabold">
                    {pendingRefundCount}
                  </span>
                )}
              </button>
            ))}
            <button onClick={() => supabase.auth.signOut()} className="p-2 rounded-lg bg-neutral-800 text-neutral-400 hover:text-white"><LogOut className="w-4 h-4" /></button>
          </div>
        </div>
      </nav>

      <main className="max-w-6xl mx-auto px-4 mt-6">
        {/* TAB 1: BOOKINGS */}
        {tab === "bookings" && (
          <div className="space-y-4">
            {pendingRefundCount > 0 && (
              <div className="bg-red-50 border border-red-200 text-red-800 px-4 py-3 rounded-xl text-xs font-bold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
                <span>Ada {pendingRefundCount} pengajuan refund yang menunggu transfer manual admin (maksimal H+7).</span>
              </div>
            )}

            <div className="relative">
              <Search className="w-4 h-4 absolute left-3.5 top-3 text-neutral-400" />
              <input type="text" placeholder="Cari nama klien, kode booking, atau universitas..." value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white border border-neutral-200 text-sm" />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredBookings.map((b) => (
                <div key={b.id} onClick={() => setSelectedBooking(b)}
                  className={`bg-white p-4 rounded-2xl border hover:border-neutral-950 cursor-pointer space-y-2 transition ${
                    b.refund_status === "REQUESTED" ? "border-red-400 ring-1 ring-red-200" : "border-neutral-200"
                  }`}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[11px] font-bold text-neutral-500">{b.booking_code} • {b.tanggal_foto} {String(b.waktu_foto).slice(0, 5)}</span>
                      <h3 className="font-extrabold text-neutral-950">{b.nama_lengkap} ({b.universitas})</h3>
                      <p className="text-xs text-neutral-600">{b.package_name}</p>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold ${
                        b.booking_status === "CANCELLED"
                          ? "bg-red-100 text-red-800"
                          : b.payment_status === "PAID_FULL"
                          ? "bg-green-100 text-green-800"
                          : "bg-yellow-100 text-yellow-800"
                      }`}>
                        {b.booking_status === "CANCELLED" ? "CANCELLED" : b.payment_status}
                      </span>
                      {b.refund_status === "REQUESTED" && (
                        <span className="px-2 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-extrabold">
                          PERLU REFUND
                        </span>
                      )}
                      {b.refund_status === "REFUNDED" && (
                        <span className="px-2 py-0.5 rounded-full bg-green-600 text-white text-[10px] font-extrabold">
                          SUDAH REFUND
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-neutral-100 text-xs">
                    <span className="font-bold">{b.booking_status}</span>
                    <span className="font-extrabold">{formatRupiah(b.paid_amount)} / {formatRupiah(b.total_harga)}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 2: KEUANGAN */}
        {tab === "finance" && (
          <div className="space-y-6">
            <div className="flex flex-wrap gap-2">
              <select value={selectedYear} onChange={(e) => setSelectedYear(e.target.value)} className="px-3 py-2 rounded-xl bg-white border text-sm font-bold">
                {[2026, 2027, 2028].map((y) => <option key={y} value={y}>Tahun {y}</option>)}
              </select>
              <select value={selectedMonth} onChange={(e) => setSelectedMonth(e.target.value)} className="px-3 py-2 rounded-xl bg-white border text-sm font-bold">
                <option value="ALL">Ringkasan Tahunan (Semua Bulan)</option>
                {Array.from({ length: 12 }, (_, i) => <option key={i + 1} value={i + 1}>Bulan {i + 1}</option>)}
              </select>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-neutral-950 text-white p-4 rounded-2xl"><p className="text-xs text-neutral-400">Total Omzet Bersih</p><p className="text-lg font-extrabold text-yellow-400 mt-1">{formatRupiah(totalOmzet)}</p></div>
              <div className="bg-white p-4 rounded-2xl border"><p className="text-xs text-neutral-500">Uang Masuk (Nett)</p><p className="text-lg font-extrabold text-green-700 mt-1">{formatRupiah(totalMasuk)}</p></div>
              <div className="bg-white p-4 rounded-2xl border"><p className="text-xs text-neutral-500">Sisa Piutang</p><p className="text-lg font-extrabold text-amber-600 mt-1">{formatRupiah(totalPiutang)}</p></div>
              <div className="bg-white p-4 rounded-2xl border"><p className="text-xs text-neutral-500">Laba Bersih (Masuk - Keluar)</p><p className="text-lg font-extrabold mt-1">{formatRupiah(totalMasuk - totalKeluar)}</p></div>
            </div>

            {totalRefunded > 0 && (
              <p className="text-xs text-neutral-500">
                * Sudah memperhitungkan total refund yang ditransfer sebesar <b>{formatRupiah(totalRefunded)}</b> pada periode ini.
              </p>
            )}

            {/* Tambah Pengeluaran */}
            <form onSubmit={handleAddExpense} className="bg-white p-5 rounded-2xl border space-y-3">
              <h3 className="font-bold text-sm">Catat Pengeluaran</h3>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                <input required type="date" value={newExpense.tanggal} onChange={(e) => setNewExpense({ ...newExpense, tanggal: e.target.value })} className="px-3 py-2 rounded-xl border text-sm" />
                <input required type="text" placeholder="Kategori (Fee FG, Bensin)" value={newExpense.kategori} onChange={(e) => setNewExpense({ ...newExpense, kategori: e.target.value })} className="px-3 py-2 rounded-xl border text-sm" />
                <input required type="text" placeholder="Keterangan" value={newExpense.keterangan} onChange={(e) => setNewExpense({ ...newExpense, keterangan: e.target.value })} className="px-3 py-2 rounded-xl border text-sm" />
                <input required type="number" placeholder="Nominal (Rp)" value={newExpense.nominal} onChange={(e) => setNewExpense({ ...newExpense, nominal: e.target.value })} className="px-3 py-2 rounded-xl border text-sm" />
              </div>
              <button type="submit" className="px-4 py-2 rounded-xl bg-neutral-950 text-yellow-400 text-xs font-bold inline-flex items-center gap-1.5"><Plus className="w-3.5 h-3.5" /> Simpan Pengeluaran</button>
            </form>
          </div>
        )}

        {/* TAB 3: EDIT PRICELIST 2027 */}
        {tab === "pricelist" && (
          <div className="bg-white rounded-2xl border divide-y">
            {pricelist.map((item, idx) => (
              <div key={item.id} className="p-4 flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
                <div className="flex-1 space-y-1">
                  <span className="text-[10px] font-bold uppercase text-neutral-400">{item.category}</span>
                  <input type="text" value={item.name}
                    onChange={(e) => setPricelist((p) => p.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))}
                    className="w-full font-bold text-sm border-b border-transparent focus:border-neutral-950 focus:outline-none" />
                </div>
                <div className="flex items-center gap-2">
                  <input type="number" value={item.price}
                    onChange={(e) => setPricelist((p) => p.map((x, i) => (i === idx ? { ...x, price: e.target.value } : x)))}
                    className="w-32 px-3 py-1.5 rounded-lg border text-sm font-bold" />
                  <button onClick={() => handleUpdatePrice(item)} className="px-3 py-1.5 rounded-lg bg-neutral-950 text-yellow-400 text-xs font-bold">Simpan</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {/* Modal Detail Booking */}
      {selectedBooking && (
        <div className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 relative my-auto max-h-[90vh] overflow-y-auto">
            <button onClick={() => setSelectedBooking(null)} className="absolute top-4 right-4 text-neutral-400"><X className="w-5 h-5" /></button>
            <div>
              <p className="text-xs font-bold text-neutral-400">{selectedBooking.booking_code}</p>
              <h3 className="font-extrabold text-lg">{selectedBooking.nama_lengkap}</h3>
              <p className="text-xs text-neutral-600">{selectedBooking.package_name} • {selectedBooking.tanggal_foto} ({String(selectedBooking.waktu_foto).slice(0, 5)})</p>
            </div>

            {/* Kotak Info Cancel & Refund Manual */}
            {(selectedBooking.booking_status === "CANCELLED" || selectedBooking.refund_status) && (
              <div className={`p-4 rounded-xl border space-y-2.5 text-xs ${
                selectedBooking.refund_status === "REFUNDED"
                  ? "bg-green-50 border-green-200 text-green-900"
                  : "bg-red-50 border-red-200 text-red-900"
              }`}>
                <div className="flex items-center justify-between gap-2">
                  <p className="font-extrabold text-sm flex items-center gap-1.5">
                    {selectedBooking.refund_status === "REFUNDED" ? (
                      <><CheckCircle2 className="w-4 h-4 text-green-600" /> Sudah Di-refund</>
                    ) : (
                      <><AlertTriangle className="w-4 h-4 text-red-600" /> Pengajuan Refund Manual</>
                    )}
                  </p>
                  <span className="font-extrabold text-sm">
                    {formatRupiah(selectedBooking.refund_amount)}
                  </span>
                </div>

                {selectedBooking.refund_account_number && (
                  <div className="bg-white/80 rounded-lg p-2.5 border border-current/15 space-y-1">
                    <p><b>Bank / E-Wallet:</b> {selectedBooking.refund_bank}</p>
                    <div className="flex items-center justify-between gap-2">
                      <p><b>No. Rekening:</b> <span className="font-mono font-bold">{selectedBooking.refund_account_number}</span></p>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCopyText(selectedBooking.refund_account_number, "Nomor rekening", "rek");
                        }}
                        className="px-2.5 py-1 rounded bg-neutral-950 text-yellow-400 text-[10px] font-bold inline-flex items-center gap-1 hover:bg-neutral-800 cursor-pointer shrink-0"
                      >
                        {copiedKey === "rek" ? (
                          <><Check className="w-3 h-3" /> Tersalin</>
                        ) : (
                          <><Copy className="w-3 h-3" /> Copy</>
                        )}
                      </button>
                    </div>
                    <p><b>Atas Nama:</b> {selectedBooking.refund_account_name}</p>
                    {selectedBooking.refund_requested_at && (
                      <p><b>Diajukan:</b> {formatDateID(selectedBooking.refund_requested_at)} (maks. H+7)</p>
                    )}
                    {selectedBooking.refunded_at && (
                      <p><b>Ditransfer pada:</b> {formatDateID(selectedBooking.refunded_at)}</p>
                    )}
                  </div>
                )}

                <p className="text-[11px] opacity-80">
                  * Hapus jadwal di Google Calendar secara manual jika masih ada.
                </p>

                {selectedBooking.refund_status === "REQUESTED" && (
                  <button
                    type="button"
                    disabled={refundLoading}
                    onClick={() => handleMarkRefunded(selectedBooking)}
                    className="w-full py-2.5 rounded-xl bg-green-600 text-white font-extrabold text-xs hover:bg-green-700 flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    {refundLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                    Tandai Sudah Di-refund (Setelah Transfer Manual)
                  </button>
                )}
              </div>
            )}

            {/* Badge Additional Services Aktif */}
            {(selectedBooking.has_all_tone_edit || selectedBooking.has_carousel_edit || selectedBooking.has_all_raw_files || selectedBooking.has_2year_storage || selectedBooking.extra_tone_quota > 0 || selectedBooking.extra_removal_quota > 0 || selectedBooking.detail_retouch_quota > 0) && (
              <div className="flex flex-wrap gap-1.5">
                {selectedBooking.has_all_tone_edit && <span className="px-2 py-0.5 rounded-full bg-neutral-950 text-yellow-400 text-[10px] font-bold">All Tone Edit</span>}
                {selectedBooking.extra_tone_quota > 0 && <span className="px-2 py-0.5 rounded-full bg-yellow-100 text-neutral-900 text-[10px] font-bold">+{selectedBooking.extra_tone_quota} Extra Tone</span>}
                {selectedBooking.extra_removal_quota > 0 && <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-900 text-[10px] font-bold">+{selectedBooking.extra_removal_quota} Extra Removal</span>}
                {selectedBooking.detail_retouch_quota > 0 && <span className="px-2 py-0.5 rounded-full bg-purple-100 text-purple-900 text-[10px] font-bold">{selectedBooking.detail_retouch_quota} Detail Retouch</span>}
                {selectedBooking.has_carousel_edit && <span className="px-2 py-0.5 rounded-full bg-pink-100 text-pink-900 text-[10px] font-bold">Carousel / Feeds</span>}
                {selectedBooking.has_all_raw_files && <span className="px-2 py-0.5 rounded-full bg-neutral-200 text-neutral-900 text-[10px] font-bold">All RAW Files</span>}
                {selectedBooking.has_2year_storage && <span className="px-2 py-0.5 rounded-full bg-green-100 text-green-900 text-[10px] font-bold">2-Year Storage</span>}
              </div>
            )}

            {/* Update Status */}
            <div>
              <label className="text-xs font-bold text-neutral-500">Status Booking</label>
              <select value={selectedBooking.booking_status} onChange={(e) => handleUpdateStatus(selectedBooking.id, e.target.value)}
                className="w-full mt-1 px-3 py-2 rounded-xl border text-sm font-bold">
                {STATUS_LIST.map((st) => <option key={st} value={st}>{st}</option>)}
              </select>
            </div>

            {/* Sync Foto & Daftar Pilihan Lengkap */}
            <div className="bg-neutral-50 p-3.5 rounded-xl border space-y-3">
              <div className="flex flex-wrap gap-2">
                <button onClick={() => handleSyncPhotos(selectedBooking.id)} disabled={syncingId === selectedBooking.id}
                  className="px-3.5 py-2 rounded-xl bg-neutral-950 text-yellow-400 text-xs font-bold flex items-center gap-1.5">
                  {syncingId === selectedBooking.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  Sync Foto GDrive ({(selectedBooking.photos || []).length})
                </button>
                {selectedBooking.gdrive_folder_url && (
                  <a href={selectedBooking.gdrive_folder_url} target="_blank" rel="noreferrer" className="px-3.5 py-2 rounded-xl border text-xs font-bold flex items-center gap-1">
                    <ExternalLink className="w-3.5 h-3.5" /> GDrive
                  </a>
                )}
                <a href={`/track/${selectedBooking.booking_code}`} target="_blank" rel="noreferrer" className="px-3.5 py-2 rounded-xl border text-xs font-bold flex items-center gap-1">
                  <ExternalLink className="w-3.5 h-3.5" /> Link Klien
                </a>
              </div>

              {(selectedBooking.selected_photos || []).length > 0 && (
                <div className="pt-2 border-t space-y-1.5">
                  <p className="text-xs font-bold">Foto Tone Edit ({selectedBooking.selected_photos.length} file):</p>
                  <p className="text-[11px] bg-white p-2 rounded border max-h-20 overflow-y-auto font-mono">
                    {selectedBooking.selected_photos.join(", ")}
                  </p>
                  <button onClick={() => handleCopyLightroom(selectedBooking.selected_photos, "Tone Edit")}
                    className="px-3 py-1.5 rounded-lg bg-yellow-400 text-neutral-950 text-xs font-extrabold inline-flex items-center gap-1.5">
                    <Copy className="w-3.5 h-3.5" /> Copy Filter Lightroom (Tone)
                  </button>
                </div>
              )}

              {(selectedBooking.removal_photos || []).length > 0 && (
                <div className="pt-2 border-t space-y-1.5">
                  <p className="text-xs font-bold text-blue-800">Object Removal ({selectedBooking.removal_photos.length} file):</p>
                  <div className="bg-white p-2 rounded border max-h-28 overflow-y-auto space-y-1 text-[11px]">
                    {selectedBooking.removal_photos.map((r, i) => (
                      <p key={i} className="font-mono">
                        <b>{typeof r === "string" ? r : r.name}</b>
                        {r?.note ? ` — "${r.note}"` : ""}
                      </p>
                    ))}
                  </div>
                  <button onClick={() => handleCopyLightroom(selectedBooking.removal_photos, "Object Removal")}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-extrabold inline-flex items-center gap-1.5">
                    <Copy className="w-3.5 h-3.5" /> Copy Filter Lightroom (Removal)
                  </button>
                </div>
              )}

              {(selectedBooking.retouch_photos || []).length > 0 && (
                <div className="pt-2 border-t space-y-1.5">
                  <p className="text-xs font-bold text-purple-800">Detail Retouch ({selectedBooking.retouch_photos.length} file):</p>
                  <div className="bg-white p-2 rounded border max-h-28 overflow-y-auto space-y-1 text-[11px]">
                    {selectedBooking.retouch_photos.map((r, i) => (
                      <p key={i} className="font-mono">
                        <b>{typeof r === "string" ? r : r.name}</b>
                        {r?.note ? ` — "${r.note}"` : ""}
                      </p>
                    ))}
                  </div>
                  <button onClick={() => handleCopyLightroom(selectedBooking.retouch_photos, "Detail Retouch")}
                    className="px-3 py-1.5 rounded-lg bg-purple-600 text-white text-xs font-extrabold inline-flex items-center gap-1.5">
                    <Copy className="w-3.5 h-3.5" /> Copy Filter Lightroom (Retouch)
                  </button>
                </div>
              )}
            </div>

            {/* Template Chat WhatsApp */}
            <div className="space-y-1.5">
              <p className="text-xs font-bold text-neutral-500">Kirim Pesan WhatsApp Cepat:</p>
              <div className="flex flex-wrap gap-2">
                {waTemplates.map((tpl) => {
                  const text = tpl.text
                    .replace("{nama}", selectedBooking.nama_lengkap)
                    .replace("{tanggal}", selectedBooking.tanggal_foto)
                    .replace("{sisa}", formatRupiah(selectedBooking.total_harga - selectedBooking.paid_amount))
                    .replace("{link}", `${window.location.origin}/track/${selectedBooking.booking_code}`);
                  return (
                    <a key={tpl.id} href={buildWaLink(selectedBooking.no_telp, text)} target="_blank" rel="noreferrer"
                      className="px-3 py-1.5 rounded-lg bg-green-600 text-white text-xs font-bold inline-flex items-center gap-1.5 hover:bg-green-700">
                      <MessageCircle className="w-3.5 h-3.5" /> {tpl.title}
                    </a>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}