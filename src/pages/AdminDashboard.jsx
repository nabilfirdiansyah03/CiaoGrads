import { useEffect, useMemo, useState } from "react";
import {
  LogOut, Search, RefreshCw, Copy, MessageCircle, Wallet,
  Settings, ClipboardList, ExternalLink, Loader2, X, Plus, Check,
  AlertTriangle, CheckCircle2, ArrowRight, Clock, Folder
} from "lucide-react";
import { supabase, formatRupiah, buildWaLink } from "../lib/supabase";

const STATUS_LIST = ["PENDING_DP", "CONFIRMED", "SHOT_DONE", "PHOTO_READY", "PHOTO_SELECTED", "EDITING", "COMPLETED", "CANCELLED"];
const ACTIVE_STATUSES = ["PENDING_DP", "CONFIRMED", "SHOT_DONE", "PHOTO_READY"];

function formatDateID(dateStr) {
  if (!dateStr) return "-";
  return new Date(dateStr).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric"
  });
}

function formatDateTimeID(dateStr) {
  if (!dateStr) return "-";
  return new Date(dateStr).toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit"
  });
}

export default function AdminDashboard() {
  const [session, setSession] = useState(null);
  const [loginForm, setLoginForm] = useState({ email: "", password: "" });
  const [tab, setTab] = useState("bookings"); // bookings | finance | pricelist
  const [queueTab, setQueueTab] = useState("ACTIVE"); // ACTIVE | PHOTO_SELECTED | EDITING | COMPLETED | CANCELLED | ALL

  const [bookings, setBookings] = useState([]);
  const [pendingPayments, setPendingPayments] = useState([]);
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
  const [approvingId, setApprovingId] = useState(null);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 3500);
  };

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const fetchAll = async () => {
    const [{ data: b }, { data: ex }, { data: pr }, { data: st }, { data: pp }] = await Promise.all([
      supabase.from("bookings").select("*").order("created_at", { ascending: false }),
      supabase.from("expenses").select("*").order("tanggal", { ascending: false }),
      supabase.from("pricing_config").select("*").order("sort_order"),
      supabase.from("app_settings").select("*").eq("key", "wa_templates").single(),
      supabase.from("payments").select("*").eq("status", "PENDING").order("created_at", { ascending: true })
    ]);
    setBookings(b || []);
    setExpenses(ex || []);
    setPricelist(pr || []);
    setWaTemplates(st?.value || []);
    setPendingPayments(pp || []);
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

  const handleApprovePayment = async (paymentId, action = "APPROVE") => {
    setApprovingId(paymentId);
    try {
      const res = await fetch("/api/admin-approve-payment", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ paymentId, action })
      }).then((r) => r.json());
      if (res.error) throw new Error(res.error);

      showToast(
        action === "REJECT"
          ? "Pembayaran pending dibatalkan."
          : "Pembayaran di-approve! Invoice & update otomatis terkirim ke email klien."
      );
      await fetchAll();
    } catch (err) {
      showToast("Gagal memproses: " + err.message);
    } finally {
      setApprovingId(null);
    }
  };

  const handleUpdateStatus = async (id, booking_status) => {
    const current = bookings.find((b) => b.id === id);
    const patch = { booking_status };
    const nowIso = new Date().toISOString();

    if (booking_status === "PHOTO_READY") {
      patch.photo_ready_at = nowIso;
    }
    if (booking_status === "PHOTO_SELECTED" && !current?.photo_selected_at) {
      patch.photo_selected_at = nowIso;
    }
    if (booking_status === "EDITING") {
      patch.editing_started_at = nowIso;
    }
    if (booking_status === "COMPLETED") {
      patch.completed_at = nowIso;
    }

    await supabase.from("bookings").update(patch).eq("id", id);
    setBookings((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));
    if (selectedBooking?.id === id) setSelectedBooking((p) => ({ ...p, ...patch }));
    showToast(`Status dipindah ke ${booking_status}.`);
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

  const queueCounts = useMemo(() => {
    return {
      ACTIVE: bookings.filter((b) => ACTIVE_STATUSES.includes(b.booking_status)).length,
      PHOTO_SELECTED: bookings.filter((b) => b.booking_status === "PHOTO_SELECTED").length,
      EDITING: bookings.filter((b) => b.booking_status === "EDITING").length,
      COMPLETED: bookings.filter((b) => b.booking_status === "COMPLETED").length,
      CANCELLED: bookings.filter((b) => b.booking_status === "CANCELLED").length,
      ALL: bookings.length
    };
  }, [bookings]);

  const displayedBookings = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = bookings.filter((b) => {
      if (q && !`${b.nama_lengkap} ${b.booking_code} ${b.universitas}`.toLowerCase().includes(q)) {
        return false;
      }
      if (queueTab === "ACTIVE") return ACTIVE_STATUSES.includes(b.booking_status);
      if (queueTab === "PHOTO_SELECTED") return b.booking_status === "PHOTO_SELECTED";
      if (queueTab === "EDITING") return b.booking_status === "EDITING";
      if (queueTab === "COMPLETED") return b.booking_status === "COMPLETED";
      if (queueTab === "CANCELLED") return b.booking_status === "CANCELLED";
      return true;
    });

    if (queueTab === "PHOTO_SELECTED") {
      list = [...list].sort(
        (a, b) => new Date(a.photo_selected_at || a.created_at) - new Date(b.photo_selected_at || b.created_at)
      );
    } else if (queueTab === "EDITING") {
      list = [...list].sort(
        (a, b) =>
          new Date(a.editing_started_at || a.photo_selected_at || a.created_at) -
          new Date(b.editing_started_at || b.photo_selected_at || b.created_at)
      );
    } else if (queueTab === "COMPLETED") {
      list = [...list].sort(
        (a, b) => new Date(b.completed_at || b.created_at) - new Date(a.completed_at || a.created_at)
      );
    } else if (queueTab === "CANCELLED") {
      list = [...list].sort((a, b) => {
        const aReq = a.refund_status === "REQUESTED" ? 0 : 1;
        const bReq = b.refund_status === "REQUESTED" ? 0 : 1;
        if (aReq !== bReq) return aReq - bReq;
        return new Date(b.refund_requested_at || b.created_at) - new Date(a.refund_requested_at || a.created_at);
      });
    } else if (queueTab === "ACTIVE") {
      list = [...list].sort((a, b) => String(a.tanggal_foto).localeCompare(String(b.tanggal_foto)));
    }

    return list;
  }, [bookings, search, queueTab]);

  // Helper mapping subfolder foto untuk modal detail
  const photoFolderMap = useMemo(() => {
    const map = {};
    (selectedBooking?.photos || []).forEach((p) => {
      if (p?.name) map[p.name] = p.folder || "";
    });
    return map;
  }, [selectedBooking]);

  const syncedFolderSummary = useMemo(() => {
    const counts = new Map();
    (selectedBooking?.photos || []).forEach((p) => {
      const key = p?.folder || "";
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    const entries = Array.from(counts.entries());
    const hasSub = entries.some(([k]) => Boolean(k));
    if (!hasSub) return [];
    return entries.map(([k, count]) => ({ label: k || "Folder Utama", count }));
  }, [selectedBooking]);

  const groupedSelectedTone = useMemo(() => {
    const groups = new Map();
    (selectedBooking?.selected_photos || []).forEach((name) => {
      const fld = photoFolderMap[name] || "Folder Utama";
      if (!groups.has(fld)) groups.set(fld, []);
      groups.get(fld).push(name);
    });
    return Array.from(groups.entries());
  }, [selectedBooking, photoFolderMap]);

  if (!session) {
    return (
      <div className="min-h-screen bg-neutral-950 flex items-center justify-center p-4">
        <form onSubmit={handleLogin} className="bg-white rounded-2xl max-w-sm w-full overflow-hidden shadow-2xl">
          <div className="bg-neutral-950 px-6 py-6 text-center border-b-4 border-yellow-400">
            <img
              src="/logo.webp"
              alt="CiaoGrads"
              className="h-14 sm:h-16 w-auto object-contain mx-auto"
            />
            <p className="text-[11px] font-bold tracking-widest text-yellow-400 uppercase mt-2">
              Admin Dashboard
            </p>
          </div>
          <div className="p-6 space-y-4">
            {toast && <p className="text-xs text-red-600 font-semibold">{toast}</p>}
            <input
              required
              type="email"
              placeholder="Email Admin"
              value={loginForm.email}
              onChange={(e) => setLoginForm({ ...loginForm, email: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border text-sm"
            />
            <input
              required
              type="password"
              placeholder="Password"
              value={loginForm.password}
              onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border text-sm"
            />
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-yellow-400 text-neutral-950 font-extrabold text-sm hover:bg-yellow-300 transition"
            >
              Masuk Dashboard
            </button>
          </div>
        </form>
      </div>
    );
  }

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
  const totalActionBadge = pendingPayments.length + pendingRefundCount + queueCounts.PHOTO_SELECTED;
  const isQueueMode = queueTab === "PHOTO_SELECTED" || queueTab === "EDITING";

  const QUEUE_TABS = [
    { id: "ACTIVE", label: "Aktif", count: queueCounts.ACTIVE },
    { id: "PHOTO_SELECTED", label: "Antrian Foto", count: queueCounts.PHOTO_SELECTED, highlight: queueCounts.PHOTO_SELECTED > 0 },
    { id: "EDITING", label: "Antrian Edit", count: queueCounts.EDITING },
    { id: "COMPLETED", label: "Selesai", count: queueCounts.COMPLETED },
    { id: "CANCELLED", label: "Cancel/Refund", count: queueCounts.CANCELLED, alert: pendingRefundCount > 0 },
    { id: "ALL", label: "Semua", count: queueCounts.ALL }
  ];

  return (
    <div className="min-h-screen bg-neutral-50 pb-16">
      {toast && (
        <div className="fixed top-4 right-4 z-[100] bg-neutral-950 text-yellow-400 px-4 py-2.5 rounded-xl text-xs font-bold shadow-lg flex items-center gap-2">
          <Check className="w-4 h-4" /> {toast}
        </div>
      )}

      {/* Navbar */}
      <nav className="bg-neutral-950 text-white px-4 py-3.5 border-b-4 border-yellow-400">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <img
              src="/logo.webp"
              alt="CiaoGrads"
              className="h-10 sm:h-12 w-auto object-contain"
            />
            <span className="px-2 py-0.5 rounded bg-yellow-400 text-neutral-950 text-[10px] font-extrabold tracking-wider">
              ADMIN
            </span>
          </div>
          <div className="flex items-center gap-2">
            {[
              { id: "bookings", label: "Booking", icon: ClipboardList },
              { id: "finance", label: "Keuangan", icon: Wallet },
              { id: "pricelist", label: "Pricelist", icon: Settings }
            ].map((t) => (
              <button key={t.id} onClick={() => setTab(t.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 ${tab === t.id ? "bg-yellow-400 text-neutral-950" : "bg-neutral-800 text-neutral-300"}`}>
                <t.icon className="w-3.5 h-3.5" /> {t.label}
                {t.id === "bookings" && totalActionBadge > 0 && (
                  <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-red-600 text-white text-[10px] font-extrabold">
                    {totalActionBadge}
                  </span>
                )}
              </button>
            ))}
            <button onClick={() => supabase.auth.signOut()} className="p-2 rounded-lg bg-neutral-800 text-neutral-400 hover:text-white"><LogOut className="w-4 h-4" /></button>
          </div>
        </div>
      </nav>

      <main className="max-w-6xl mx-auto px-4 mt-5">
        {/* TAB 1: BOOKINGS & ANTRIAN */}
        {tab === "bookings" && (
          <div className="space-y-4">
            {/* PANEL PENDING TRANSFER MANUAL (MUNCUL OTOMATIS JIKA ADA PAYMENT PENDING) */}
            {pendingPayments.length > 0 && (
              <div className="bg-amber-50 border-2 border-amber-400 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs sm:text-sm font-extrabold text-amber-950 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    Pending Transfer Manual ({pendingPayments.length}) — Cek Mutasi BCA 4621042569
                  </p>
                </div>
                <div className="space-y-2.5">
                  {pendingPayments.map((p) => {
                    const bk = bookings.find((x) => x.id === p.booking_id);
                    const meta = p.metadata || {};
                    return (
                      <div key={p.id} className="bg-white rounded-xl p-3.5 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1 text-xs min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="px-2 py-0.5 rounded bg-neutral-950 text-yellow-400 text-[10px] font-extrabold">
                              {p.payment_type || "BOOKING BARU"}
                            </span>
                            <span className="font-mono font-bold text-neutral-500">{bk?.booking_code || p.order_id}</span>
                            <span className="text-[11px] text-neutral-400">• {formatDateTimeID(p.created_at)}</span>
                          </div>
                          <p className="font-extrabold text-sm text-neutral-950">
                            {bk?.nama_lengkap || "-"} ({bk?.universitas || "-"})
                          </p>
                          <p className="text-neutral-600">
                            Nominal cek mutasi: <b className="text-green-700 text-sm">{formatRupiah(p.amount)}</b>
                          </p>
                          {p.payment_type === "RESCHEDULE" && (
                            <p className="text-[11px] text-neutral-500">
                              Jadwal baru: {meta.tanggal_foto} {meta.waktu_foto} • {meta.nama_lokasi}
                            </p>
                          )}
                          {p.payment_type === "UPGRADE" && (
                            <p className="text-[11px] text-neutral-500">Upgrade ke: {meta.package_name}</p>
                          )}
                          {p.payment_type === "ADDON" && Array.isArray(meta.items) && (
                            <p className="text-[11px] text-neutral-500">
                              Add-on: {meta.items.map((it) => `${it.name}${it.qty > 1 ? ` x${it.qty}` : ""}`).join(", ")}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={approvingId === p.id}
                            onClick={() => handleApprovePayment(p.id, "REJECT")}
                            className="px-3 py-2 rounded-xl border border-red-300 text-red-600 text-xs font-bold hover:bg-red-50 disabled:opacity-50"
                          >
                            Tolak
                          </button>
                          <button
                            type="button"
                            disabled={approvingId === p.id}
                            onClick={() => handleApprovePayment(p.id, "APPROVE")}
                            className="px-3.5 py-2 rounded-xl bg-green-600 text-white text-xs font-extrabold hover:bg-green-700 inline-flex items-center gap-1.5 disabled:opacity-50"
                          >
                            {approvingId === p.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                            Approve &amp; Kirim Email
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Banner Pengingat Refund */}
            {pendingRefundCount > 0 && queueTab !== "CANCELLED" && (
              <button
                type="button"
                onClick={() => setQueueTab("CANCELLED")}
                className="w-full text-left bg-red-50 border border-red-200 text-red-800 px-4 py-3 rounded-xl text-xs font-bold flex items-center justify-between gap-2 hover:bg-red-100 transition"
              >
                <span className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
                  Ada {pendingRefundCount} pengajuan refund menunggu transfer manual admin (maks. H+7).
                </span>
                <span className="underline shrink-0">Lihat →</span>
              </button>
            )}

            {/* Sub-tab Antrian (Responsif Mobile: Scroll Horizontal) */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
              {QUEUE_TABS.map((qt) => {
                const active = queueTab === qt.id;
                return (
                  <button
                    key={qt.id}
                    type="button"
                    onClick={() => setQueueTab(qt.id)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-extrabold whitespace-nowrap flex items-center gap-1.5 border transition shrink-0 ${
                      active
                        ? "bg-neutral-950 text-yellow-400 border-neutral-950 shadow-sm"
                        : "bg-white text-neutral-700 border-neutral-200 hover:border-neutral-400"
                    }`}
                  >
                    <span>{qt.label}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                        qt.alert
                          ? "bg-red-600 text-white"
                          : qt.highlight && !active
                          ? "bg-yellow-400 text-neutral-950"
                          : active
                          ? "bg-yellow-400 text-neutral-950"
                          : "bg-neutral-100 text-neutral-600"
                      }`}
                    >
                      {qt.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Keterangan Urutan Antrian + Search */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute left-3.5 top-3 text-neutral-400" />
                <input
                  type="text"
                  placeholder="Cari nama klien, kode booking, atau universitas..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white border border-neutral-200 text-sm"
                />
              </div>
              {isQueueMode && (
                <div className="px-3 py-2 rounded-xl bg-yellow-50 border border-yellow-200 text-[11px] font-semibold text-neutral-800 flex items-center gap-1.5 shrink-0">
                  <Clock className="w-3.5 h-3.5 text-yellow-700 shrink-0" />
                  <span>Urutan antrian: <b>masuk duluan paling atas</b></span>
                </div>
              )}
            </div>

            {/* List Kartu Booking */}
            {displayedBookings.length === 0 ? (
              <div className="bg-white rounded-2xl border border-dashed border-neutral-300 py-12 px-4 text-center text-xs text-neutral-500">
                Belum ada booking di kategori <b>{QUEUE_TABS.find((t) => t.id === queueTab)?.label}</b>.
              </div>
            ) : (
              <div className={isQueueMode ? "space-y-2.5" : "grid grid-cols-1 md:grid-cols-2 gap-3"}>
                {displayedBookings.map((b, idx) => (
                  <div
                    key={b.id}
                    onClick={() => setSelectedBooking(b)}
                    className={`bg-white p-4 rounded-2xl border hover:border-neutral-950 cursor-pointer space-y-2.5 transition ${
                      b.refund_status === "REQUESTED"
                        ? "border-red-400 ring-1 ring-red-200"
                        : queueTab === "PHOTO_SELECTED"
                        ? "border-yellow-400/80"
                        : "border-neutral-200"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-start gap-2.5 min-w-0">
                        {isQueueMode && (
                          <div className="w-8 h-8 rounded-xl bg-neutral-950 text-yellow-400 font-extrabold text-xs flex items-center justify-center shrink-0 mt-0.5">
                            #{idx + 1}
                          </div>
                        )}
                        <div className="min-w-0">
                          <span className="text-[11px] font-bold text-neutral-500 block truncate">
                            {b.booking_code} • {b.tanggal_foto} {String(b.waktu_foto).slice(0, 5)}
                          </span>
                          <h3 className="font-extrabold text-neutral-950 text-sm sm:text-base truncate">
                            {b.nama_lengkap} ({b.universitas})
                          </h3>
                          <p className="text-xs text-neutral-600 truncate">{b.package_name}</p>
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold ${
                          b.booking_status === "CANCELLED"
                            ? "bg-red-100 text-red-800"
                            : b.booking_status === "COMPLETED"
                            ? "bg-green-100 text-green-800"
                            : b.payment_status === "PAID_FULL"
                            ? "bg-green-100 text-green-800"
                            : "bg-yellow-100 text-yellow-800"
                        }`}>
                          {b.booking_status === "CANCELLED"
                            ? "CANCELLED"
                            : b.booking_status === "COMPLETED"
                            ? "SELESAI"
                            : b.payment_status}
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

                    {queueTab === "PHOTO_SELECTED" && (
                      <div className="flex flex-wrap items-center justify-between gap-2 bg-yellow-50 border border-yellow-200 rounded-xl px-3 py-2 text-[11px]">
                        <span className="text-neutral-700">
                          Dipilih: <b>{(b.selected_photos || []).length} Tone</b> • <b>{(b.removal_photos || []).length} Removal</b>
                          {(b.retouch_photos || []).length > 0 ? ` • ${b.retouch_photos.length} Retouch` : ""}
                          <span className="text-neutral-500"> • Masuk {formatDateTimeID(b.photo_selected_at || b.created_at)}</span>
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleUpdateStatus(b.id, "EDITING");
                          }}
                          className="px-3 py-1.5 rounded-lg bg-neutral-950 text-yellow-400 font-extrabold text-[11px] inline-flex items-center gap-1 hover:bg-neutral-800 shrink-0"
                        >
                          Mulai Edit <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>
                    )}

                    {queueTab === "EDITING" && (
                      <div className="flex flex-wrap items-center justify-between gap-2 bg-blue-50 border border-blue-200 rounded-xl px-3 py-2 text-[11px]">
                        <span className="text-blue-900">
                          Mulai edit: <b>{formatDateTimeID(b.editing_started_at || b.photo_selected_at || b.created_at)}</b> • {(b.selected_photos || []).length} foto
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleUpdateStatus(b.id, "COMPLETED");
                          }}
                          className="px-3 py-1.5 rounded-lg bg-green-600 text-white font-extrabold text-[11px] inline-flex items-center gap-1 hover:bg-green-700 shrink-0"
                        >
                          <Check className="w-3 h-3" /> Tandai Selesai
                        </button>
                      </div>
                    )}

                    {queueTab === "COMPLETED" && b.completed_at && (
                      <p className="text-[11px] text-green-700 font-semibold">
                        Selesai pada: {formatDateID(b.completed_at)} {b.has_2year_storage ? "• Storage 2 Tahun" : "• Storage 1 Bulan"}
                      </p>
                    )}

                    <div className="flex items-center justify-between pt-2 border-t border-neutral-100 text-xs">
                      <span className="font-bold text-neutral-700">{b.booking_status}</span>
                      <span className="font-extrabold">{formatRupiah(b.paid_amount)} / {formatRupiah(b.total_harga)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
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
              {selectedBooking.booking_status === "PHOTO_READY" && selectedBooking.photo_ready_at && (
                <p className="text-[11px] text-amber-700 mt-1">
                  Foto siap dipilih sejak: <b>{formatDateTimeID(selectedBooking.photo_ready_at)}</b> (otomatis selesai setelah H+7 jika belum dipilih).
                </p>
              )}
            </div>

            {/* Sync Foto & Daftar Pilihan Lengkap (Support Subfolder Original/JPG/JPEG) */}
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

              {/* Ringkasan Subfolder yang Tersync */}
              {syncedFolderSummary.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="text-neutral-500 font-semibold">Folder tersync:</span>
                  {syncedFolderSummary.map((f) => (
                    <span key={f.label} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-neutral-200 text-neutral-800 font-bold">
                      <Folder className="w-3 h-3 text-yellow-600" /> {f.label} ({f.count})
                    </span>
                  ))}
                </div>
              )}

              {/* Foto Tone Edit (Dikelompokkan per Subfolder) */}
              {(selectedBooking.selected_photos || []).length > 0 && (
                <div className="pt-2 border-t space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-bold">Foto Tone Edit ({selectedBooking.selected_photos.length} file):</p>
                    {groupedSelectedTone.length > 1 && (
                      <button onClick={() => handleCopyLightroom(selectedBooking.selected_photos, "Semua Tone Edit")}
                        className="px-2.5 py-1 rounded-lg bg-neutral-950 text-yellow-400 text-[11px] font-bold inline-flex items-center gap-1">
                        <Copy className="w-3 h-3" /> Copy Semua
                      </button>
                    )}
                  </div>
                  {groupedSelectedTone.map(([folderLabel, files]) => (
                    <div key={folderLabel} className="bg-white p-2.5 rounded-lg border space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-extrabold text-neutral-800 inline-flex items-center gap-1">
                          <Folder className="w-3.5 h-3.5 text-yellow-600" /> {folderLabel} ({files.length} foto)
                        </span>
                        <button onClick={() => handleCopyLightroom(files, `Tone (${folderLabel})`)}
                          className="px-2.5 py-1 rounded-lg bg-yellow-400 text-neutral-950 text-[11px] font-extrabold inline-flex items-center gap-1 shrink-0">
                          <Copy className="w-3 h-3" /> Copy Lightroom
                        </button>
                      </div>
                      <p className="text-[11px] text-neutral-700 max-h-20 overflow-y-auto font-mono">
                        {files.join(", ")}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {/* Object Removal + Info Subfolder */}
              {(selectedBooking.removal_photos || []).length > 0 && (
                <div className="pt-2 border-t space-y-1.5">
                  <p className="text-xs font-bold text-blue-800">Object Removal ({selectedBooking.removal_photos.length} file):</p>
                  <div className="bg-white p-2 rounded border max-h-28 overflow-y-auto space-y-1 text-[11px]">
                    {selectedBooking.removal_photos.map((r, i) => {
                      const name = typeof r === "string" ? r : r.name;
                      const fld = photoFolderMap[name];
                      return (
                        <p key={i} className="font-mono">
                          <b>{name}</b>
                          {fld && <span className="ml-1.5 px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-700 font-sans text-[10px] font-bold">[{fld}]</span>}
                          {r?.note ? ` — "${r.note}"` : ""}
                        </p>
                      );
                    })}
                  </div>
                  <button onClick={() => handleCopyLightroom(selectedBooking.removal_photos, "Object Removal")}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-extrabold inline-flex items-center gap-1.5">
                    <Copy className="w-3.5 h-3.5" /> Copy Filter Lightroom (Removal)
                  </button>
                </div>
              )}

              {/* Detail Retouch + Info Subfolder */}
              {(selectedBooking.retouch_photos || []).length > 0 && (
                <div className="pt-2 border-t space-y-1.5">
                  <p className="text-xs font-bold text-purple-800">Detail Retouch ({selectedBooking.retouch_photos.length} file):</p>
                  <div className="bg-white p-2 rounded border max-h-28 overflow-y-auto space-y-1 text-[11px]">
                    {selectedBooking.retouch_photos.map((r, i) => {
                      const name = typeof r === "string" ? r : r.name;
                      const fld = photoFolderMap[name];
                      return (
                        <p key={i} className="font-mono">
                          <b>{name}</b>
                          {fld && <span className="ml-1.5 px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-700 font-sans text-[10px] font-bold">[{fld}]</span>}
                          {r?.note ? ` — "${r.note}"` : ""}
                        </p>
                      );
                    })}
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