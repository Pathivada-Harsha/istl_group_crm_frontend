// ─────────────────────────────────────────────────────────────────────────────
//  Performance Security card (project Financials tab) — read-only view of the
//  PBG(s) furnished for the won tender this project came from. They are
//  recorded on the tender (Tenders → Performance Security); this card only
//  shows where they stand. Renders nothing for a project with no source tender.
// ─────────────────────────────────────────────────────────────────────────────
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { pbgSummary, PBG_LIVE, fmtINR, fmtDate } from '../../services/tenderData';
import { PbgExpiry } from '../tenders/TenderPerformanceSecurityTab';

const API_BASE_URL = process.env.REACT_APP_API_URL || 'http://localhost:8080';

const pillClass = (s) => (s.status === 'Invoked' ? 'is-due'
  : s.status === 'Released' ? 'is-done'
  : PBG_LIVE.has(s.status) ? 'is-out' : '');

export default function ProjectPerformanceSecurityCard({ projectUniqueId }) {
  const [data, setData] = useState(null);

  useEffect(() => {
    if (!projectUniqueId) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `${API_BASE_URL}/projects/${encodeURIComponent(projectUniqueId)}/performance-securities`,
          { credentials: 'include' });
        const json = await res.json();
        if (!cancelled && res.ok && json.success) setData(json.data);
      } catch { /* non-fatal: the card just stays hidden */ }
    })();
    return () => { cancelled = true; };
  }, [projectUniqueId]);

  if (!data || !data.tender) return null;
  const { tender, securities } = data;
  const s = pbgSummary(securities, tender.contractValue, tender.performanceSecurityPct);

  return (
    <div className="obd-card">
      <div className="obd-card-head">
        <h4 className="obd-card-title">Performance Security (PBG)</h4>
        <div className="obd-card-head-actions">
          <Link className="tnd-link-txt" style={{ fontSize: 12 }} to={`/tenders?open=${tender.id}`}>
            Manage in Tender {tender.tenderNumber || ''} →
          </Link>
        </div>
      </div>

      <p style={{ margin: '0 0 12px', fontSize: 13 }}>
        Required <b>{s.required ? fmtINR(s.required) : '—'}</b>
        {s.required > 0 && ` (${tender.performanceSecurityPct}% of ${fmtINR(tender.contractValue)})`}
        {' · '}With client <b>{s.live ? fmtINR(s.live) : '—'}</b>
        {s.shortfall > 0 && <b style={{ color: '#b45309' }}>{' · '}{fmtINR(s.shortfall)} still to furnish</b>}
        {s.nextExpiry && <>{' · '}Next expiry <b>{fmtDate(s.nextExpiry)}</b></>}
      </p>
      {s.expiring.length > 0 && (
        <p className="tnd-emd-alert" style={{ margin: '0 0 12px' }}>
          {s.expiring.length === 1 ? 'A guarantee is' : `${s.expiring.length} guarantees are`} expiring within 30 days
          or already expired.
        </p>
      )}

      {!securities.length ? (
        <div style={{ fontSize: 13, color: 'var(--text-tertiary, #94a3b8)' }}>
          No performance security recorded on the tender yet.
        </div>
      ) : (
        <div className="obd-table-wrap">
          <table className="obd-table">
            <thead>
              <tr>
                <th>Instrument / No.</th><th>Bank</th><th style={{ textAlign: 'right' }}>Amount</th>
                <th>Issued</th><th>Valid Till</th><th>Claim Till</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {securities.map((r) => (
                <tr key={r.id}>
                  <td>{r.instrumentType || '—'}{r.bgNumber ? ` · ${r.bgNumber}` : ''}</td>
                  <td>{r.issuingBank || '—'}</td>
                  <td style={{ textAlign: 'right' }}>{fmtINR(r.amount)}</td>
                  <td>{fmtDate(r.issueDate)}</td>
                  <td>{fmtDate(r.validTill)}<PbgExpiry s={r} /></td>
                  <td>{fmtDate(r.claimPeriodTill)}</td>
                  <td><span className={`tnd-emd-pill ${pillClass(r)}`}>{r.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
