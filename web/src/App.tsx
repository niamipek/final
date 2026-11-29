import { Route, Routes } from 'react-router-dom';
import { RequireAuth } from './auth/AuthContext';
import { AdminLayout, Layout } from './components/Layout';
import Home from './pages/Home';
import Login from './pages/Login';
import NewBooking from './pages/NewBooking';
import Checkout from './pages/Checkout';
import PaymentResult from './pages/PaymentResult';
import MyBookings from './pages/MyBookings';
import BookingDetail from './pages/BookingDetail';
import Lookup from './pages/Lookup';
import Profile from './pages/Profile';
import NotFound from './pages/NotFound';
import AdminDashboard from './pages/admin/Dashboard';
import AdminFlights from './pages/admin/Flights';
import AdminBookings from './pages/admin/Bookings';
import AdminPayments from './pages/admin/Payments';
import AdminUsers from './pages/admin/Users';
import AdminCatalog from './pages/admin/Catalog';

/**
 * 17 màn:
 *  Khách: 1 tìm chuyến, 2 đăng nhập/đăng ký/quên mật khẩu, 3 nhập hành khách, 4–5 chọn ghế + dịch vụ/voucher/thanh toán (checkout),
 *         6 kết quả thanh toán, 7 đặt chỗ của tôi, 8 chi tiết booking (vé, hủy, check-in, boarding pass, đổi chuyến),
 *         9 tra cứu PNR, 10 hồ sơ, 11 404.
 *  Admin: 12 tổng quan, 13 chuyến bay, 14 booking, 15 thanh toán & hoàn tiền, 16 người dùng, 17 danh mục.
 */
export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="login" element={<Login />} />
        <Route path="lookup" element={<Lookup />} />
        <Route path="payment/result" element={<PaymentResult />} />
        <Route path="bookings/:id" element={<BookingDetail />} />
        <Route path="book" element={<RequireAuth><NewBooking /></RequireAuth>} />
        <Route path="bookings/:id/checkout" element={<RequireAuth><Checkout /></RequireAuth>} />
        <Route path="bookings" element={<RequireAuth><MyBookings /></RequireAuth>} />
        <Route path="profile" element={<RequireAuth><Profile /></RequireAuth>} />
        <Route path="*" element={<NotFound />} />
      </Route>
      <Route path="admin" element={<RequireAuth admin><AdminLayout /></RequireAuth>}>
        <Route index element={<AdminDashboard />} />
        <Route path="flights" element={<AdminFlights />} />
        <Route path="bookings" element={<AdminBookings />} />
        <Route path="payments" element={<AdminPayments />} />
        <Route path="users" element={<AdminUsers />} />
        <Route path="catalog" element={<AdminCatalog />} />
      </Route>
    </Routes>
  );
}
