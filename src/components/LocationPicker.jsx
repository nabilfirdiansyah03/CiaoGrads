import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Search, MapPin, Loader2, ExternalLink } from "lucide-react";

// Titik default peta: Tugu Gading Serpong
const DEFAULT_CENTER = { lat: -6.2386, lng: 106.6462 };

// Shortcut lokasi populer (resolve langsung dari link Google Maps asli agar 100% akurat)
const POPULAR_PRESETS = [
  {
    label: "Plataran Senayan",
    namaLokasi: "Hutan Kota by Plataran (Senayan)",
    gmapsUrl: "https://maps.app.goo.gl/SwpmTKwm1J31ZVMU8"
  },
  {
    label: "Hotel Mulia Senayan",
    namaLokasi: "Hotel Mulia Senayan",
    gmapsUrl: "https://maps.app.goo.gl/HFQaLthuVr2sCGuw7"
  },
  {
    label: "TMII",
    namaLokasi: "Taman Mini Indonesia Indah (TMII)",
    lat: -6.30245,
    lng: 106.89516
  }
];

// Alias lokal agar kata kunci umum di Indonesia tetap ketemu
const SEARCH_ALIASES = {
  "plataran senayan": "Hutan Kota by Plataran",
  "tmii": "Taman Mini Indonesia Indah",
  "gbk": "Gelora Bung Karno Senayan",
  "umn": "Universitas Multimedia Nusantara"
};

const createCustomPin = () =>
  L.divIcon({
    className: "ciaograds-map-pin",
    html: `<div style="
      width: 28px; height: 28px; border-radius: 50% 50% 50% 0;
      background: #171717; border: 3px solid #FACC15;
      transform: rotate(-45deg); box-shadow: 0 4px 10px rgba(0,0,0,0.35);
      display: flex; align-items: center; justify-content: center;
    "><div style="width: 8px; height: 8px; border-radius: 50%; background: #FACC15;"></div></div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 28]
  });

export default function LocationPicker({
  namaLokasi,
  lat,
  lng,
  linkGmaps,
  onChange
}) {
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);

  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState([]);
  const [searchError, setSearchError] = useState("");

  // Inisialisasi peta Leaflet (OpenStreetMap — gratis permanen)
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const initLat = lat ?? DEFAULT_CENTER.lat;
    const initLng = lng ?? DEFAULT_CENTER.lng;

    const map = L.map(mapContainerRef.current, {
      center: [initLat, initLng],
      zoom: lat && lng ? 15 : 12,
      scrollWheelZoom: false
    });

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19
    }).addTo(map);

    const placeMarker = (newLat, newLng, autoLabel = null) => {
      const fixedLat = Number(newLat.toFixed(6));
      const fixedLng = Number(newLng.toFixed(6));

      if (!markerRef.current) {
        const m = L.marker([fixedLat, fixedLng], {
          draggable: true,
          icon: createCustomPin()
        }).addTo(map);

        m.on("dragend", (ev) => {
          const pos = ev.target.getLatLng();
          const dLat = Number(pos.lat.toFixed(6));
          const dLng = Number(pos.lng.toFixed(6));
          onChange({
            lat: dLat,
            lng: dLng,
            linkGmaps: `https://www.google.com/maps?q=${dLat},${dLng}`
          });
        });
        markerRef.current = m;
      } else {
        markerRef.current.setLatLng([fixedLat, fixedLng]);
      }

      onChange({
        ...(autoLabel ? { namaLokasi: autoLabel } : {}),
        lat: fixedLat,
        lng: fixedLng,
        linkGmaps: `https://www.google.com/maps?q=${fixedLat},${fixedLng}`
      });
    };

    if (lat && lng) {
      placeMarker(lat, lng);
    }

    map.on("click", (e) => {
      placeMarker(e.latlng.lat, e.latlng.lng);
    });

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, []);

  // Sinkronkan posisi pin jika lat/lng berubah dari luar
  useEffect(() => {
    if (!mapRef.current || !lat || !lng) return;
    const pos = [lat, lng];
    if (!markerRef.current) {
      const m = L.marker(pos, { draggable: true, icon: createCustomPin() }).addTo(mapRef.current);
      m.on("dragend", (ev) => {
        const p = ev.target.getLatLng();
        const dLat = Number(p.lat.toFixed(6));
        const dLng = Number(p.lng.toFixed(6));
        onChange({
          lat: dLat,
          lng: dLng,
          linkGmaps: `https://www.google.com/maps?q=${dLat},${dLng}`
        });
      });
      markerRef.current = m;
    } else {
      markerRef.current.setLatLng(pos);
    }
    mapRef.current.setView(pos, 16, { animate: true });
  }, [lat, lng]);

  // Helper resolve link Google Maps lewat backend agar akurat
  const resolveGmapsLink = async (url, fallbackName = null) => {
    setSearching(true);
    setSearchError("");
    setResults([]);
    try {
      const res = await fetch("/api/calculate-location", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ linkGmaps: url, resolveOnly: true })
      }).then((r) => r.json());

      if (res.error || !res.lat || !res.lng) {
        throw new Error(res.error || "Gagal membaca titik dari link Google Maps.");
      }

      onChange({
        ...(fallbackName ? { namaLokasi: fallbackName } : {}),
        lat: Number(res.lat.toFixed(6)),
        lng: Number(res.lng.toFixed(6)),
        linkGmaps: url
      });
    } catch (err) {
      setSearchError(err.message);
    } finally {
      setSearching(false);
    }
  };

  // Pencarian 3 lapis gratis tanpa API key (+ support paste link Google Maps langsung)
  const handleSearch = async () => {
    const rawQ = query.trim();
    if (!rawQ) return;

    // Jika user menempelkan link Google Maps langsung di kotak cari
    if (/^https?:\/\/.*(google\.com\/maps|goo\.gl\/maps|maps\.app\.goo\.gl)/i.test(rawQ)) {
      await resolveGmapsLink(rawQ);
      return;
    }

    const aliasMatch = SEARCH_ALIASES[rawQ.toLowerCase()];
    const q = aliasMatch || rawQ;

    setSearching(true);
    setSearchError("");
    setResults([]);

    try {
      let items = [];

      // 1. ArcGIS World Geocoder
      try {
        const arcgisUrl = `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?SingleLine=${encodeURIComponent(q)}&countryCode=IDN&location=${DEFAULT_CENTER.lng},${DEFAULT_CENTER.lat}&maxLocations=5&outFields=PlaceName,Place_addr&f=json`;
        const aRes = await fetch(arcgisUrl).then((r) => r.json());
        if (Array.isArray(aRes?.candidates) && aRes.candidates.length > 0) {
          items = aRes.candidates
            .filter((c) => c.location && typeof c.location.y === "number" && typeof c.location.x === "number")
            .map((c, idx) => ({
              id: `arc-${idx}`,
              title: c.attributes?.PlaceName || c.address.split(",")[0],
              subtitle: c.attributes?.Place_addr || c.address,
              lat: c.location.y,
              lng: c.location.x
            }));
        }
      } catch {}

      // 2. Fallback ke Photon (Komoot / OSM)
      if (items.length === 0) {
        try {
          const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&lat=${DEFAULT_CENTER.lat}&lon=${DEFAULT_CENTER.lng}&limit=5`;
          const pRes = await fetch(photonUrl).then((r) => r.json());
          if (Array.isArray(pRes?.features) && pRes.features.length > 0) {
            items = pRes.features.map((f, idx) => {
              const props = f.properties || {};
              const title = props.name || props.street || q;
              const sub = [props.district, props.city, props.state].filter(Boolean).join(", ");
              return {
                id: `ph-${idx}`,
                title,
                subtitle: sub,
                lat: f.geometry.coordinates[1],
                lng: f.geometry.coordinates[0]
              };
            });
          }
        } catch {}
      }

      // 3. Fallback ke Nominatim (OSM)
      if (items.length === 0) {
        try {
          const nomUrl = `https://nominatim.openstreetmap.org/search?format=json&countrycodes=id&limit=5&q=${encodeURIComponent(q)}`;
          const nRes = await fetch(nomUrl, { headers: { "Accept-Language": "id" } }).then((r) => r.json());
          if (Array.isArray(nRes) && nRes.length > 0) {
            items = nRes.map((n, idx) => ({
              id: `nom-${idx}`,
              title: n.display_name.split(",")[0],
              subtitle: n.display_name.split(",").slice(1, 4).join(",").trim(),
              lat: Number(n.lat),
              lng: Number(n.lon)
            }));
          }
        } catch {}
      }

      if (items.length === 0) {
        setSearchError("Lokasi tidak ditemukan. Coba ketik nama gedung/area sekitar, paste link Google Maps, atau klik langsung di peta.");
      } else {
        setResults(items);
      }
    } catch {
      setSearchError("Gagal mencari lokasi. Kamu tetap bisa klik langsung titik lokasi di peta.");
    } finally {
      setSearching(false);
    }
  };

  const handleSelectResult = (item) => {
    const fixedLat = Number(item.lat.toFixed(6));
    const fixedLng = Number(item.lng.toFixed(6));
    onChange({
      namaLokasi: item.title,
      lat: fixedLat,
      lng: fixedLng,
      linkGmaps: `https://www.google.com/maps?q=${fixedLat},${fixedLng}`
    });
    setResults([]);
    setQuery(item.title);
  };

  const handleSelectPreset = async (preset) => {
    setResults([]);
    setSearchError("");
    setQuery(preset.namaLokasi);

    if (preset.gmapsUrl) {
      await resolveGmapsLink(preset.gmapsUrl, preset.namaLokasi);
      return;
    }

    onChange({
      namaLokasi: preset.namaLokasi,
      lat: preset.lat,
      lng: preset.lng,
      linkGmaps: `https://www.google.com/maps?q=${preset.lat},${preset.lng}`
    });
  };

  return (
    <div className="space-y-3">
      {/* Nama Lokasi */}
      <div>
        <label className="text-xs font-semibold text-neutral-600 block mb-1">
          Nama Lokasi / Venue *
        </label>
        <input
          required
          type="text"
          placeholder="Contoh: Plataran Senayan / Hotel Mulia / TMII"
          value={namaLokasi}
          onChange={(e) => onChange({ namaLokasi: e.target.value })}
          className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 focus:border-neutral-950 focus:outline-none text-sm"
        />
      </div>

      {/* Shortcut Lokasi Populer */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-semibold text-neutral-500 mr-1">Lokasi populer:</span>
        {POPULAR_PRESETS.map((p) => (
          <button
            key={p.label}
            type="button"
            disabled={searching}
            onClick={() => handleSelectPreset(p)}
            className="px-2.5 py-1 rounded-full bg-neutral-100 hover:bg-yellow-200 text-neutral-800 text-[11px] font-bold transition disabled:opacity-50"
          >
            + {p.label}
          </button>
        ))}
      </div>

      {/* Kotak Pencarian Peta */}
      <div className="space-y-2">
        <label className="text-xs font-semibold text-neutral-600 block">
          Cari &amp; Pin Titik Lokasi di Peta *
        </label>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Cari nama tempat atau paste link Google Maps..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleSearch();
                }
              }}
              className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-neutral-300 focus:border-neutral-950 focus:outline-none text-sm"
            />
          </div>
          <button
            type="button"
            onClick={handleSearch}
            disabled={searching}
            className="px-4 py-2.5 rounded-xl bg-neutral-950 text-yellow-400 text-xs font-bold hover:bg-neutral-800 shrink-0 flex items-center gap-1.5"
          >
            {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Cari
          </button>
        </div>

        {/* Daftar Hasil Pencarian */}
        {results.length > 0 && (
          <div className="bg-white border border-neutral-200 rounded-xl divide-y shadow-sm overflow-hidden">
            {results.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectResult(item)}
                className="w-full text-left px-3.5 py-2.5 hover:bg-yellow-50 transition flex items-start gap-2.5"
              >
                <MapPin className="w-4 h-4 text-neutral-600 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-neutral-900 truncate">{item.title}</p>
                  {item.subtitle && <p className="text-[11px] text-neutral-500 truncate">{item.subtitle}</p>}
                </div>
              </button>
            ))}
          </div>
        )}

        {searchError && <p className="text-xs text-red-600">{searchError}</p>}
      </div>

      {/* Peta Interaktif */}
      <div className="rounded-xl overflow-hidden border border-neutral-300 relative z-0">
        <div ref={mapContainerRef} className="w-full h-60 sm:h-72" />
      </div>

      {/* Info Titik Pin */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-500">
        <span>
          {lat && lng
            ? `Pin terpilih: ${lat}, ${lng} (bisa klik peta / geser pin untuk ubah)`
            : "Cari lokasi di atas atau klik langsung pada peta untuk menaruh pin."}
        </span>
        {linkGmaps && (
          <a
            href={linkGmaps}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-bold text-neutral-800 hover:underline"
          >
            <ExternalLink className="w-3 h-3" /> Cek di Google Maps
          </a>
        )}
      </div>
    </div>
  );
}