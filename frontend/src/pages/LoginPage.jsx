import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail, MapPin, PackageCheck, ShieldCheck, Truck } from 'lucide-react';
import { dashboardPath, useAuth } from '../context/AuthContext';

export default function LoginPage() {
  const { user, login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (user) return <Navigate to={dashboardPath(user.role)} replace />;
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setError('');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || !password) {
      setError('Enter a valid email address and your password.'); return;
    }
    if (new TextEncoder().encode(password).length > 72) { setError('Password must not exceed 72 UTF-8 bytes.'); return; }
    setBusy(true);
    try { await login(email, password); }
    catch (failure) {
      const status = failure.response?.status;
      setError(status === 401 ? 'Invalid email or password.' : status === 429
        ? 'Too many sign-in attempts. Please try again later.' : 'Unable to sign in right now. Please try again.');
      setPassword('');
    } finally { setBusy(false); }
  }
  return <main className="login-shell">
    <section className="brand-panel" aria-label="BeRAM Delivery Management Console">
      <a className="brand" href="/login"><span className="brand-icon"><Truck size={25} /></span><span>BeRAM<span className="brand-subtitle">DELIVERY CONSOLE</span></span></a>
      <div className="brand-story"><span className="eyebrow">CONNECTED OPERATIONS</span>
        <h1>Every delivery.<br />One connected team.</h1>
        <p>A dedicated workspace for the people who keep deliveries moving.</p>
        <div className="delivery-visual" aria-hidden="true">
          <div className="route-line" /><span className="route-stop start"><PackageCheck /></span><span className="route-stop end"><MapPin /></span>
          <div className="route-truck"><Truck size={40} /></div>
          <span className="route-label start-label">Dispatch</span><span className="route-label end-label">Destination</span>
        </div>
      </div>
      <p className="brand-footer"><ShieldCheck size={17} /> A workspace for your authorized team</p>
    </section>
    <section className="login-panel"><div className="login-content">
      <span className="form-icon"><LockKeyhole size={23} /></span>
      <p className="eyebrow">WELCOME TO BeRAM</p><h2>Sign in to your workspace</h2>
      <p className="form-subtitle">Use your team account to get started.</p>
      <form onSubmit={submit} noValidate aria-busy={busy}>
        <label htmlFor="email">Email address</label>
        <div className="input-wrap"><Mail size={18} aria-hidden="true" /><input id="email" name="email" type="email" autoComplete="username" maxLength={191} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" required disabled={busy} aria-describedby={error ? 'login-error' : undefined} /></div>
        <label htmlFor="password">Password</label>
        <div className="input-wrap"><LockKeyhole size={18} aria-hidden="true" /><input id="password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter your password" required disabled={busy} aria-describedby={error ? 'login-error' : undefined} />
          <button type="button" className="password-toggle" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={19} /> : <Eye size={19} />}</button>
        </div>
        {error && <p id="login-error" className="form-error" role="alert">{error}</p>}
        <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}<ArrowRight size={18} aria-hidden="true" /></button>
      </form>
      <p className="access-note"><ShieldCheck size={16} /> Access is assigned by your administrator.</p>
    </div><p className="login-footer">BeRAM Delivery Management Console</p></section>
  </main>;
}
