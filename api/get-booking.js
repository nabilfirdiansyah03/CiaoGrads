import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.VITE_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).end();

  try {
    const { code } = req.query || {};
    if (!code) {
      return res.status(400).json({ error: "Kode booking wajib diisi." });
    }

    const { data: booking, error } = await supabase
      .from("bookings")
      .select("*")
      .eq("booking_code", code)
      .single();

    if (error || !booking) {
      return res.status(404).json({ error: "Booking tidak ditemukan." });
    }

    const isCompleted = booking.booking_status === "COMPLETED";
    const safeBooking = {
      ...booking,
      gdrive_folder_url: isCompleted ? booking.gdrive_folder_url : null,
      gdrive_folder_id: isCompleted ? booking.gdrive_folder_id : null
    };

    return res.status(200).json({ booking: safeBooking });
  } catch (err) {
    console.error("get-booking error:", err);
    return res.status(500).json({ error: err.message });
  }
}