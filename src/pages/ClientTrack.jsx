import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import {
  CheckCircle2, Check, Clock, Calendar, MapPin, CreditCard, RefreshCw,
  ArrowUpCircle, Image as ImageIcon, Loader2, Lock, X, XCircle,
  ExternalLink, AlertTriangle, Info, ZoomIn, Copy, Folder,
  Sparkles, Scissors, ShoppingBag, Plus, Minus, HardDrive, Ban
} from "lucide-react";
import { supabase, formatRupiah } from "../lib/supabase";
import LocationPicker from "../components/LocationPicker";

const STEPS = [
  { key: "PENDING_DP", label: "Menunggu Bayar" },
  { key: "CONFIRMED", label: "Terkonfirmasi" },
  { key: "SHOT_DONE", label: "Sesi Selesai" },
  { key: "PHOTO_READY", label: "Pilih Foto" },
  { key: "PHOTO_SELECTED", label: "Foto Dipilih" },
  { key: "EDITING", label: "Editing" },
  { key: "COMPLETED", label: "Selesai" }
];

const STATUS_LABELS = {
  PENDING_DP: "Menunggu Pembayaran",
  CONFIRMED: "Terkonfirmasi",
  SHOT_DONE: "Sesi Selesai",
  PHOTO_READY: "Foto Siap Dipilih",
  PHOTO_SELECTED: "Foto Dipilih",
  EDITING: "Proses Editing",
  COMPLETED: "Selesai",
  CANCELLED: "Dibatalkan"
};

const PAGE_SIZE = 24;

function getDaysUntilSession(tanggalFoto) {
  const [y, m, d] = String(tanggalFoto).split("-").map(Number);
  const now = new Date();
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const sessionUtc = Date.UTC(y, m - 1, d);
  return Math.round((sessionUtc - todayUtc) / 86400000);
}

function formatDateID(dateStr) {
  if (!dateStr) return "-";
  return new Date(dateStr).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric"
  });
}

export default function ClientTrack() {
  const { code } = useParams();
  const [booking, setBooking] = useState(null);
  const [packages, setPackages] = useState([]);
  const [postAddons, setPostAddons] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState({ type: "", text: "" });
  const [copiedField, setCopiedField] = useState("");

  // Modal States
  const [qrisModal, setQrisModal] = useState(null);
  const [editModal, setEditModal] = useState(null); // 'reschedule' | 'upgrade'
  const [cancelModal, setCancelModal] = useState(false);
  const [addonModal, setAddonModal] = useState(false);
  const [confirmPhotoModal, setConfirmPhotoModal] = useState(false);
  const [lightboxPhotoName, setLightboxPhotoName] = useState(null);

  // State & Ref untuk Swipe/Slide Lightbox (Mobile Touch & Desktop Mouse Drag)
  const dragStartXRef = useRef(null);
  const isDraggingRef = useRef(false);
  const [dragOffsetX, setDragOffsetX] = useState(0);

  // Form Reschedule, Upgrade, Cancel/Refund & Additional Services
  const [resForm, setResForm] = useState({
    tanggalFoto: "", waktuFoto: "", namaLokasi: "", linkGmaps: "", lat: null, lng: null
  });
  const [upgradePkgId, setUpgradePkgId] = useState("");
  const [refundForm, setRefundForm] = useState({ bank: "", accountNumber: "", accountName: "" });
  const [addonCart, setAddonCart] = useState({});
  const [actionLoading, setActionLoading] = useState(false);

  // Proofing Photo Selection (Tone, Removal, Retouch)
  const [selectedFiles, setSelectedFiles] = useState([]);
  const [removalMap, setRemovalMap] = useState({});
  const [retouchMap, setRetouchMap] = useState({});
  const [photoFilter, setPhotoFilter] = useState("ALL");
  const [activeFolder, setActiveFolder] = useState("ALL");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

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

  const hydrateBooking = (b) => {
    setBooking(b);
    const allNames = (b.photos || []).map((p) => p.name);
    setSelectedFiles(b.has_all_tone_edit ? allNames : (b.selected_photos || []));

    const rMap = {};
    (b.removal_photos || []).forEach((item) => {
      if (typeof item === "string") rMap[item] = "";
      else if (item?.name) rMap[item.name] = item.note || "";
    });
    setRemovalMap(rMap);

    const rtMap = {};
    (b.retouch_photos || []).forEach((item) => {
      if (typeof item === "string") rtMap[item] = "";
      else if (item?.name) rtMap[item.name] = item.note || "";
    });
    setRetouchMap(rtMap);

    setResForm({
      tanggalFoto: b.tanggal_foto,
      waktuFoto: String(b.waktu_foto).slice(0, 5),
      namaLokasi: b.nama_lokasi,
      linkGmaps: b.link_gmaps,
      lat: b.lat ?? null,
      lng: b.lng ?? null
    });
  };

  const loadData = async () => {
    try {
      const [res, { data: pkgs }, { data: postCfgs }] = await Promise.all([
        fetch(`/api/get-booking?code=${code}`).then((r) => r.json()),
        supabase.from("pricing_config").select("*").in("category", ["package_owner", "package_team"]),
        supabase.from("pricing_config").select("*").eq("category", "addon_post").eq("is_active", true).order("sort_order")
      ]);
      if (res.booking) hydrateBooking(res.booking);
      setPackages(pkgs || []);
      setPostAddons(postCfgs || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadData(); }, [code]);

  const handleRefreshData = async () => {
    setRefreshing(true);
    try {
      await loadData();
      setNotice({ type: "success", text: "Data booking terbaru berhasil diperbarui." });
    } catch {
      setNotice({ type: "error", text: "Gagal memuat ulang data. Coba lagi beberapa saat." });
    } finally {
      setRefreshing(false);
    }
  };

  // Polling QRIS (hanya aktif jika bukan mode transfer manual)
  useEffect(() => {
    if (!qrisModal || qrisModal.manualPayment) return;
    const t = setInterval(async () => {
      try {
        const res = await fetch(`/api/get-booking?code=${code}`).then((r) => r.json());
        if (!res.booking) return;

        const paidIncreased = Number(res.booking.paid_amount || 0) > Number(qrisModal.prevPaidAmount || 0);
        const becameFull = qrisModal.paymentType === "PELUNASAN" && res.booking.payment_status === "PAID_FULL";

        if (paidIncreased || becameFull) {
          clearInterval(t);
          hydrateBooking(res.booking);
          const doneMsg =
            qrisModal.paymentType === "ADDON"
              ? "Pembayaran Additional Services berhasil! Kuota & layanan tambahan kamu langsung aktif."
              : qrisModal.paymentType === "RESCHEDULE"
              ? "Pembayaran reschedule berhasil! Jadwal & lokasi sesi sudah otomatis diperbarui."
              : qrisModal.paymentType === "UPGRADE"
              ? "Pembayaran upgrade paket berhasil! Paket booking kamu sudah diperbarui."
              : "Pembayaran pelunasan berhasil diterima! Status kamu sekarang LUNAS.";
          setQrisModal(null);
          setAddonCart({});
          setNotice({ type: "success", text: doneMsg });
        }
      } catch {}
    }, 4000);
    return () => clearInterval(t);
  }, [qrisModal, code]);

  const photos = booking?.photos || [];
  const baseToneQuota = booking?.is_by_owner ? 40 : 30;
  const maxToneQuota = baseToneQuota + Number(booking?.extra_tone_quota || 0);
  const maxRemovalQuota = 10 + Number(booking?.extra_removal_quota || 0);
  const maxRetouchQuota = Number(booking?.detail_retouch_quota || 0);

  const effectiveSelectedFiles = useMemo(() => {
    if (!booking) return [];
    return booking.has_all_tone_edit ? photos.map((p) => p.name) : selectedFiles;
  }, [booking, photos, selectedFiles]);

  const removalNames = Object.keys(removalMap);
  const retouchNames = Object.keys(retouchMap);

  const hasSubfolders = useMemo(
    () => photos.some((p) => Boolean(p.folder)),
    [photos]
  );

  const folderList = useMemo(() => {
    const map = new Map();
    photos.forEach((p) => {
      const key = p.folder || "";
      map.set(key, (map.get(key) || 0) + 1);
    });
    return Array.from(map.entries()).map(([key, count]) => ({
      key,
      label: key || "Folder Utama",
      count
    }));
  }, [photos]);

  const filteredPhotos = useMemo(() => {
    let list = photos;
    if (hasSubfolders && activeFolder !== "ALL") {
      list = list.filter((p) => (p.folder || "") === activeFolder);
    }
    if (photoFilter === "SELECTED") return list.filter((p) => effectiveSelectedFiles.includes(p.name));
    if (photoFilter === "REMOVAL") return list.filter((p) => removalMap[p.name] !== undefined);
    if (photoFilter === "RETOUCH") return list.filter((p) => retouchMap[p.name] !== undefined);
    return list;
  }, [photos, hasSubfolders, activeFolder, photoFilter, effectiveSelectedFiles, removalMap, retouchMap]);

  const visiblePhotos = useMemo(
    () => filteredPhotos.slice(0, visibleCount),
    [filteredPhotos, visibleCount]
  );

  const activeLightboxIdx = useMemo(() => {
    if (!lightboxPhotoName) return -1;
    return filteredPhotos.findIndex((p) => p.name === lightboxPhotoName);
  }, [filteredPhotos, lightboxPhotoName]);

  const activeLightboxPhoto = activeLightboxIdx >= 0 ? filteredPhotos[activeLightboxIdx] : null;

  const goPrevPhoto = () => {
    if (activeLightboxIdx > 0) {
      setLightboxPhotoName(filteredPhotos[activeLightboxIdx - 1].name);
    }
  };

  const goNextPhoto = () => {
    if (activeLightboxIdx >= 0 && activeLightboxIdx < filteredPhotos.length - 1) {
      setLightboxPhotoName(filteredPhotos[activeLightboxIdx + 1].name);
    }
  };

  const handleSwipeStart = (clientX) => {
    dragStartXRef.current = clientX;
    isDraggingRef.current = true;
  };

  const handleSwipeMove = (clientX) => {
    if (!isDraggingRef.current || dragStartXRef.current === null) return;
    setDragOffsetX(clientX - dragStartXRef.current);
  };

  const handleSwipeEnd = () => {
    if (!isDraggingRef.current) return;
    const threshold = 50;
    if (dragOffsetX <= -threshold) {
      goNextPhoto();
    } else if (dragOffsetX >= threshold) {
      goPrevPhoto();
    }
    isDraggingRef.current = false;
    dragStartXRef.current = null;
    setDragOffsetX(0);
  };

  // Navigasi keyboard Left / Right / Escape di Desktop saat Lightbox terbuka
  useEffect(() => {
    if (!activeLightboxPhoto) return;
    const onKeyDown = (e) => {
      if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrevPhoto();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        goNextPhoto();
      } else if (e.key === "Escape") {
        setLightboxPhotoName(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeLightboxPhoto, activeLightboxIdx, filteredPhotos]);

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
  const isCompleted = booking.booking_status === "COMPLETED";
  const sisaBayar = Math.max(0, Number(booking.total_harga || 0) - Number(booking.paid_amount || 0));
  const diffDays = getDaysUntilSession(booking.tanggal_foto);
  const canEdit = diffDays >= 3 && !isCompleted && !isCancelled;
  const canCancelRefund = diffDays >= 3 && Number(booking.paid_amount || 0) > 0 && !isCompleted && !isCancelled;
  const isNonRefundableWindow = diffDays < 3 && !isCompleted && !isCancelled;
  const isH2Warning = !isCancelled && sisaBayar > 0 && diffDays <= 2;
  const estimasiRefund = Math.floor(Number(booking.paid_amount || 0) * 0.5);

  const refundDeadlineText = (() => {
    if (!booking.refund_requested_at) return null;
    const d = new Date(booking.refund_requested_at);
    d.setDate(d.getDate() + 7);
    return formatDateID(d.toISOString());
  })();

  const gdriveExpiryText = (() => {
    if (!booking.completed_at) {
      return booking.has_2year_storage
        ? "Masa simpan GDrive: 2 Tahun sejak status Selesai"
        : "Masa simpan GDrive: 1 Bulan sejak status Selesai";
    }
    const exp = new Date(booking.completed_at);
    if (booking.has_2year_storage) exp.setFullYear(exp.getFullYear() + 2);
    else exp.setDate(exp.getDate() + 30);
    return `Tersedia hingga ${formatDateID(exp.toISOString())} (${booking.has_2year_storage ? "2 Tahun" : "1 Bulan"})`;
  })();

  const paymentBadge = isCancelled
    ? booking.refund_status === "REFUNDED"
      ? { label: "SUDAH DI-REFUND", cls: "bg-green-500 text-white" }
      : { label: "DIBATALKAN", cls: "bg-red-500 text-white" }
    : booking.payment_status === "PAID_FULL"
    ? { label: "LUNAS", cls: "bg-green-500 text-white" }
    : booking.payment_status === "DP_PAID"
    ? { label: "DP TERBAYAR", cls: "bg-yellow-400 text-neutral-950" }
    : { label: "MENUNGGU BAYAR", cls: "bg-neutral-700 text-white" };

  const toggleTonePhoto = (fileName) => {
    if (booking.photo_selection_locked || booking.has_all_tone_edit) return;
    if (selectedFiles.includes(fileName)) {
      setSelectedFiles((prev) => prev.filter((f) => f !== fileName));
      setRemovalMap((prev) => {
        if (prev[fileName] === undefined) return prev;
        const next = { ...prev };
        delete next[fileName];
        return next;
      });
      setRetouchMap((prev) => {
        if (prev[fileName] === undefined) return prev;
        const next = { ...prev };
        delete next[fileName];
        return next;
      });
    } else {
      if (selectedFiles.length >= maxToneQuota) {
        setNotice({
          type: "error",
          text: `Kuota Tone Edit sudah penuh (${maxToneQuota} foto). Tambah "Extra Edit Tone" di Additional Services jika ingin memilih lebih banyak.`
        });
        return;
      }
      setSelectedFiles((prev) => [...prev, fileName]);
    }
  };

  const toggleRemovalPhoto = (fileName) => {
    if (booking.photo_selection_locked) return;
    if (removalMap[fileName] !== undefined) {
      setRemovalMap((prev) => {
        const next = { ...prev };
        delete next[fileName];
        return next;
      });
      return;
    }

    if (!booking.has_all_tone_edit && !selectedFiles.includes(fileName)) {
      if (selectedFiles.length >= maxToneQuota) {
        setNotice({
          type: "error",
          text: `Kuota Tone Edit penuh (${maxToneQuota} foto). Object Removal termasuk dalam kuota Tone Edit.`
        });
        return;
      }
      setSelectedFiles((prev) => [...prev, fileName]);
    }

    if (removalNames.length >= maxRemovalQuota) {
      setNotice({
        type: "error",
        text: `Kuota Object Removal penuh (${maxRemovalQuota} foto). Tambah "Extra Remove Object Edit" di Additional Services untuk menambah slot.`
      });
      return;
    }
    setRemovalMap((prev) => ({ ...prev, [fileName]: "" }));
  };

  const toggleRetouchPhoto = (fileName) => {
    if (booking.photo_selection_locked) return;
    if (retouchMap[fileName] !== undefined) {
      setRetouchMap((prev) => {
        const next = { ...prev };
        delete next[fileName];
        return next;
      });
      return;
    }

    if (maxRetouchQuota === 0) {
      setAddonModal(true);
      return;
    }

    if (!booking.has_all_tone_edit && !selectedFiles.includes(fileName)) {
      if (selectedFiles.length >= maxToneQuota) {
        setNotice({ type: "error", text: `Kuota Tone Edit penuh (${maxToneQuota} foto).` });
        return;
      }
      setSelectedFiles((prev) => [...prev, fileName]);
    }

    if (retouchNames.length >= maxRetouchQuota) {
      setNotice({
        type: "error",
        text: `Kuota Detail Retouch penuh (${maxRetouchQuota} foto). Tambah slot "Detail Retouch" di Additional Services.`
      });
      return;
    }
    setRetouchMap((prev) => ({ ...prev, [fileName]: "" }));
  };

  const isPostAddonOwned = (id) => {
    if (id === "ap-gdrive2y") return Boolean(booking.has_2year_storage);
    if (id === "ap-carousel") return Boolean(booking.has_carousel_edit);
    if (id === "ap-allraw") return Boolean(booking.has_all_raw_files);
    if (id === "ap-alltone") return Boolean(booking.has_all_tone_edit);
    return false;
  };

  const updateAddonCart = (cfg, delta = 0) => {
    if (isPostAddonOwned(cfg.id)) return;
    setAddonCart((prev) => {
      const curr = prev[cfg.id] || 0;
      const next = { ...prev };
      if (cfg.unit === "flat") {
        if (curr > 0) delete next[cfg.id];
        else next[cfg.id] = 1;
        return next;
      }
      const nextVal = Math.max(0, curr + delta);
      if (nextVal === 0) delete next[cfg.id];
      else next[cfg.id] = nextVal;
      return next;
    });
  };

  const addonCartTotal = Object.entries(addonCart).reduce((sum, [id, qty]) => {
    const cfg = postAddons.find((a) => a.id === id);
    return sum + (cfg ? Number(cfg.price) * qty : 0);
  }, 0);

  const handleBuyAddons = async () => {
    const items = Object.entries(addonCart).map(([id, qty]) => ({ id, qty }));
    if (items.length === 0) return;
    setActionLoading(true);
    try {
      const res = await fetch("/api/client-action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookingCode: booking.booking_code,
          action: "BUY_ADDONS",
          payload: { items }
        })
      }).then((r) => r.json());
      if (res.error) throw new Error(res.error);

      setAddonModal(false);
      if (res.requiresPayment) {
        setQrisModal({ ...res, prevPaidAmount: booking.paid_amount });
      }
    } catch (err) {
      setNotice({ type: "error", text: err.message });
    } finally {
      setActionLoading(false);
    }
  };

  const handlePayPelunasan = async () => {
    setActionLoading(true);
    try {
      const res = await fetch("/api/create-pelunasan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingCode: booking.booking_code })
      }).then((r) => r.json());
      if (res.error) throw new Error(res.error);
      setQrisModal({ ...res, paymentType: "PELUNASAN", prevPaidAmount: booking.paid_amount });
    } catch (err) {
      setNotice({ type: "error", text: err.message });
    } finally {
      setActionLoading(false);
    }
  };

  const handleCancelRefund = async (e) => {
    e.preventDefault();
    setActionLoading(true);
    try {
      const res = await fetch("/api/client-action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookingCode: booking.booking_code,
          action: "CANCEL_REFUND",
          payload: refundForm
        })
      }).then((r) => r.json());
      if (res.error) throw new Error(res.error);

      hydrateBooking(res.booking);
      setCancelModal(false);
      setNotice({
        type: "success",
        text: "Pengajuan pembatalan & refund berhasil dikirim. Dana refund 50% akan ditransfer manual oleh admin maksimal H+7 dari tanggal pengajuan."
      });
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
          lat: resForm.lat,
          lng: resForm.lng,
          namaLokasi: resForm.namaLokasi,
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

      setEditModal(null);
      if (res.requiresPayment) {
        setQrisModal({ ...res, prevPaidAmount: booking.paid_amount });
      }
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

      setEditModal(null);
      if (res.requiresPayment) {
        setQrisModal({ ...res, prevPaidAmount: booking.paid_amount });
      }
    } catch (err) {
      setNotice({ type: "error", text: err.message });
    } finally {
      setActionLoading(false);
    }
  };

  const handleSubmitPhotos = async () => {
    setActionLoading(true);
    try {
      const removalPhotosPayload = Object.entries(removalMap).map(([name, note]) => ({ name, note }));
      const retouchPhotosPayload = Object.entries(retouchMap).map(([name, note]) => ({ name, note }));

      const res = await fetch("/api/client-action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookingCode: booking.booking_code,
          action: "SUBMIT_PHOTOS",
          payload: {
            selectedFileNames: effectiveSelectedFiles,
            removalPhotos: removalPhotosPayload,
            retouchPhotos: retouchPhotosPayload
          }
        })
      }).then((r) => r.json());
      if (res.error) throw new Error(res.error);

      hydrateBooking(res.booking);
      setConfirmPhotoModal(false);
      setNotice({
        type: "success",
        text: `Berhasil mengirim ${effectiveSelectedFiles.length} foto Tone Edit, ${removalPhotosPayload.length} Object Removal, dan ${retouchPhotosPayload.length} Detail Retouch ke tim editor!`
      });
    } catch (err) {
      setNotice({ type: "error", text: err.message });
    } finally {
      setActionLoading(false);
    }
  };

  const currentStepIdx = STEPS.findIndex((s) => s.key === booking.booking_status);
  const selectedUpgradePkg = packages.find((p) => p.id === upgradePkgId);
  const upgradeDiff = selectedUpgradePkg ? Math.max(0, selectedUpgradePkg.price - booking.harga_paket) : 0;

  return (
    <div className="min-h-screen bg-neutral-50 pb-24">
      <header className="bg-neutral-950 text-white py-5 px-4 border-b-4 border-yellow-400">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <div className="space-y-1">
            <img
              src="/logo.webp"
              alt="CiaoGrads"
              className="h-10 sm:h-12 w-auto object-contain mb-2"
            />
            <p className="text-xs font-bold text-yellow-400 tracking-wider">{booking.booking_code}</p>
            <h1 className="text-xl font-extrabold leading-tight">{booking.nama_lengkap}</h1>
            <p className="text-xs text-neutral-400">{booking.universitas} • {booking.package_name}</p>
          </div>
          <span className={`px-3 py-1 rounded-full text-xs font-extrabold shrink-0 ${paymentBadge.cls}`}>
            {paymentBadge.label}
          </span>
        </div>
      </header>

      <div className="max-w-3xl mx-auto px-4 mt-6 space-y-5">
        {/* Peringatan & Tombol Refresh Data */}
        <div className="bg-amber-50 border border-amber-300 rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-amber-900">
            <Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
            <p className="text-xs leading-relaxed">
              <b>Harap refresh ulang halaman</b> atau klik tombol <b>Refresh Data</b> secara berkala agar status terbaru, status refund, dan galeri foto muncul.
            </p>
          </div>
          <button
            type="button"
            onClick={handleRefreshData}
            disabled={refreshing}
            className="px-3.5 py-2 rounded-xl bg-neutral-950 text-yellow-400 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 hover:bg-neutral-800 shrink-0 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {refreshing ? "Memuat..." : "Refresh Data"}
          </button>
        </div>

        {notice.text && (
          <div className={`px-4 py-3 rounded-xl text-sm flex items-start justify-between gap-2 ${notice.type === "error" ? "bg-red-50 text-red-800 border border-red-200" : "bg-green-50 text-green-800 border border-green-200"}`}>
            <div className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{notice.text}</span>
            </div>
            <button type="button" onClick={() => setNotice({ type: "", text: "" })} className="text-current opacity-60 hover:opacity-100">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Progress Bar / Status Cancel & Refund */}
        <div className="bg-white rounded-2xl p-5 border border-neutral-200">
          {isCancelled ? (
            <div className="space-y-3">
              <div className={`flex items-start gap-3 rounded-xl border p-4 ${
                booking.refund_status === "REFUNDED"
                  ? "border-green-200 bg-green-50 text-green-800"
                  : "border-red-200 bg-red-50 text-red-700"
              }`}>
                {booking.refund_status === "REFUNDED" ? (
                  <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-green-600" />
                ) : (
                  <XCircle className="w-5 h-5 shrink-0 mt-0.5" />
                )}
                <div className="space-y-1.5 text-xs">
                  <p className="font-extrabold text-sm">
                    {booking.refund_status === "REFUNDED"
                      ? "Booking Dibatalkan — Dana Sudah Di-refund"
                      : booking.refund_status === "REQUESTED"
                      ? "Booking Dibatalkan — Pengajuan Refund Sedang Diproses"
                      : "Booking Dibatalkan"}
                  </p>

                  {booking.refund_status === "REQUESTED" && (
                    <p className="leading-relaxed">
                      Pengajuan refund sebesar <b>{formatRupiah(booking.refund_amount)}</b> (50%) telah diterima.
                      Pengembalian dana akan ditransfer manual oleh admin <b>maksimal H+7 dari tanggal pengajuan</b>
                      {refundDeadlineText ? ` (estimasi paling lambat ${refundDeadlineText})` : ""}.
                    </p>
                  )}

                  {booking.refund_status === "REFUNDED" && (
                    <p className="leading-relaxed">
                      Dana refund sebesar <b>{formatRupiah(booking.refund_amount)}</b> telah ditransfer oleh admin
                      {booking.refunded_at ? ` pada ${formatDateID(booking.refunded_at)}` : ""}. Silakan cek mutasi rekening tujuan kamu.
                    </p>
                  )}

                  {!booking.refund_status && (
                    <p>Pesanan ini telah dibatalkan. Silakan hubungi admin CiaoGrads jika ada pertanyaan.</p>
                  )}

                  {booking.refund_account_number && (
                    <div className="mt-2 pt-2 border-t border-current/15 space-y-0.5">
                      <p><b>Rekening Tujuan:</b> {booking.refund_bank} — {booking.refund_account_number}</p>
                      <p><b>Atas Nama:</b> {booking.refund_account_name}</p>
                      {booking.refund_requested_at && (
                        <p><b>Tanggal Pengajuan:</b> {formatDateID(booking.refund_requested_at)}</p>
                      )}
                    </div>
                  )}
                </div>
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
                    const isDone = currentStepIdx > idx || isCompleted;
                    const isActive = currentStepIdx === idx && !isCompleted;
                    const reached = isDone || isActive;

                    return (
                      <div key={step.key} className="relative flex flex-col items-center">
                        {idx < STEPS.length - 1 && (
                          <div className={`absolute left-1/2 top-3.5 h-0.5 w-full ${isDone ? "bg-neutral-950" : "bg-neutral-200"}`} />
                        )}
                        <div className={`relative z-10 w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition ${reached ? "bg-neutral-950 text-yellow-400" : "bg-neutral-200 text-neutral-500"} ${isActive ? "ring-4 ring-yellow-300" : ""}`}>
                          {isDone ? <Check className="w-3.5 h-3.5" /> : idx + 1}
                        </div>
                        <span className={`text-[10px] sm:text-xs mt-1.5 leading-tight font-semibold ${reached ? "text-neutral-950" : "text-neutral-400"}`}>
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

        {/* Kartu Pembayaran & Layanan Aktif */}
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
                  ? booking.refund_status === "REFUNDED"
                    ? `Dana Refund Terkirim: ${formatRupiah(booking.refund_amount)}`
                    : booking.refund_status === "REQUESTED"
                    ? `Menunggu Transfer Refund: ${formatRupiah(booking.refund_amount)}`
                    : "Pesanan Dibatalkan"
                  : sisaBayar > 0
                  ? `Sisa Tagihan: ${formatRupiah(sisaBayar)}`
                  : "Pembayaran Lunas (100%)"}
              </p>
              {booking.reschedule_fee > 0 && (
                <p className="text-xs text-neutral-600">Termasuk biaya reschedule: {formatRupiah(booking.reschedule_fee)}</p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {!isCancelled && sisaBayar > 0 && (
                <button
                  onClick={handlePayPelunasan}
                  disabled={actionLoading}
                  className="px-4 py-2.5 rounded-xl bg-neutral-950 text-yellow-400 font-extrabold text-xs sm:text-sm hover:bg-neutral-800 flex items-center justify-center gap-2"
                >
                  {actionLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <CreditCard className="w-4 h-4" />}
                  Bayar Sisa Tagihan
                </button>
              )}
              {!isCancelled && (
                <button
                  type="button"
                  onClick={() => setAddonModal(true)}
                  className="px-4 py-2.5 rounded-xl bg-yellow-400 text-neutral-950 font-extrabold text-xs sm:text-sm hover:bg-yellow-300 flex items-center justify-center gap-1.5"
                >
                  <ShoppingBag className="w-4 h-4" /> Additional Services
                </button>
              )}
            </div>
          </div>

          {(booking.has_all_tone_edit || booking.has_carousel_edit || booking.has_all_raw_files || booking.has_2year_storage || booking.extra_tone_quota > 0 || booking.extra_removal_quota > 0 || booking.detail_retouch_quota > 0) && (
            <div className="mt-4 pt-3 border-t border-neutral-100 flex flex-wrap gap-1.5">
              {booking.has_all_tone_edit && <span className="px-2.5 py-1 rounded-full bg-neutral-950 text-yellow-400 text-[11px] font-bold">All Tone Edit</span>}
              {booking.extra_tone_quota > 0 && <span className="px-2.5 py-1 rounded-full bg-yellow-100 text-neutral-900 text-[11px] font-bold">+{booking.extra_tone_quota} Extra Tone</span>}
              {booking.extra_removal_quota > 0 && <span className="px-2.5 py-1 rounded-full bg-blue-100 text-blue-900 text-[11px] font-bold">+{booking.extra_removal_quota} Extra Removal</span>}
              {booking.detail_retouch_quota > 0 && <span className="px-2.5 py-1 rounded-full bg-purple-100 text-purple-900 text-[11px] font-bold">{booking.detail_retouch_quota} Detail Retouch</span>}
              {booking.has_carousel_edit && <span className="px-2.5 py-1 rounded-full bg-pink-100 text-pink-900 text-[11px] font-bold">Carousel / Feeds Edit</span>}
              {booking.has_all_raw_files && <span className="px-2.5 py-1 rounded-full bg-neutral-200 text-neutral-900 text-[11px] font-bold">All RAW Files</span>}
              {booking.has_2year_storage && <span className="px-2.5 py-1 rounded-full bg-green-100 text-green-900 text-[11px] font-bold">2-Year GDrive Storage</span>}
            </div>
          )}
        </div>

        {/* Detail Jadwal + Tombol Reschedule, Upgrade, Cancel/Refund & GDrive */}
        <div className="bg-white rounded-2xl p-5 border border-neutral-200 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <p className="flex items-center gap-2"><Calendar className="w-4 h-4 text-neutral-500" /> <b>{booking.tanggal_foto}</b></p>
            <p className="flex items-center gap-2"><Clock className="w-4 h-4 text-neutral-500" /> <b>{String(booking.waktu_foto).slice(0, 5)}</b> ({booking.durasi_menit} menit)</p>
            <p className="flex items-center gap-2 sm:col-span-2"><MapPin className="w-4 h-4 text-neutral-500" /> <b>{booking.nama_lokasi}</b></p>
          </div>

          {!isCancelled && !isCompleted && (
            <div className="space-y-2 pt-2 border-t border-neutral-100">
              <div className="flex flex-wrap gap-2">
                <button
                  disabled={!canEdit}
                  onClick={() => setEditModal("reschedule")}
                  className="px-3.5 py-2 rounded-xl border border-neutral-950 text-xs font-bold flex items-center gap-1.5 hover:bg-neutral-100 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Reschedule (+150K)
                </button>
                <button
                  disabled={!canEdit}
                  onClick={() => setEditModal("upgrade")}
                  className="px-3.5 py-2 rounded-xl bg-yellow-400 text-neutral-950 text-xs font-bold flex items-center gap-1.5 hover:bg-yellow-300 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ArrowUpCircle className="w-3.5 h-3.5" /> Upgrade Paket
                </button>
                <button
                  type="button"
                  disabled={!canCancelRefund}
                  onClick={() => setCancelModal(true)}
                  className="px-3.5 py-2 rounded-xl border border-red-600 text-red-600 text-xs font-bold flex items-center gap-1.5 hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Ban className="w-3.5 h-3.5" />
                  {isNonRefundableWindow ? "Cancel / Refund (Non-Refundable)" : "Cancel / Ajukan Refund"}
                </button>
              </div>
              {isNonRefundableWindow ? (
                <p className="text-[11px] text-red-600 font-medium">
                  Sudah memasuki H-2 sebelum sesi: reschedule, upgrade, dan pembatalan/refund terkunci (<b>Non-Refundable</b>).
                </p>
              ) : (
                <p className="text-[11px] text-neutral-400">
                  Perubahan jadwal &amp; pengajuan cancel/refund (50% refund policy) berlaku maksimal H-3 sebelum sesi foto.
                </p>
              )}
            </div>
          )}

          {!isCancelled && (
            <div className="space-y-2 pt-1">
              {isCompleted && booking.gdrive_folder_url ? (
                <a
                  href={booking.gdrive_folder_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-green-600 text-white text-xs font-bold hover:bg-green-700"
                >
                  <ExternalLink className="w-4 h-4" /> Buka Google Drive Hasil Foto Final
                </a>
              ) : (
                <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-neutral-100 text-neutral-500 text-xs font-semibold border border-neutral-200 cursor-not-allowed">
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  <span>Link Google Drive hasil foto final akan terbuka otomatis setelah status <b>Selesai</b>.</span>
                </div>
              )}
              <p className="text-[11px] text-neutral-500 flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5 shrink-0" /> {gdriveExpiryText}
              </p>
            </div>
          )}
        </div>

        {/* Galeri Pilih Foto */}
        {!isCancelled && photos.length > 0 && (
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-neutral-200 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-extrabold text-base flex items-center gap-2">
                  <ImageIcon className="w-5 h-5" /> Pilih Foto untuk Diedit
                </h2>
                <p className="text-xs text-neutral-500 mt-0.5 leading-relaxed">
                  Klik foto untuk <b>zoom fullscreen &amp; geser kiri/kanan</b>. Batas waktu pemilihan foto <b>7 hari</b> setelah foto siap dipilih.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddonModal(true)}
                className="px-3.5 py-2 rounded-xl border border-neutral-950 text-neutral-950 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 hover:bg-neutral-100 shrink-0"
              >
                <Plus className="w-3.5 h-3.5" /> Tambah Kuota / Add-on
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <div className="rounded-xl bg-neutral-950 text-white p-3">
                <p className="text-[10px] text-neutral-400 font-semibold uppercase">Tone Edit</p>
                <p className="text-sm font-extrabold text-yellow-400 mt-0.5">
                  {booking.has_all_tone_edit ? `Semua (${photos.length})` : `${effectiveSelectedFiles.length} / ${maxToneQuota}`}
                </p>
              </div>
              <div className="rounded-xl bg-blue-50 border border-blue-200 p-3">
                <p className="text-[10px] text-blue-700 font-semibold uppercase">Object Removal</p>
                <p className="text-sm font-extrabold text-blue-950 mt-0.5">
                  {removalNames.length} / {maxRemovalQuota}
                </p>
                <p className="text-[10px] text-blue-600">Termasuk di Tone Edit</p>
              </div>
              <div className="col-span-2 sm:col-span-1 rounded-xl bg-purple-50 border border-purple-200 p-3 flex sm:block items-center justify-between">
                <div>
                  <p className="text-[10px] text-purple-700 font-semibold uppercase">Detail Retouch</p>
                  <p className="text-sm font-extrabold text-purple-950 mt-0.5">
                    {retouchNames.length} / {maxRetouchQuota}
                  </p>
                </div>
                {maxRetouchQuota === 0 && !booking.photo_selection_locked && (
                  <button
                    type="button"
                    onClick={() => setAddonModal(true)}
                    className="text-[11px] font-bold text-purple-700 underline sm:mt-0.5"
                  >
                    + Beli Slot
                  </button>
                )}
              </div>
            </div>

            {/* Pilihan Subfolder (Muncul otomatis jika ada subfolder Original/JPG/JPEG) */}
            {hasSubfolders && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold text-neutral-500 flex items-center gap-1.5">
                  <Folder className="w-3.5 h-3.5" /> Pilih Folder Foto:
                </p>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  <button
                    type="button"
                    onClick={() => { setActiveFolder("ALL"); setVisibleCount(PAGE_SIZE); }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 border transition shrink-0 ${
                      activeFolder === "ALL"
                        ? "bg-yellow-400 text-neutral-950 border-yellow-400"
                        : "bg-white text-neutral-700 border-neutral-200 hover:border-neutral-400"
                    }`}
                  >
                    <Folder className="w-3.5 h-3.5" /> Semua Folder ({photos.length})
                  </button>
                  {folderList.map((fld) => (
                    <button
                      key={fld.key || "__root__"}
                      type="button"
                      onClick={() => { setActiveFolder(fld.key); setVisibleCount(PAGE_SIZE); }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 border transition shrink-0 ${
                        activeFolder === fld.key
                          ? "bg-yellow-400 text-neutral-950 border-yellow-400"
                          : "bg-white text-neutral-700 border-neutral-200 hover:border-neutral-400"
                      }`}
                    >
                      <Folder className="w-3.5 h-3.5" /> {fld.label} ({fld.count})
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {[
                  { id: "ALL", label: `Semua (${photos.length})` },
                  { id: "SELECTED", label: `Terpilih (${effectiveSelectedFiles.length})` },
                  { id: "REMOVAL", label: `Removal (${removalNames.length})` },
                  ...(maxRetouchQuota > 0 || retouchNames.length > 0
                    ? [{ id: "RETOUCH", label: `Retouch (${retouchNames.length})` }]
                    : [])
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => { setPhotoFilter(f.id); setVisibleCount(PAGE_SIZE); }}
                    className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition ${
                      photoFilter === f.id
                        ? "bg-neutral-950 text-yellow-400"
                        : "bg-neutral-100 text-neutral-600 hover:bg-neutral-200"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {booking.photo_selection_locked ? (
                <span className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-neutral-100 text-neutral-600 text-xs font-bold shrink-0">
                  <Lock className="w-3.5 h-3.5" /> Pilihan Terkunci
                </span>
              ) : (
                <button
                  type="button"
                  disabled={effectiveSelectedFiles.length === 0}
                  onClick={() => setConfirmPhotoModal(true)}
                  className="px-4 py-2.5 rounded-xl bg-neutral-950 text-yellow-400 text-xs font-extrabold disabled:opacity-40 shrink-0"
                >
                  Kirim Pilihan ({effectiveSelectedFiles.length} Foto)
                </button>
              )}
            </div>

            {visiblePhotos.length === 0 ? (
              <div className="py-10 text-center text-xs text-neutral-500 bg-neutral-50 rounded-xl border border-dashed">
                Belum ada foto di kategori ini.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3" onContextMenu={(e) => e.preventDefault()}>
                {visiblePhotos.map((p) => {
                  const picked = effectiveSelectedFiles.includes(p.name);
                  const isRemoval = removalMap[p.name] !== undefined;
                  const isRetouch = retouchMap[p.name] !== undefined;

                  return (
                    <div
                      key={p.id}
                      onClick={() => setLightboxPhotoName(p.name)}
                      className={`relative rounded-xl overflow-hidden cursor-pointer border-2 transition select-none bg-neutral-100 ${
                        picked ? "border-yellow-400 ring-2 ring-yellow-400" : "border-neutral-200"
                      }`}
                    >
                      <img
                        src={`https://drive.google.com/thumbnail?id=${p.id}&sz=w400`}
                        alt={p.name}
                        loading="lazy"
                        decoding="async"
                        draggable={false}
                        className="w-full aspect-[4/5] object-cover pointer-events-none"
                      />
                      <div className="absolute top-2 left-2 flex flex-col gap-1 pointer-events-none">
                        <span className="w-6 h-6 rounded-full bg-black/55 text-white flex items-center justify-center">
                          <ZoomIn className="w-3 h-3" />
                        </span>
                        {isRemoval && (
                          <span className="px-1.5 py-0.5 rounded bg-blue-600 text-white text-[9px] font-extrabold shadow">
                            REMOVAL
                          </span>
                        )}
                        {isRetouch && (
                          <span className="px-1.5 py-0.5 rounded bg-purple-600 text-white text-[9px] font-extrabold shadow">
                            RETOUCH
                          </span>
                        )}
                      </div>
                      {!booking.photo_selection_locked && !booking.has_all_tone_edit && (
                        <button
                          type="button"
                          aria-label="Pilih foto"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleTonePhoto(p.name);
                          }}
                          className={`absolute top-2 right-2 w-7 h-7 rounded-full flex items-center justify-center border-2 transition ${
                            picked
                              ? "bg-yellow-400 border-yellow-400 text-neutral-950 shadow"
                              : "bg-black/45 border-white/80 text-white hover:bg-black/70"
                          }`}
                        >
                          {picked && <Check className="w-4 h-4 stroke-[3]" />}
                        </button>
                      )}
                      <div className="absolute bottom-0 inset-x-0 bg-black/75 text-white px-2 py-1.5 flex items-center justify-between gap-1 text-[10px] sm:text-[11px]">
                        <div className="min-w-0">
                          {p.folder && (
                            <span className="block text-[9px] text-yellow-300 font-bold truncate">{p.folder}</span>
                          )}
                          <span className="block truncate">{p.name}</span>
                        </div>
                        {picked && <CheckCircle2 className="w-3.5 h-3.5 text-yellow-400 shrink-0" />}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {visibleCount < filteredPhotos.length && (
              <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
                  className="px-4 py-2 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-900 text-xs font-bold"
                >
                  Tampilkan {Math.min(PAGE_SIZE, filteredPhotos.length - visibleCount)} Foto Lagi (Tersisa {filteredPhotos.length - visibleCount})
                </button>
                <button
                  type="button"
                  onClick={() => setVisibleCount(filteredPhotos.length)}
                  className="px-3 py-2 rounded-xl text-neutral-500 hover:text-neutral-900 text-xs font-semibold"
                >
                  Tampilkan Semua
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Modal Cancel & Pengajuan Refund */}
      {cancelModal && (
        <div className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 relative my-auto">
            <button onClick={() => setCancelModal(false)} className="absolute top-4 right-4 text-neutral-400">
              <X className="w-5 h-5" />
            </button>
            <form onSubmit={handleCancelRefund} className="space-y-3.5">
              <div>
                <span className="inline-block bg-red-100 text-red-700 text-[11px] font-extrabold px-2.5 py-0.5 rounded-full">
                  50% REFUND POLICY (MAKS. H-3)
                </span>
                <h3 className="font-extrabold text-lg mt-1.5">Ajukan Pembatalan &amp; Refund</h3>
              </div>

              <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 text-xs text-red-900 space-y-1">
                <p>Nominal refund yang akan diterima (50%): <b className="text-sm">{formatRupiah(estimasiRefund)}</b></p>
                <p>Pengembalian dana ditransfer manual oleh admin <b>maksimal H+7</b> dari tanggal pengajuan.</p>
                <p className="text-red-700 font-semibold">Perhatian: Pembatalan bersifat permanen dan tidak bisa dibatalkan kembali.</p>
              </div>

              <div className="space-y-2.5">
                <div>
                  <label className="text-xs font-bold text-neutral-700 block mb-1">Nama Bank / E-Wallet Tujuan *</label>
                  <input
                    required
                    type="text"
                    placeholder="Contoh: BCA / Mandiri / BNI / BRI / SeaBank"
                    value={refundForm.bank}
                    onChange={(e) => setRefundForm({ ...refundForm, bank: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border text-sm focus:border-neutral-950 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-neutral-700 block mb-1">Nomor Rekening Tujuan *</label>
                  <input
                    required
                    type="text"
                    inputMode="numeric"
                    placeholder="Masukkan nomor rekening"
                    value={refundForm.accountNumber}
                    onChange={(e) => setRefundForm({ ...refundForm, accountNumber: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border text-sm focus:border-neutral-950 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-neutral-700 block mb-1">Nama Pemilik Rekening *</label>
                  <input
                    required
                    type="text"
                    placeholder="Sesuai nama di buku tabungan / m-banking"
                    value={refundForm.accountName}
                    onChange={(e) => setRefundForm({ ...refundForm, accountName: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border text-sm focus:border-neutral-950 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCancelModal(false)}
                  className="flex-1 py-2.5 rounded-xl border text-xs font-bold"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="flex-1 py-2.5 rounded-xl bg-red-600 text-white font-extrabold text-xs hover:bg-red-700 disabled:opacity-50"
                >
                  {actionLoading ? "Memproses..." : "Konfirmasi Cancel & Refund"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Fullscreen Lightbox Zoom (Swipe/Slide Kiri-Kanan Mobile & Desktop + Keyboard Arrow) */}
      {activeLightboxPhoto && (
        <div
          className="fixed inset-0 bg-black/95 z-50 flex flex-col justify-between select-none"
          onContextMenu={(e) => e.preventDefault()}
        >
          <div className="flex items-center justify-between gap-3 px-4 py-3 text-white bg-black/70 shrink-0">
            <div className="min-w-0">
              <p className="text-xs font-bold truncate">{activeLightboxPhoto.name}</p>
              <p className="text-[11px] text-neutral-400">
                Foto {activeLightboxIdx + 1} dari {filteredPhotos.length}
                {activeLightboxPhoto.folder ? ` • Folder: ${activeLightboxPhoto.folder}` : ""}
                {" • Geser kiri/kanan"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setLightboxPhotoName(null)}
              aria-label="Tutup tampilan penuh"
              className="w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div
            className="relative flex-1 flex items-center justify-center px-3 overflow-hidden min-h-0 cursor-grab active:cursor-grabbing touch-pan-y"
            onTouchStart={(e) => handleSwipeStart(e.touches[0].clientX)}
            onTouchMove={(e) => handleSwipeMove(e.touches[0].clientX)}
            onTouchEnd={handleSwipeEnd}
            onMouseDown={(e) => handleSwipeStart(e.clientX)}
            onMouseMove={(e) => handleSwipeMove(e.clientX)}
            onMouseUp={handleSwipeEnd}
            onMouseLeave={handleSwipeEnd}
          >
            <div
              className="relative max-w-full max-h-full flex items-center justify-center py-2"
              style={{
                transform: `translateX(${dragOffsetX}px)`,
                transition: isDraggingRef.current ? "none" : "transform 200ms ease-out"
              }}
            >
              <img
                src={`https://drive.google.com/thumbnail?id=${activeLightboxPhoto.id}&sz=w1600`}
                alt={activeLightboxPhoto.name}
                draggable={false}
                className="max-w-full max-h-[58vh] sm:max-h-[66vh] object-contain rounded-lg pointer-events-none"
              />
            </div>
          </div>

          <div className="px-4 py-3.5 bg-neutral-950/95 border-t border-white/10 space-y-2.5 shrink-0">
            {booking.photo_selection_locked ? (
              <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-neutral-300">
                <Lock className="w-4 h-4" />
                <span>Pilihan Terkunci</span>
                {effectiveSelectedFiles.includes(activeLightboxPhoto.name) && (
                  <span className="px-2 py-0.5 rounded bg-yellow-400 text-neutral-950 font-bold">Tone Edit</span>
                )}
                {removalMap[activeLightboxPhoto.name] !== undefined && (
                  <span className="px-2 py-0.5 rounded bg-blue-600 text-white font-bold">Object Removal</span>
                )}
                {retouchMap[activeLightboxPhoto.name] !== undefined && (
                  <span className="px-2 py-0.5 rounded bg-purple-600 text-white font-bold">Detail Retouch</span>
                )}
              </div>
            ) : (
              <div className="max-w-lg mx-auto space-y-2">
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {booking.has_all_tone_edit ? (
                    <span className="px-3.5 py-2 rounded-xl bg-yellow-400/20 border border-yellow-400 text-yellow-300 text-xs font-bold inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" /> All Tone Edit Aktif
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => toggleTonePhoto(activeLightboxPhoto.name)}
                      className={`px-3.5 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 transition ${
                        effectiveSelectedFiles.includes(activeLightboxPhoto.name)
                          ? "bg-yellow-400 text-neutral-950"
                          : "bg-white text-neutral-950 hover:bg-neutral-200"
                      }`}
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      {effectiveSelectedFiles.includes(activeLightboxPhoto.name) ? "Tone Dipilih" : "Pilih Tone Edit"}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => toggleRemovalPhoto(activeLightboxPhoto.name)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 border transition ${
                      removalMap[activeLightboxPhoto.name] !== undefined
                        ? "bg-blue-600 border-blue-500 text-white"
                        : "bg-white/10 border-white/20 text-white hover:bg-white/20"
                    }`}
                  >
                    <Scissors className="w-3.5 h-3.5" />
                    Removal ({removalNames.length}/{maxRemovalQuota})
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleRetouchPhoto(activeLightboxPhoto.name)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 border transition ${
                      retouchMap[activeLightboxPhoto.name] !== undefined
                        ? "bg-purple-600 border-purple-500 text-white"
                        : "bg-white/10 border-white/20 text-white hover:bg-white/20"
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {maxRetouchQuota > 0
                      ? `Retouch (${retouchNames.length}/${maxRetouchQuota})`
                      : "Beli Retouch"}
                  </button>
                </div>

                {removalMap[activeLightboxPhoto.name] !== undefined && (
                  <input
                    type="text"
                    placeholder="Catatan Object Removal (misal: hapus orang di belakang kanan)..."
                    value={removalMap[activeLightboxPhoto.name]}
                    onChange={(e) =>
                      setRemovalMap((prev) => ({ ...prev, [activeLightboxPhoto.name]: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-xl bg-white/10 border border-blue-400/50 text-white placeholder:text-neutral-400 text-xs focus:outline-none focus:border-blue-400"
                  />
                )}
                {retouchMap[activeLightboxPhoto.name] !== undefined && (
                  <input
                    type="text"
                    placeholder="Catatan Detail Retouch (misal: rapikan kerah/rambut)..."
                    value={retouchMap[activeLightboxPhoto.name]}
                    onChange={(e) =>
                      setRetouchMap((prev) => ({ ...prev, [activeLightboxPhoto.name]: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-xl bg-white/10 border border-purple-400/50 text-white placeholder:text-neutral-400 text-xs focus:outline-none focus:border-purple-400"
                  />
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal Additional Services */}
      {addonModal && (
        <div className="fixed inset-0 bg-black/75 z-50 flex items-end sm:items-center justify-center sm:p-4">
          <div className="bg-white rounded-t-3xl sm:rounded-2xl max-w-lg w-full max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b flex items-center justify-between bg-neutral-950 text-white">
              <div>
                <h3 className="font-extrabold text-base flex items-center gap-2 text-yellow-400">
                  <ShoppingBag className="w-4 h-4" /> Additional Services
                </h3>
                <p className="text-[11px] text-neutral-400">Tambahan kuota &amp; layanan aktif setelah pembayaran dikonfirmasi.</p>
              </div>
              <button onClick={() => setAddonModal(false)} className="text-neutral-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 space-y-2.5 overflow-y-auto flex-1">
              {postAddons.map((a) => {
                const owned = isPostAddonOwned(a.id);
                const qty = addonCart[a.id] || 0;
                return (
                  <div
                    key={a.id}
                    className={`p-3.5 rounded-xl border transition flex items-start justify-between gap-3 ${
                      owned
                        ? "bg-green-50/60 border-green-200"
                        : qty > 0
                        ? "bg-yellow-50/60 border-neutral-950"
                        : "bg-white border-neutral-200"
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-extrabold text-neutral-950">{a.name}</p>
                      <p className="text-[11px] text-neutral-600 mt-0.5 leading-snug">{a.description}</p>
                      <p className="text-xs font-extrabold text-neutral-900 mt-1.5">
                        {formatRupiah(a.price)}
                        {a.unit !== "flat" ? ` / ${a.unit.replace("per_", "")}` : ""}
                      </p>
                    </div>

                    <div className="shrink-0 self-center">
                      {owned ? (
                        <span className="px-2.5 py-1 rounded-lg bg-green-600 text-white text-[11px] font-bold">
                          Aktif
                        </span>
                      ) : a.unit === "flat" ? (
                        <button
                          type="button"
                          onClick={() => updateAddonCart(a)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                            qty > 0 ? "bg-neutral-950 text-yellow-400" : "bg-neutral-100 text-neutral-700"
                          }`}
                        >
                          {qty > 0 ? "Dipilih" : "Tambah"}
                        </button>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => updateAddonCart(a, -1)}
                            className="w-7 h-7 rounded-lg bg-neutral-100 flex items-center justify-center"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="text-xs font-extrabold w-5 text-center">{qty}</span>
                          <button
                            type="button"
                            onClick={() => updateAddonCart(a, 1)}
                            className="w-7 h-7 rounded-lg bg-neutral-950 text-yellow-400 flex items-center justify-center"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="px-5 py-3.5 border-t bg-neutral-50 flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] text-neutral-500">Total Tambahan</p>
                <p className="text-base font-extrabold text-neutral-950">{formatRupiah(addonCartTotal)}</p>
              </div>
              <button
                type="button"
                disabled={addonCartTotal <= 0 || actionLoading}
                onClick={handleBuyAddons}
                className="px-4 py-2.5 rounded-xl bg-neutral-950 text-yellow-400 font-extrabold text-xs sm:text-sm hover:bg-neutral-800 disabled:opacity-40 flex items-center gap-1.5"
              >
                {actionLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <CreditCard className="w-4 h-4" />}
                Lanjut Pembayaran
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Reschedule / Upgrade */}
      {editModal && (
        <div className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 relative my-auto max-h-[90vh] overflow-y-auto">
            <button onClick={() => setEditModal(null)} className="absolute top-4 right-4 text-neutral-400"><X className="w-5 h-5" /></button>
            {editModal === "reschedule" ? (
              <form onSubmit={handleReschedule} className="space-y-3">
                <h3 className="font-extrabold text-lg">Reschedule Jadwal / Lokasi</h3>
                <p className="text-xs text-neutral-500">
                  Biaya reschedule <b>Rp150.000</b> (+ selisih transport/tiket jika lokasi baru lebih jauh; TMII Weekdays 45K / Weekend 55K).
                </p>
                <div className="space-y-2.5">
                  <input required type="date" value={resForm.tanggalFoto} onChange={(e) => setResForm({ ...resForm, tanggalFoto: e.target.value })} className="w-1/2 sm:w-full px-3 py-2 rounded-xl border text-sm block" />
                  <input required type="time" value={resForm.waktuFoto} onChange={(e) => setResForm({ ...resForm, waktuFoto: e.target.value })} className="w-1/2 sm:w-full px-3 py-2 rounded-xl border text-sm block" />
                </div>
                <LocationPicker
                  namaLokasi={resForm.namaLokasi}
                  lat={resForm.lat}
                  lng={resForm.lng}
                  linkGmaps={resForm.linkGmaps}
                  onChange={(patch) => setResForm((prev) => ({ ...prev, ...patch }))}
                />
                <button type="submit" disabled={actionLoading} className="w-full py-2.5 rounded-xl bg-neutral-950 text-yellow-400 font-bold text-sm">
                  {actionLoading ? "Memproses..." : "Lanjut Pembayaran Reschedule"}
                </button>
              </form>
            ) : (
              <form onSubmit={handleUpgrade} className="space-y-3">
                <h3 className="font-extrabold text-lg">Upgrade Paket</h3>
                <p className="text-xs text-neutral-500">
                  Tanpa biaya reschedule—cukup bayar selisih harga paket. Paket diperbarui setelah pembayaran dikonfirmasi.
                </p>
                <select required value={upgradePkgId} onChange={(e) => setUpgradePkgId(e.target.value)} className="w-full px-3 py-2.5 rounded-xl border text-sm">
                  <option value="">-- Pilih Paket Lebih Tinggi --</option>
                  {packages.filter((p) => p.price > booking.harga_paket).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {formatRupiah(p.price)} (+{formatRupiah(p.price - booking.harga_paket)})
                    </option>
                  ))}
                </select>
                {upgradeDiff > 0 && (
                  <p className="text-xs font-bold text-neutral-800">
                    Nominal yang dibayar sekarang: <span className="text-neutral-950">{formatRupiah(upgradeDiff)}</span>
                  </p>
                )}
                <button type="submit" disabled={actionLoading} className="w-full py-2.5 rounded-xl bg-yellow-400 text-neutral-950 font-extrabold text-sm">
                  {actionLoading ? "Memproses..." : "Lanjut Pembayaran Upgrade"}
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
            <div className="bg-neutral-50 border rounded-xl p-3 text-xs space-y-1">
              <p>• <b>Tone Edit:</b> {effectiveSelectedFiles.length} foto {booking.has_all_tone_edit ? "(All Tone Edit)" : `/ ${maxToneQuota}`}</p>
              <p>• <b>Object Removal:</b> {removalNames.length} / {maxRemovalQuota} foto</p>
              {maxRetouchQuota > 0 && <p>• <b>Detail Retouch:</b> {retouchNames.length} / {maxRetouchQuota} foto</p>}
            </div>
            <p className="text-xs text-neutral-600">
              Setelah dikirim, pilihan akan dikunci agar tim editor langsung memproses.
            </p>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setConfirmPhotoModal(false)} className="px-4 py-2 rounded-xl border text-xs font-bold">Batal</button>
              <button onClick={handleSubmitPhotos} disabled={actionLoading} className="px-4 py-2 rounded-xl bg-neutral-950 text-yellow-400 text-xs font-extrabold">
                {actionLoading ? "Mengirim..." : "Ya, Kirim Sekarang"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Pembayaran (Transfer Manual BCA / QRIS Midtrans) */}
      {qrisModal && (
        <div className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 text-center space-y-4 relative my-auto">
            <button onClick={() => setQrisModal(null)} className="absolute top-4 right-4 text-neutral-400"><X className="w-5 h-5" /></button>
            <span className="inline-block bg-yellow-400 text-neutral-950 text-xs font-extrabold px-3 py-1 rounded-full">
              {qrisModal.paymentType === "ADDON"
                ? "PEMBAYARAN ADDITIONAL SERVICES"
                : qrisModal.paymentType === "RESCHEDULE"
                ? "BIAYA RESCHEDULE"
                : qrisModal.paymentType === "UPGRADE"
                ? "BIAYA UPGRADE PAKET"
                : "PELUNASAN BOOKING"}
            </span>
            <h3 className="font-extrabold text-xl">{formatRupiah(qrisModal.amount)}</h3>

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
                      <span className="font-extrabold text-base text-neutral-950">{formatRupiah(qrisModal.amount)}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyValue(String(Math.round(qrisModal.amount || 0)), "nom")}
                      className="px-2.5 py-1.5 rounded-lg bg-yellow-400 text-neutral-950 text-[11px] font-extrabold inline-flex items-center gap-1 shrink-0"
                    >
                      {copiedField === "nom" ? <><Check className="w-3 h-3" /> Tersalin</> : <><Copy className="w-3 h-3" /> Salin</>}
                    </button>
                  </div>
                </div>

                <p className="text-xs text-neutral-600 leading-relaxed text-center">
                  Pengajuan kamu berstatus <b>Pending</b>. Setelah transfer dicek &amp; disetujui admin, <b>email konfirmasi akan dikirim</b> dan silakan <b>refresh halaman tracking</b> ini.
                </p>

                <button
                  type="button"
                  onClick={() => setQrisModal(null)}
                  className="w-full py-2.5 rounded-xl bg-neutral-950 text-yellow-400 font-extrabold text-xs"
                >
                  Saya Mengerti, Tutup
                </button>
              </div>
            ) : (
              <>
                <div className="bg-neutral-50 p-4 rounded-xl border flex justify-center">
                  {qrisModal.qrisUrl ? (
                    <img src={qrisModal.qrisUrl} alt="QRIS" className="w-56 h-56 object-contain" />
                  ) : (
                    <QRCodeSVG value={qrisModal.qrisString || ""} size={220} />
                  )}
                </div>
                <p className="text-xs text-neutral-500 flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-yellow-500" />
                  Menunggu pembayaran... data otomatis ter-update setelah lunas.
                </p>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}