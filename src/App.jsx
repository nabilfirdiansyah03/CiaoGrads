import { BrowserRouter, Routes, Route } from "react-router-dom";
import BookingForm from "./pages/BookingForm";
import ClientTrack from "./pages/ClientTrack";
import AdminDashboard from "./pages/AdminDashboard";

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<BookingForm />} />
        <Route path="/track/:code" element={<ClientTrack />} />
        <Route path="/admin" element={<AdminDashboard />} />
      </Routes>
    </BrowserRouter>
  );
}