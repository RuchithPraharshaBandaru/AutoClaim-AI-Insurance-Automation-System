import { useState, useEffect } from 'react';
import axios from 'axios';
import {
  PieChart, Pie, Cell,
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer,
  AreaChart, Area
} from 'recharts';

const API = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

export default function Dashboard() {
  const [claims, setClaims] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('');
  const [selectedClaim, setSelectedClaim] = useState(null);
  const [stats, setStats] = useState({ total: 0, approved: 0, rejected: 0, partial: 0, review: 0 });
  const [analytics, setAnalytics] = useState(null);
  const [reviewerName, setReviewerName] = useState('Claims Specialist');
  const [agentLoadingId, setAgentLoadingId] = useState(null);
  const [humanLoadingId, setHumanLoadingId] = useState(null);

  const handleRunAgentReview = async (claimId) => {
    setAgentLoadingId(claimId);
    try {
      const res = await axios.post(`${API}/claims/${claimId}/agent-review`);
      if (res.data.claim) {
        setSelectedClaim(res.data.claim);
        fetchClaims();
      }
    } catch (err) {
      alert(`Agent review failed: ${err.response?.data?.error || err.message}`);
    } finally {
      setAgentLoadingId(null);
    }
  };

  const handleHumanDecision = async (claimId, decision) => {
    if (!reviewerName.trim()) {
      alert('Please enter your reviewer name.');
      return;
    }
    setHumanLoadingId(claimId);
    try {
      const res = await axios.post(`${API}/claims/${claimId}/human-review`, {
        decision,
        reviewedBy: reviewerName.trim(),
      });
      if (res.data.claim) {
        setSelectedClaim(res.data.claim);
        fetchClaims();
      }
    } catch (err) {
      alert(`Human review failed: ${err.response?.data?.error || err.message}`);
    } finally {
      setHumanLoadingId(null);
    }
  };

  useEffect(() => {
    fetchClaims();
  }, [filter]);

  const fetchClaims = async () => {
    setLoading(true);
    try {
      const params = filter ? { status: filter } : {};
      const res = await axios.get(`${API}/claims`, { params });
      setClaims(res.data.claims || []);

      // Calculate stats from all claims
      const allRes = await axios.get(`${API}/claims`, { params: { limit: 1000 } });
      const all = allRes.data.claims || [];
      setStats({
        total: all.length,
        approved: all.filter(c => c.decision === 'APPROVED').length,
        rejected: all.filter(c => c.decision === 'REJECTED').length,
        partial: all.filter(c => c.decision === 'PARTIAL').length,
        review: all.filter(c => c.decision === 'MANUAL_REVIEW').length,
      });

      // Calculate Analytics
      const monthlyDataMap = {};
      const diseaseCountMap = {};
      const hospitalCountMap = {};
      const fraudCountMap = {};
      let totalAmount = 0;

      all.forEach(c => {
        totalAmount += (c.claimAmount || 0);

        // Month
        const dateObj = new Date(c.treatmentDate);
        if (!isNaN(dateObj)) {
          const month = dateObj.toLocaleDateString('en-IN', { month: 'short' });
          monthlyDataMap[month] = (monthlyDataMap[month] || 0) + 1;
        }

        // Disease
        const diagnosis = c.documents?.prescription?.diagnosis || 'Unknown';
        if (diagnosis !== 'Unknown') {
          let norm = diagnosis.toLowerCase().trim();
          if (norm.includes('fever')) norm = 'Fever';
          else if (norm.includes('diabet')) norm = 'Diabetes';
          else if (norm.includes('hyperten') || norm.includes('bp')) norm = 'Hypertension';
          else if (norm.includes('joint') || norm.includes('arthritis')) norm = 'Arthritis';
          else if (norm.includes('gastro')) norm = 'Gastroenteritis';
          else norm = norm.charAt(0).toUpperCase() + norm.slice(1);
          
          diseaseCountMap[norm] = (diseaseCountMap[norm] || 0) + 1;
        }

        // Hospital
        const hospital = c.hospital || 'Unknown';
        if (hospital !== 'Unknown') {
          let hospNorm = hospital.replace(' Clinic', '').replace(' Hospital', '');
          hospitalCountMap[hospNorm] = (hospitalCountMap[hospNorm] || 0) + 1;
        }

        // Fraud
        if (c.flags && c.flags.length > 0) {
          c.flags.forEach(f => {
            let fType = 'Other';
            const flagLow = f.toLowerCase();
            if (flagLow.includes('overpriced')) fType = 'Overpriced';
            else if (flagLow.includes('mismatch')) fType = 'Data Mismatch';
            else if (flagLow.includes('pattern') || flagLow.includes('multiple')) fType = 'Suspicious Pattern';
            fraudCountMap[fType] = (fraudCountMap[fType] || 0) + 1;
          });
        }
      });

      // Sort chronological months: map to number then sort
      const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const monthlyData = Object.entries(monthlyDataMap)
        .sort((a,b) => monthNames.indexOf(a[0]) - monthNames.indexOf(b[0]))
        .map(([month, count]) => ({ month, count }));

      const topDiseases = Object.entries(diseaseCountMap).sort((a,b) => b[1] - a[1]).slice(0, 3).map(e => e[0]);
      const hospitalData = Object.entries(hospitalCountMap).sort((a,b) => b[1] - a[1]).slice(0, 4).map(([name, count]) => ({ name, count }));
      const fraudData = Object.entries(fraudCountMap).map(([name, value]) => ({ name, value }));

      const averageClaim = all.length > 0 ? Math.round(totalAmount / all.length) : 0;

      setAnalytics({
        monthlyData,
        topDiseases,
        hospitalData,
        fraudData,
        averageClaim
      });
    } catch (err) {
      console.error('Failed to fetch claims:', err);
    } finally {
      setLoading(false);
    }
  };

  const getStatusClass = (d) => d?.toLowerCase().replace(' ', '_') || 'pending';
  const getStatusEmoji = (d) => {
    switch (d) {
      case 'APPROVED': return '✅';
      case 'REJECTED': return '❌';
      case 'PARTIAL': return '⚠️';
      case 'MANUAL_REVIEW': return '🔍';
      default: return '⏳';
    }
  };

  const formatDate = (d) => {
    if (!d) return '—';
    return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  };

  return (
    <div className="page">
      <div className="page-header">
        <h1 className="page-title">Claims Dashboard</h1>
        <p className="page-description">View and track all submitted claims and their adjudication results.</p>
      </div>

      {/* Stats Row */}
      <div className="stats-row">
        <div className="stat-card">
          <div className="stat-label">Total Claims</div>
          <div className="stat-value" style={{ color: 'var(--text-primary)' }}>{stats.total}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Approved</div>
          <div className="stat-value" style={{ color: 'var(--status-approved)' }}>{stats.approved}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Rejected</div>
          <div className="stat-value" style={{ color: 'var(--status-rejected)' }}>{stats.rejected}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Partial</div>
          <div className="stat-value" style={{ color: 'var(--status-partial)' }}>{stats.partial}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Manual Review</div>
          <div className="stat-value" style={{ color: 'var(--status-review)' }}>{stats.review}</div>
        </div>
      </div>

      {/* Analytics Dashboard Grid */}
      {analytics && stats.total > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(400px, 1fr))', gap: '1.5rem', marginBottom: '2rem' }}>
          
          {/* Claims by Month */}
          <div className="card" style={{ padding: '1.5rem' }}>
            <h3 style={{ fontSize: '1rem', marginBottom: '1.5rem', color: 'var(--text-primary)' }}>Claims Over Time</h3>
            <div style={{ height: '220px' }}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={analytics.monthlyData} margin={{ top: 5, right: 0, left: -20, bottom: 0 }}>
                  <defs>
                    <linearGradient id="colorCount" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="var(--accent-teal)" stopOpacity={0.3}/>
                      <stop offset="95%" stopColor="var(--accent-teal)" stopOpacity={0}/>
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="month" stroke="var(--text-muted)" fontSize={12} tickLine={false} axisLine={false} />
                  <YAxis stroke="var(--text-muted)" fontSize={12} tickLine={false} axisLine={false} />
                  <Tooltip 
                    contentStyle={{ backgroundColor: 'var(--bg-tertiary)', border: '1px solid var(--border-color)', borderRadius: '8px' }}
                    itemStyle={{ color: 'var(--accent-teal)' }}
                  />
                  <Area type="monotone" dataKey="count" stroke="var(--accent-teal)" fillOpacity={1} fill="url(#colorCount)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Quick Insights */}
          <div className="card" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
              <div style={{ background: 'var(--bg-tertiary)', padding: '1rem', borderRadius: 'var(--radius-sm)' }}>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '0.5rem' }}>Average Claim</div>
                <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--text-primary)' }}>₹{analytics.averageClaim.toLocaleString()}</div>
              </div>
              <div style={{ background: 'var(--bg-tertiary)', padding: '1rem', borderRadius: 'var(--radius-sm)' }}>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '0.5rem' }}>Approval Rate</div>
                <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--status-approved)' }}>
                  {Math.round((stats.approved / stats.total) * 100)}%
                </div>
                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
                  {Math.round((stats.rejected / stats.total) * 100)}% Rejected &middot; {Math.round((stats.review / stats.total) * 100)}% Manual
                </div>
              </div>
            </div>
            
            <div>
              <h3 style={{ fontSize: '0.9rem', marginBottom: '0.8rem', color: 'var(--text-primary)' }}>Top Diagnoses</h3>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                {analytics.topDiseases.map((d, i) => (
                  <span key={i} style={{ 
                    padding: '0.3rem 0.8rem', 
                    background: 'rgba(20, 184, 166, 0.1)', 
                    color: 'var(--accent-teal-light)', 
                    borderRadius: '999px',
                    fontSize: '0.8rem',
                    fontWeight: 500
                  }}>
                    {d}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Fraud Distribution */}
          <div className="card" style={{ padding: '1.5rem' }}>
            <h3 style={{ fontSize: '1rem', marginBottom: '1rem', color: 'var(--text-primary)' }}>Fraud Flags Distribution</h3>
            <div style={{ height: '220px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {analytics.fraudData.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={analytics.fraudData}
                      cx="50%"
                      cy="50%"
                      innerRadius={60}
                      outerRadius={80}
                      paddingAngle={5}
                      dataKey="value"
                      stroke="none"
                    >
                      {analytics.fraudData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={['#ef4444', '#f59e0b', '#8b5cf6', '#3b82f6'][index % 4]} />
                      ))}
                    </Pie>
                    <Tooltip 
                      contentStyle={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '8px' }}
                      itemStyle={{ color: 'var(--text-primary)' }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              ) : (
                <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>No fraud flags detected yet</div>
              )}
            </div>
          </div>

          {/* Hospital Distribution */}
          <div className="card" style={{ padding: '1.5rem' }}>
            <h3 style={{ fontSize: '1rem', marginBottom: '1.5rem', color: 'var(--text-primary)' }}>Top Hospitals by Volume</h3>
            <div style={{ height: '220px' }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.hospitalData} layout="vertical" margin={{ top: 0, right: 0, left: 30, bottom: 0 }}>
                  <XAxis type="number" hide />
                  <YAxis dataKey="name" type="category" axisLine={false} tickLine={false} tick={{ fill: 'var(--text-muted)', fontSize: 11 }} />
                  <Tooltip 
                    contentStyle={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '8px' }}
                    cursor={{ fill: 'rgba(56, 189, 122, 0.08)' }}
                  />
                  <Bar dataKey="count" fill="var(--accent-teal)" radius={[0, 4, 4, 0]} barSize={20} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

        </div>
      )}

      {/* Filter Bar */}
      <div className="filter-bar">
        {['', 'APPROVED', 'REJECTED', 'PARTIAL', 'MANUAL_REVIEW'].map(f => (
          <button
            key={f}
            className={`filter-btn ${filter === f ? 'active' : ''}`}
            onClick={() => setFilter(f)}
          >
            {f || 'All'}
          </button>
        ))}
      </div>

      {/* Claims List */}
      {loading ? (
        <div className="loading-overlay">
          <div className="spinner"></div>
          <div className="loading-text">Loading claims...</div>
        </div>
      ) : claims.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon">📭</div>
          <div className="empty-state-title">No claims found</div>
          <div className="empty-state-text">
            {filter ? 'No claims match this filter.' : 'Submit your first claim to get started!'}
          </div>
        </div>
      ) : (
        <div className="claims-grid">
          {claims.map(claim => (
            <div
              key={claim._id}
              className="claim-row"
              onClick={() => setSelectedClaim(selectedClaim?._id === claim._id ? null : claim)}
            >
              <div className="claim-row-id">{claim.claimId}</div>
              <div>
                <div className="claim-row-name">{claim.memberName}</div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
                  {claim.documents?.prescription?.diagnosis || '—'}
                </div>
              </div>
              <div className="claim-row-amount" style={{ color: 'var(--text-primary)' }}>
                ₹{claim.claimAmount?.toLocaleString()}
              </div>
              <div className="claim-row-date">{formatDate(claim.treatmentDate)}</div>
              <div>
                <span className={`status-badge ${getStatusClass(claim.decision)}`}>
                  {getStatusEmoji(claim.decision)} {claim.decision}
                </span>
              </div>

              {/* Expanded Details */}
              {selectedClaim?._id === claim._id && (
                <div
                  style={{ gridColumn: '1 / -1', marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid var(--border-color)' }}
                  className="fade-in"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
                    <div>
                      <div className="result-section-title">Approved Amount</div>
                      <div style={{ fontSize: '1.1rem', fontWeight: 700, color: 'var(--accent-teal-light)' }}>
                        ₹{claim.approvedAmount?.toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className="result-section-title">Confidence</div>
                      <div style={{ fontSize: '1.1rem', fontWeight: 700 }}>
                        {Math.round((claim.confidenceScore || 0) * 100)}%
                      </div>
                      <div className="confidence-bar" style={{ width: '100px' }}>
                        <div
                          className={`confidence-fill ${claim.confidenceScore >= 0.9 ? 'high' : claim.confidenceScore >= 0.7 ? 'medium' : 'low'}`}
                          style={{ width: `${(claim.confidenceScore || 0) * 100}%` }}
                        />
                      </div>
                    </div>
                    <div>
                      <div className="result-section-title">Doctor</div>
                      <div style={{ fontSize: '0.85rem' }}>
                        {claim.documents?.prescription?.doctorName || '—'}
                      </div>
                    </div>
                  </div>

                  {claim.rejectionReasons?.length > 0 && (
                    <div style={{ marginBottom: '0.75rem' }}>
                      <div className="result-section-title">Rejection Reasons</div>
                      {claim.rejectionReasons.map((r, i) => (
                        <span key={i} className="exclusion-tag" style={{ marginRight: '0.3rem' }}>{r}</span>
                      ))}
                    </div>
                  )}

                  {claim.notes && (
                    <div className="result-notes" style={{ marginTop: '0.5rem' }}>
                      {claim.notes}
                    </div>
                  )}

                  {claim.nextSteps && (
                    <div className="result-notes" style={{ marginTop: '0.5rem', background: 'rgba(20,184,166,0.05)', borderLeft: '3px solid var(--accent-teal)' }}>
                      <strong style={{ color: 'var(--accent-teal)' }}>Next Steps: </strong>
                      {claim.nextSteps}
                    </div>
                  )}

                  {/* Observability: Per-claim LLM Calls */}
                  {claim.llmMetrics && claim.llmMetrics.length > 0 && (
                    <div style={{ marginTop: '0.9rem', padding: '0.75rem', background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-sm)' }}>
                      <div className="result-section-title" style={{ marginBottom: '0.4rem' }}>
                        LLM Observability Trace {claim.traceId ? `(${claim.traceId})` : ''}
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                        {claim.llmMetrics.map((m, idx) => (
                          <span key={idx} style={{ fontSize: '0.74rem', padding: '0.25rem 0.55rem', background: 'var(--bg-primary)', border: '1px solid var(--border-color)', borderRadius: '6px', color: 'var(--text-secondary)' }}>
                            <strong>{m.operation}</strong> · {m.model} · {m.totalTokens || 0} tok · {m.latencyMs || 0}ms
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* LangGraph Claims Review Agent & Human-in-the-Loop */}
                  {(claim.decision === 'MANUAL_REVIEW' || claim.agentReview || claim.humanReview?.decision) && (
                    <div style={{ marginTop: '1rem', padding: '1rem', background: 'rgba(139, 92, 246, 0.06)', border: '1px solid rgba(139, 92, 246, 0.25)', borderRadius: 'var(--radius-sm)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                        <strong style={{ color: 'var(--status-review)', fontSize: '0.9rem' }}>
                          LangGraph Claims Review Agent
                        </strong>
                        {claim.decision === 'MANUAL_REVIEW' && (
                          <button
                            className="btn btn-sm btn-secondary"
                            disabled={agentLoadingId === claim.claimId}
                            onClick={() => handleRunAgentReview(claim.claimId)}
                          >
                            {agentLoadingId === claim.claimId ? 'Investigating...' : claim.agentReview ? 'Re-run Agent' : 'Run AI Review Agent'}
                          </button>
                        )}
                      </div>

                      {claim.agentReview && (
                        <div style={{ fontSize: '0.82rem', marginBottom: '0.9rem' }}>
                          <div style={{ marginBottom: '0.4rem' }}>
                            <strong>Recommendation: </strong>
                            <span className={`status-badge ${claim.agentReview.recommendation === 'APPROVE' ? 'approved' : 'rejected'}`}>
                              {claim.agentReview.recommendation} ({Math.round((claim.agentReview.confidence || 0) * 100)}%)
                            </span>
                            <span style={{ marginLeft: '0.6rem', color: 'var(--text-muted)', fontSize: '0.75rem' }}>
                              Tool calls: {claim.agentReview.toolCallsCount}/{claim.agentReview.maxToolCalls}
                            </span>
                          </div>
                          {claim.agentReview.summary && (
                            <div style={{ color: 'var(--text-secondary)', marginBottom: '0.4rem' }}>{claim.agentReview.summary}</div>
                          )}
                          {claim.agentReview.reasons?.length > 0 && (
                            <ul style={{ margin: '0.3rem 0 0.5rem 1.2rem', color: 'var(--text-secondary)' }}>
                              {claim.agentReview.reasons.map((r, i) => <li key={i}>{r}</li>)}
                            </ul>
                          )}
                          {claim.agentReview.evidence?.length > 0 && (
                            <details style={{ marginTop: '0.4rem' }}>
                              <summary style={{ cursor: 'pointer', color: 'var(--accent-teal)', fontSize: '0.78rem' }}>
                                View Gathered Tool Evidence ({claim.agentReview.evidence.length})
                              </summary>
                              <pre style={{ marginTop: '0.4rem', padding: '0.6rem', background: 'var(--bg-primary)', borderRadius: '6px', fontSize: '0.72rem', overflowX: 'auto', color: 'var(--text-secondary)' }}>
                                {JSON.stringify(claim.agentReview.evidence, null, 2)}
                              </pre>
                            </details>
                          )}
                        </div>
                      )}

                      {claim.humanReview?.decision ? (
                        <div style={{ padding: '0.6rem 0.8rem', background: 'var(--bg-tertiary)', borderRadius: '6px', fontSize: '0.82rem' }}>
                          <strong>Final Human Decision: </strong>
                          <span className={`status-badge ${claim.humanReview.decision === 'APPROVED' ? 'approved' : 'rejected'}`}>
                            {claim.humanReview.decision}
                          </span>
                          <span style={{ marginLeft: '0.5rem', color: 'var(--text-muted)' }}>
                            by {claim.humanReview.reviewedBy} on {formatDate(claim.humanReview.reviewedAt)}
                          </span>
                        </div>
                      ) : claim.decision === 'MANUAL_REVIEW' && (
                        <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap', paddingTop: '0.5rem', borderTop: '1px solid var(--border-color)' }}>
                          <input
                            className="form-input"
                            style={{ width: '180px', padding: '0.4rem 0.6rem', fontSize: '0.8rem' }}
                            placeholder="Reviewer name"
                            value={reviewerName}
                            onChange={(e) => setReviewerName(e.target.value)}
                          />
                          <button
                            className="btn btn-sm btn-primary"
                            disabled={humanLoadingId === claim.claimId}
                            onClick={() => handleHumanDecision(claim.claimId, 'APPROVED')}
                          >
                            ✓ Approve
                          </button>
                          <button
                            className="btn btn-sm"
                            style={{ background: 'var(--status-rejected)', color: 'white', border: 'none' }}
                            disabled={humanLoadingId === claim.claimId}
                            onClick={() => handleHumanDecision(claim.claimId, 'REJECTED')}
                          >
                            ✕ Reject
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
