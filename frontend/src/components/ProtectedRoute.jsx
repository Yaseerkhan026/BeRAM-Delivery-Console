import { Navigate, Outlet } from 'react-router-dom';
import { dashboardPath, useAuth } from '../context/AuthContext';

export function SessionGate({ children }) {
  const { loading, verificationError, restoreSession, logout } = useAuth();
  if (loading) return <main className="session-screen" role="status">Verifying your session…</main>;
  if (verificationError) return <main className="session-screen"><div className="session-card">
    <h1>Let’s reconnect</h1><p role="alert">{verificationError}</p>
    <button className="primary-button" onClick={restoreSession}>Try again</button>
    <button className="text-button" onClick={logout}>Return to sign in</button>
  </div></main>;
  return children;
}

export default function ProtectedRoute({ role }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== role) return <Navigate to={dashboardPath(user.role)} replace />;
  return <Outlet />;
}
