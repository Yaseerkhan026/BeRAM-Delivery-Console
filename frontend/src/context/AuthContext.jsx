import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { getAccessToken, setAccessToken, setUnauthorizedHandler } from '../services/api';
import { getCurrentUser, signIn } from '../services/authService';

const AuthContext = createContext(null);
export const dashboardPath = (role) => role === 'admin' ? '/admin/dashboard' : '/rider/dashboard';
const validUser = (user) => user && ['admin', 'rider'].includes(user.role);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [verificationError, setVerificationError] = useState('');
  const generation = useRef(0);
  const logout = useCallback(() => {
    generation.current += 1;
    setAccessToken(null);
    setUser(null);
    setLoading(false);
    setVerificationError('');
  }, []);
  const restoreSession = useCallback(async () => {
    const current = ++generation.current;
    setVerificationError('');
    if (!getAccessToken()) { setUser(null); setLoading(false); return; }
    setLoading(true);
    try {
      const currentUser = await getCurrentUser();
      if (current !== generation.current) return;
      if (!validUser(currentUser)) { logout(); return; }
      setUser(currentUser);
    } catch (error) {
      if (current !== generation.current) return;
      if (error.response?.status === 401) logout();
      else setVerificationError('We could not verify your session. Check your connection and try again.');
    } finally { if (current === generation.current) setLoading(false); }
  }, [logout]);
  useEffect(() => {
    setUnauthorizedHandler(logout);
    restoreSession();
    return () => { generation.current += 1; setUnauthorizedHandler(null); };
  }, [logout, restoreSession]);
  useEffect(() => {
    if (!user) return undefined;
    // Decoded expiry is only for UX; the API verifies signatures and authorization.
    let expiresAt;
    try {
      const payload = getAccessToken().split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      expiresAt = JSON.parse(atob(payload)).exp * 1000;
      if (!Number.isFinite(expiresAt)) throw new Error('Invalid expiration');
    } catch { logout(); return undefined; }
    const checkExpiry = () => { if (Date.now() >= expiresAt) logout(); };
    const timer = setTimeout(logout, Math.max(0, Math.min(expiresAt - Date.now(), 2147483647)));
    window.addEventListener('focus', checkExpiry);
    return () => { clearTimeout(timer); window.removeEventListener('focus', checkExpiry); };
  }, [user, logout]);
  async function login(email, password) {
    const current = ++generation.current;
    const result = await signIn(email, password);
    if (current !== generation.current) return;
    if (!validUser(result.user) || !result.token) throw new Error('Invalid authentication response.');
    setAccessToken(result.token);
    setVerificationError('');
    setUser(result.user);
    setLoading(false);
  }
  return <AuthContext.Provider value={{ user, loading, verificationError, login, logout, restoreSession }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth requires AuthProvider');
  return context;
}
