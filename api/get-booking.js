import { createClient } from "@supabase/supabase-js";

const supabase = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).end();
  const { code } = req.query;
  if (!code) return res.status(400).json({ error: "Kode booking wajib diisi" });

  const { data: booking, error } = await supabase
    .from("bookings")
    .select("*")
    .eq("booking_code", code)
    .single();

  if (error || !booking) return res.status(404).json({ error: "Data booking tidak ditemukan" });

  // Sembunyikan link folder GDrive sebelum status COMPLETED agar klien wajib pilih lewat web
  if (booking.booking_status !== "COMPLETED") {
    booking.gdrive_folder_url = null;
  }

  return res.status(200).json({ booking });
}