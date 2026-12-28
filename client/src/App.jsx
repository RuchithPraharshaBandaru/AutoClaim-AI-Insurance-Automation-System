import { useState, useEffect } from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import axios from 'axios';
import Navbar from './components/Navbar';
import SubmitClaim from './pages/SubmitClaim';
import Dashboard from './pages/Dashboard';
import PolicyView from './pages/PolicyView';
import PolicyChatbot from './components/PolicyChatbot';

const API = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

function App() {
  const [lastClaimResult, setLastClaimResult] = useState(null);
  const [backendReady, setBackendReady] = useState(false);
  const [attempts, setAttempts] = useState(1);
  const [homeResetKey, setHomeResetKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let timer = null;

    const checkHealth = async () => {
      try {
        const res = await axios.get(`${API}/health`, { timeout: 3000 });
        if (!cancelled && res.data?.status === 'ok') {
          setBackendReady(true);
          return;
        }
      } catch (err) {
        // Backend still starting or waking up
      }

      if (!cancelled) {
        setAttempts((prev) => prev + 1);
        timer = setTimeout(checkHealth, 2000);
      }
    };

    checkHealth();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (!backendReady) {
    return (
      <div
        className="app-wrapper"
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '1.5rem',
        }}
      >
        <div
          className="card"
          style={{
            maxWidth: '440px',
            width: '100%',
            textAlign: 'center',
            padding: '2.5rem 2rem',
          }}
        >
          <div
            className="spinner"
            style={{ width: 42, height: 42, margin: '0 auto 1.25rem' }}
          />
          <h2 style={{ fontSize: '1.15rem', fontWeight: 600, marginBottom: '0.5rem' }}>
            Waiting for backend to connect...
          </h2>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', lineHeight: 1.5, marginBottom: '1rem' }}>
            Checking API &amp; database health. This may take a few seconds if the server is waking up.
          </p>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '1.25rem' }}>
            Connection attempt #{attempts}
          </div>
          <button
            className="btn btn-sm btn-secondary"
            onClick={() => setBackendReady(true)}
          >
            Continue anyway
          </button>
        </div>
      </div>
    );
  }

  return (
    <BrowserRouter>
      <div className="app-wrapper">
        <Navbar onLogoClick={() => setHomeResetKey((k) => k + 1)} />
        <Routes>
          <Route path="/" element={<SubmitClaim onClaimResult={setLastClaimResult} resetSignal={homeResetKey} />} />
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/policy" element={<PolicyView />} />
        </Routes>
        <PolicyChatbot claimContext={lastClaimResult} />
      </div>
    </BrowserRouter>
  );
}

export default App;
