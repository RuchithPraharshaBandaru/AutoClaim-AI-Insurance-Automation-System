import { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import ClaimForm from '../components/ClaimForm';
import ClaimResult from '../components/ClaimResult';
import DocumentUpload from '../components/DocumentUpload';

const API = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

export default function SubmitClaim({ onClaimResult, resetSignal = 0 }) {
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const resultRef = useRef(null);

  // Scroll to result when it's generated
  useEffect(() => {
    if (result && resultRef.current) {
      resultRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [result]);
  const [extracting, setExtracting] = useState(false);
  const [error, setError] = useState('');
  const [files, setFiles] = useState([]);
  const [prefillData, setPrefillData] = useState(null);
  const [extractionMessage, setExtractionMessage] = useState('');
  const [extractionWarnings, setExtractionWarnings] = useState([]);
  const [entryMode, setEntryMode] = useState(null);
  const [expandedBill, setExpandedBill] = useState(null);

  const resetClaimFlow = (nextMode = null) => {
    setEntryMode(nextMode);
    setFiles([]);
    setPrefillData(null);
    setResult(null);
    setError('');
    setExtractionMessage('');
    setExtractionWarnings([]);
  };

  // Reset to starting screen when top-left logo is clicked
  useEffect(() => {
    if (resetSignal > 0) {
      resetClaimFlow(null);
    }
  }, [resetSignal]);



  // Auto-extract when files are uploaded
  useEffect(() => {
    if (files.length > 0) {
      extractFromDocuments(files);
    }
  }, [files]);

  // Send uploaded files to backend for AI extraction → auto-fill
  const extractFromDocuments = async (uploadedFiles) => {
    setExtracting(true);
    setExtractionMessage('');
    setExtractionWarnings([]);
    setError('');
    setResult(null); // Clear previous results
    setPrefillData(null); // Clear previous form data

    try {
      const formData = new FormData();
      uploadedFiles.forEach(f => formData.append('files', f));

      const res = await axios.post(`${API}/claims/extract`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      if (res.data.success && res.data.formData) {
        setPrefillData(res.data.formData);
        setExtractionMessage(res.data.message);
        setExtractionWarnings(res.data.formData.warnings || []);
      }
    } catch (err) {
      const msg = err.response?.data?.error || err.message;
      setError(`AI extraction failed: ${msg}. You can fill the form manually.`);
    } finally {
      setExtracting(false);
    }
  };

  const handleSubmit = async (claimData) => {
    setLoading(true);
    setError('');
    setResult(null);

    try {
      const response = await axios.post(`${API}/claims`, claimData);
      setResult(response.data.claim);
      if (onClaimResult) onClaimResult(response.data.claim);
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Failed to submit claim');
    } finally {
      setLoading(false);
    }
  };



  return (
    <div className="page">
      <div className="page-header" style={{ textAlign: 'center' }}>
        <h1 className="page-title">Submit OPD Claim</h1>
        <p className="page-description">
          Upload your medical documents and let AI fill the form, or enter details manually.
        </p>
      </div>



      {/* Error Display */}
      {error && (
        <div style={{
          padding: '1rem',
          background: 'var(--status-rejected-bg)',
          border: '1px solid rgba(239,68,68,0.3)',
          borderRadius: 'var(--radius-sm)',
          color: 'var(--status-rejected)',
          marginBottom: '1.5rem',
          fontSize: '0.875rem',
        }}>
          ❌ {error}
        </div>
      )}

      {!entryMode && (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1.5rem', marginTop: '3rem' }}>
          <h2 style={{ fontSize: '1.25rem', fontWeight: 600, color: 'var(--text-primary)' }}>How would you like to submit your claim?</h2>
          <div style={{ display: 'flex', gap: '1.5rem' }}>
            <button
              className="btn btn-primary"
              style={{ padding: '1rem 2rem', fontSize: '1rem' }}
              onClick={() => setEntryMode('upload')}
            >
              📄 Upload Document (AI Auto-fill)
            </button>
            <button
              className="btn btn-secondary"
              style={{ padding: '1rem 2rem', fontSize: '1rem' }}
              onClick={() => setEntryMode('manual')}
            >
              Fill Manually
            </button>
          </div>

          {/* Demo Bills Section */}
          <div style={{ marginTop: '2.5rem', width: '100%', maxWidth: '800px' }}>
            <div style={{ textAlign: 'center', marginBottom: '1.25rem' }}>
              <h3 style={{ fontSize: '1rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.3rem' }}>
                No documents? Try a demo bill
              </h3>
              <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                Click a bill to preview it, then hit "Try This" to run the AI adjudication engine on it.
              </p>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '1rem' }}>
              {[
                { src: '/demo-bills/bill-1.jpeg', label: 'Diabetes Consultation', hospital: 'Gujarat Endocrine Clinic', amount: '3,000' },
                { src: '/demo-bills/bill-2.jpeg', label: 'Ayurvedic Treatment', hospital: 'Kerala Ayurvedic Healing', amount: '4,000' },
                { src: '/demo-bills/bill-3.jpeg', label: 'Gastro Emergency', hospital: 'Delhi Gastro Clinic', amount: '7,500' },
              ].map((bill, i) => (
                <div key={i} style={{
                  background: 'var(--bg-secondary)',
                  border: '1px solid var(--border-color)',
                  borderRadius: 'var(--radius-sm)',
                  overflow: 'hidden',
                  transition: 'border-color 0.2s, box-shadow 0.2s',
                }}>
                  {/* Thumbnail */}
                  <div
                    onClick={() => setExpandedBill(i)}
                    style={{
                      cursor: 'pointer',
                      position: 'relative',
                      height: '140px',
                      overflow: 'hidden',
                    }}
                  >
                    <img
                      src={bill.src}
                      alt={bill.label}
                      style={{ width: '100%', height: '100%', display: 'block', objectFit: 'cover', objectPosition: 'top' }}
                    />
                    <div style={{
                      position: 'absolute',
                      bottom: 0,
                      left: 0,
                      right: 0,
                      height: '40px',
                      background: 'linear-gradient(transparent, var(--bg-secondary))',
                    }} />
                    <div style={{
                      position: 'absolute',
                      top: '50%',
                      left: '50%',
                      transform: 'translate(-50%, -50%)',
                      background: 'rgba(0,0,0,0.5)',
                      color: 'white',
                      padding: '0.3rem 0.7rem',
                      borderRadius: '999px',
                      fontSize: '0.7rem',
                      fontWeight: 600,
                      opacity: 0,
                      transition: 'opacity 0.2s',
                      pointerEvents: 'none',
                    }} className="preview-hint">
                      Click to preview
                    </div>
                  </div>

                  {/* Info + Try Button */}
                  <div style={{ padding: '0.75rem' }}>
                    <div style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '0.2rem' }}>
                      {bill.label}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginBottom: '0.6rem' }}>
                      {bill.hospital} &middot; Rs.{bill.amount}
                    </div>
                    <button
                      className="btn btn-primary btn-sm"
                      style={{ width: '100%', fontSize: '0.78rem', padding: '0.45rem' }}
                      onClick={async () => {
                        const res = await fetch(bill.src);
                        const blob = await res.blob();
                        const file = new File([blob], `demo-bill-${i + 1}.jpeg`, { type: 'image/jpeg' });
                        setEntryMode('upload');
                        setFiles([file]);
                      }}
                    >
                      Try This
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Fullscreen Lightbox Modal */}
          {expandedBill !== null && (
            <div
              onClick={() => setExpandedBill(null)}
              style={{
                position: 'fixed',
                inset: 0,
                background: 'rgba(0, 0, 0, 0.85)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 2000,
                backdropFilter: 'blur(8px)',
                cursor: 'pointer',
                animation: 'fadeIn 0.2s ease',
              }}
            >
              <button
                onClick={(e) => { e.stopPropagation(); setExpandedBill(null); }}
                style={{
                  position: 'absolute',
                  top: '1.5rem',
                  right: '1.5rem',
                  background: 'rgba(255,255,255,0.15)',
                  border: 'none',
                  color: 'white',
                  fontSize: '1.5rem',
                  width: '44px',
                  height: '44px',
                  borderRadius: '50%',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  transition: 'background 0.2s',
                }}
              >
                ✕
              </button>
              <img
                src={['/demo-bills/bill-1.jpeg', '/demo-bills/bill-2.jpeg', '/demo-bills/bill-3.jpeg'][expandedBill]}
                alt="Bill preview"
                onClick={(e) => e.stopPropagation()}
                style={{
                  maxWidth: '90vw',
                  maxHeight: '90vh',
                  borderRadius: 'var(--radius-lg)',
                  boxShadow: '0 20px 60px rgba(0,0,0,0.5)',
                  cursor: 'default',
                }}
              />
            </div>
          )}
        </div>
      )}

      {entryMode && (
        <div style={{ display: 'grid', gridTemplateColumns: result ? '1fr 1fr' : '1fr', gap: '1.5rem' }}>
          {/* Claim Form */}
          <div className="card">
            <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <span className="card-title">Claim Details</span>
                {prefillData && (
                  <span style={{
                    fontSize: '0.72rem',
                    color: 'var(--accent-teal)',
                    background: 'rgba(20,184,166,0.1)',
                    padding: '0.2rem 0.6rem',
                    borderRadius: '999px',
                    fontWeight: 600,
                    marginLeft: '0.5rem'
                  }}>
                    AI Auto-filled
                  </span>
                )}
              </div>
              <button
                className="btn btn-sm btn-secondary"
                onClick={() => {
                  setEntryMode(null);
                  setFiles([]);
                  setPrefillData(null);
                  setResult(null);
                  setError('');
                }}
              >
                ← Change Mode
              </button>
            </div>

            {/* Document Upload with extraction */}
            {entryMode === 'upload' && (
              <div style={{ marginBottom: '1.5rem' }}>
                <div className="section-title">Upload Documents — AI will auto-fill the form</div>
                <DocumentUpload files={files} setFiles={setFiles} />

                {/* Extraction Loading State */}
                {extracting && (
                  <div style={{
                    marginTop: '1rem',
                    padding: '1.25rem',
                    background: 'rgba(20, 184, 166, 0.06)',
                    border: '1px solid rgba(20, 184, 166, 0.2)',
                    borderRadius: 'var(--radius-sm)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '1rem',
                  }}>
                    <div className="spinner" style={{ width: 24, height: 24, flexShrink: 0 }}></div>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: '0.9rem', color: 'var(--accent-teal)' }}>
                        Extracting details...
                      </div>
                    </div>
                  </div>
                )}

                {/* Extraction Success Message */}
                {extractionMessage && !extracting && (
                  <div style={{
                    marginTop: '1rem',
                    padding: '0.75rem 1rem',
                    background: 'rgba(16, 185, 129, 0.08)',
                    border: '1px solid rgba(16, 185, 129, 0.2)',
                    borderRadius: 'var(--radius-sm)',
                    fontSize: '0.82rem',
                    color: 'var(--status-approved)',
                  }}>
                    ✅ {extractionMessage}
                    <span style={{ display: 'block', marginTop: '0.3rem', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      Fields highlighted in teal were auto-filled. Review and correct if needed.
                    </span>
                  </div>
                )}

                {/* Extraction Warnings */}
                {extractionWarnings.length > 0 && (
                  <div style={{
                    marginTop: '0.5rem',
                    padding: '0.6rem 0.9rem',
                    background: 'rgba(245, 158, 11, 0.08)',
                    border: '1px solid rgba(245, 158, 11, 0.2)',
                    borderRadius: 'var(--radius-sm)',
                    fontSize: '0.78rem',
                    color: 'var(--status-partial)',
                  }}>
                    ⚠️ Warnings:
                    {extractionWarnings.map((w, i) => (
                      <div key={i} style={{ marginTop: '0.15rem', marginLeft: '1rem' }}>• {w}</div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {(entryMode === 'manual' || (entryMode === 'upload' && (files.length > 0 || prefillData))) && (
              <ClaimForm onSubmit={handleSubmit} loading={loading} prefillData={prefillData} />
            )}
          </div>

          {/* Result */}
          {result && (
            <div className="fade-in" ref={resultRef} style={{ scrollMarginTop: '100px' }}>
              <div style={{ display: 'flex', gap: '0.75rem', marginBottom: '1rem' }}>
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => resetClaimFlow('upload')}
                >
                  + New Document
                </button>
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={() => resetClaimFlow(null)}
                >
                  Start Over
                </button>
              </div>
              <ClaimResult result={result} />
            </div>
          )}
        </div>
      )}

      {/* Loading Overlay */}
      {loading && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(10, 14, 26, 0.7)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          backdropFilter: 'blur(4px)',
        }}>
          <div className="loading-overlay" style={{ background: 'var(--bg-secondary)', borderRadius: 'var(--radius-lg)', padding: '2.5rem', boxShadow: 'var(--shadow-lg)' }}>
            <div className="spinner" style={{ width: 48, height: 48 }}></div>
            <div className="loading-text">Running adjudication engine...</div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.5rem' }}>
              Checking eligibility • Validating documents • Verifying coverage • AI fraud scan
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
