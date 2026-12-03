import { LogOut, ShieldCheck, Truck, UserRound } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export default function DashboardPlaceholder({ title }) {
  const { user, logout } = useAuth();
  return <main className="dashboard-shell"><header className="dashboard-header">
    <div className="brand"><span className="brand-icon"><Truck /></span><span>BeRAM<span className="brand-subtitle">DELIVERY CONSOLE</span></span></div>
    <button className="logout-button" onClick={logout}><LogOut size={17} /> Log out</button>
  </header><section className="dashboard-content"><p className="eyebrow">YOUR WORKSPACE</p><h1>{title}</h1>
    <p className="dashboard-greeting">Welcome back, {user.name}.</p>
    <div className="profile-card"><span className="form-icon"><UserRound /></span><div><h2>{user.name}</h2><p>{user.email}</p><span className="role-badge"><ShieldCheck size={14} />{user.role}</span></div></div>
    <p className="dashboard-note">You’re signed in. Delivery tools will be available in an upcoming milestone.</p>
  </section></main>;
}
