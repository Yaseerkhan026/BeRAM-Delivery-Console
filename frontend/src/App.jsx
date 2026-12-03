import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, dashboardPath, useAuth } from './context/AuthContext';
import ProtectedRoute, { SessionGate } from './components/ProtectedRoute';
import LoginPage from './pages/LoginPage';
import AdminDashboard from './pages/admin/AdminDashboard';
import RiderDashboard from './pages/rider/RiderDashboard';
import './styles/auth.css';

function HomeRedirect() {
  const { user } = useAuth();
  return <Navigate to={user ? dashboardPath(user.role) : '/login'} replace />;
}

/**
 * Root application router configuration.
 */
function App() {
  return (
    <BrowserRouter>
      <AuthProvider><SessionGate><Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route element={<ProtectedRoute role="admin" />}><Route path="/admin/dashboard" element={<AdminDashboard />} /></Route>
        <Route element={<ProtectedRoute role="rider" />}><Route path="/rider/dashboard" element={<RiderDashboard />} /></Route>
        <Route path="*" element={<HomeRedirect />} />
      </Routes></SessionGate></AuthProvider>
    </BrowserRouter>
  );
}

export default App;
