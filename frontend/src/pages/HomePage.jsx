import { useEffect, useState } from 'react';
import { Activity, RefreshCw, Truck } from 'lucide-react';
import { API_BASE_URL } from '../services/api.js';
import { checkBackendHealth } from '../services/healthService.js';

/**
 * Initial landing/dashboard placeholder page for the delivery console.
 */
function HomePage() {
  const [health, setHealth] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function loadHealth() {
    setLoading(true);
    setError('');
    try {
      const data = await checkBackendHealth();
      setHealth(data);
    } catch (err) {
      setHealth(null);
      setError(
        err.response?.data?.message ||
          err.message ||
          'Unable to reach backend API.'
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadHealth();
  }, []);

  return (
    <main className="console-container">
      <section className="console-card">
        <div className="console-header">
          <Truck size={28} aria-hidden="true" />
          <h1>BeRAM Delivery Management Console</h1>
        </div>
        <p className="console-subtitle">
          Frontend setup initialized with React, Vite, React Router, Axios, and
          Leaflet CSS.
        </p>

        <div className="status-panel">
          <div className="status-title">
            <Activity size={18} aria-hidden="true" />
            <span>Backend Health Check</span>
          </div>
          <p className="api-url">
            API Base URL: <code>{API_BASE_URL}</code>
          </p>

          {loading && <p className="status-info">Checking backend health...</p>}

          {!loading && health && (
            <div className="status-success">
              <p>
                Status: <strong>{health.status}</strong> ({health.service} /{' '}
                {health.environment})
              </p>
            </div>
          )}

          {!loading && error && (
            <p className="status-error">Error: {error}</p>
          )}

          <button
            type="button"
            className="refresh-btn"
            onClick={loadHealth}
            disabled={loading}
          >
            <RefreshCw size={16} aria-hidden="true" />
            <span>{loading ? 'Checking...' : 'Retest /api/health'}</span>
          </button>
        </div>
      </section>
    </main>
  );
}

export default HomePage;
