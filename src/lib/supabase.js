import { createClient } from "@supabase/supabase-js";

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY
);

export const formatRupiah = (n) =>
  "Rp " + Number(n || 0).toLocaleString("id-ID");

export const buildWaLink = (phone, message = "") => {
  let n = String(phone || "").replace(/\D/g, "");
  if (n.startsWith("0")) n = "62" + n.slice(1);
  else if (n.startsWith("8")) n = "62" + n;
  return `https://wa.me/${n}${message ? `?text=${encodeURIComponent(message)}` : ""}`;
};