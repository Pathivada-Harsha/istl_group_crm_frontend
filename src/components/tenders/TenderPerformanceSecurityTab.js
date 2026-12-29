// ─────────────────────────────────────────────────────────────────────────────
//  Performance Security tab — the PBG(s) furnished to the client after award.
//
//  Unlike every other tab this one is NOT part of the tender working copy: a
//  tender can carry several securities (split BGs, extensions, re-issues), each
//  with its own scan, so rows save straight to /tender/{id}/securities and the
//  "Save Tender" button is not involved.
//
//  Only a saved, Won tender can record one (the server enforces the same rule).
//  The same rows show read-only on the linked project's Financials tab.
// ─────────────────────────────────────────────────────────────────────────────
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import FilterSelect from '../Dropdowns/FilterSelect';
import tenderApi from '../../services/tenderApi';
import {
  PBG_STATUSES, PBG_INSTRUMENTS, PBG_LIVE, pbgSummary, pbgDaysLeft, fmtINR, fmtDate,
} from '../../services/tenderData';

const blankSecurity = (tender) => ({
  instrumentType: 'Bank Guarantee', amount: '', bgNumber: '', issuingBank: '', issuingBranch: '',
  beneficiaryName: tender.clientCompany || tender.issuingAuthority || '',
  issueDate: '', validTill: '', claimPeriodTill: '', paidFromAccount: '', referenceNo: '',
  status: 'Submitted', submittedDate: '', releasedDate: '', releasedAmount: '', notes: '',
});

const pillClass = (s) => (s.status === 'Invoked' ? 'is-due'
  : s.status === 'Released' ? 'is-done'
  : PBG_LIVE.has(s.status) ? 'is-out' : '');

export function PbgExpiry({ s }) {
  if (!PBG_LIVE.has(s.status) || !s.validTill) return null;
  const d = pbgDaysLeft(s.validTill);
  if (d < 0) return <span className="tnd-emd-warn" style={{ color: '#b91c1c' }}> · expired</span>;
  if (d <= 30) return <span className="tnd-emd-warn"> · {d} day{d === 1 ? '' : 's'} left</span>;
  return null;
}

export default function TenderPerformanceSecurityTab({ tender, canEdit }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [form, setForm] = useState(null);          // the row being added/edited, or null
  const [formFile, setFormFile] = useState(null);  // scan picked in the form
  const [saving, setSaving] = useState(false);
  const [viewer, setViewer] = useState(null);      // { url, name } | null
  const viewerUrl = useRef(null);

  const saved = !!tender.id;
  const won = tender.status === 'Won';

  const load = useCallback(async () => {
    if (!tender.id) return;
    setLoading(true); setErr('');
    try { setRows(await tenderApi.listSecurities(tender.id)); }
    catch (e) { setErr(e.message); }
    finally { setLoading(false); }
  }, [tender.id]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => () => { if (viewerUrl.current) URL.revokeObjectURL(viewerUrl.current); }, []);

  const s = pbgSummary(rows, tender.contractValue, tender.performanceSecurityPct);

  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const field = (label, k, { type = 'text', full = false, placeholder = '' } = {}) => (
    <div className="leads-enquiries-form-group" style={full ? { gridColumn: '1 / -1' } : undefined}>
      <label>{label}</label>
      <input type={type} value={form[k] ?? ''} placeholder={placeholder} onChange={(e) => set(k)(e.target.value)} />
    </div>
  );
  const select = (label, k, options) => (
    <div className="leads-enquiries-form-group">
      <label>{label}</label>
      <FilterSelect value={form[k] || ''} options={options.map((o) => ({ value: o, label: o }))}
        placeholder={`Select ${label}`} onChange={(v) => set(k)(v || '')} />
    </div>
  );

  const openAdd = () => {
    const f = blankSecurity(tender);
    // Prefill the first one with whatever is still outstanding against the requirement.
    if (s.shortfall > 0) f.amount = String(s.shortfall);
    setForm(f); setFormFile(null); setErr('');
  };
  const openEdit = (row) => { setForm({ ...row }); setFormFile(null); setErr(''); };

  const save = async () => {
    setSaving(true); setErr('');
    try {
      const row = form.id
        ? await tenderApi.updateSecurity(form.id, form)
        : await tenderApi.createSecurity(tender.id, form);
      if (formFile) await tenderApi.uploadSecurityFile(row.id, formFile);
      setForm(null); setFormFile(null);
      await load();
    } catch (e) { setErr(e.message); }
    finally { setSaving(false); }
  };

  const remove = async (row) => {
    if (!window.confirm(`Delete performance security ${row.bgNumber || ''} (${fmtINR(row.amount)})?`)) return;
    try { await tenderApi.removeSecurity(row.id); await load(); }
    catch (e) { setErr(e.message); }
  };

  const view = async (row) => {
    try {
      if (viewerUrl.current) URL.revokeObjectURL(viewerUrl.current);
      const url = await tenderApi.securityFileBlobUrl(row.id);
      viewerUrl.current = url;
      setViewer({ url, name: row.fileName || 'Performance security' });
    } catch (e) { setErr(e.message); }
  };
  const closeViewer = () => {
    if (viewerUrl.current) { URL.revokeObjectURL(viewerUrl.current); viewerUrl.current = null; }
    setViewer(null);
  };

  if (!saved || !won) {
    return (
      <div className="tnd-empty">
        {!saved
          ? 'Save the tender first.'
          : 'Performance security is recorded once the tender is Won — set the status on the Result tab and save.'}
      </div>
    );
  }

  return (
    <div>
      <div className={`tnd-elig-banner ${s.expiring.length ? 'tnd-elig-nogo'
        : s.shortfall > 0 || !rows.length ? 'tnd-elig-pending' : 'tnd-elig-go'}`}>
        <span className="tnd-elig-verdict">
          {!rows.length ? 'Not recorded' : s.shortfall > 0 ? 'Short' : 'Furnished'}
        </span>
        <span className="tnd-elig-note">
          Required {s.required ? fmtINR(s.required) : '—'}
          {s.required > 0 && ` (${tender.performanceSecurityPct}% of ${fmtINR(tender.contractValue)})`}
          {' · '}With client {s.live ? fmtINR(s.live) : '—'}
          {s.shortfall > 0 && <b>{' · '}{fmtINR(s.shortfall)} still to furnish</b>}
          {s.nextExpiry && <>{' · '}Next expiry {fmtDate(s.nextExpiry)}</>}
        </span>
      </div>
      {!s.required && (
        <p className="tnd-hint">
          Enter the Contract Value (Result tab) and Performance Security % (Basic Info) to see the required amount.
        </p>
      )}
      {s.expiring.length > 0 && (
        <p className="tnd-emd-alert">
          {s.expiring.length === 1 ? 'A guarantee is' : `${s.expiring.length} guarantees are`} expiring within
          30 days or already expired — get {s.expiring.length === 1 ? 'it' : 'them'} extended or released.
        </p>
      )}

      <div className="tnd-project-strip" style={{ marginBottom: 14 }}>
        <span className="tnd-project-strip-tag">Linked Project</span>
        {tender.projectId
          ? <Link className="tnd-link-chip" to={`/projects/${tender.projectId}`}>🔗 {tender.projectId} →</Link>
          : <span className="tnd-link-chip tnd-link-chip--none">Not linked yet</span>}
        <span className="tnd-project-strip-note">
          Linked automatically when an Order Book is created for this tender's client. These securities show on that
          project's Financials tab.
        </span>
      </div>

      <div className="leads-enquiries-form-section">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
          <h3 className="leads-enquiries-form-section-title" style={{ margin: 0 }}>Performance Securities</h3>
          {canEdit && (
            <button className="tnd-btn tnd-btn-primary" onClick={openAdd}>+ Add Performance Security</button>
          )}
        </div>
        {err && !form && <p className="tnd-emd-alert" style={{ marginTop: 0 }}>⚠ {err}</p>}
        {loading ? <div className="tnd-muted">Loading…</div> : !rows.length ? (
          <div className="tnd-empty">No performance security recorded yet.</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="tnd-table">
              <thead>
                <tr>
                  <th>Instrument / No.</th><th>Bank</th><th className="tnd-num">Amount</th>
                  <th>Issued</th><th>Valid Till</th><th>Claim Till</th><th>Status</th><th>Scan</th><th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.instrumentType || '—'}<div className="tnd-muted" style={{ fontSize: 11 }}>{r.bgNumber || ''}</div></td>
                    <td>{r.issuingBank || '—'}<div className="tnd-muted" style={{ fontSize: 11 }}>{r.issuingBranch || ''}</div></td>
                    <td className="tnd-num">{fmtINR(r.amount)}</td>
                    <td>{fmtDate(r.issueDate)}</td>
                    <td>{fmtDate(r.validTill)}<PbgExpiry s={r} /></td>
                    <td>{fmtDate(r.claimPeriodTill)}</td>
                    <td>
                      <span className={`tnd-emd-pill ${pillClass(r)}`}>{r.status}</span>
                      {r.status === 'Released' && r.releasedDate && (
                        <div className="tnd-muted" style={{ fontSize: 11 }}>{fmtDate(r.releasedDate)}</div>
                      )}
                    </td>
                    <td>
                      {r.fileName
                        ? <button type="button" className="tnd-link-txt" onClick={() => view(r)}>👁 View</button>
                        : <span className="tnd-muted">—</span>}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {canEdit && <button type="button" className="tnd-link-txt" onClick={() => openEdit(r)}>Edit</button>}
                      {canEdit && <button type="button" className="tnd-link-txt" style={{ marginLeft: 10, color: '#dc2626' }}
                        onClick={() => remove(r)}>Delete</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={2}>Total with client (Submitted / Extended)</td>
                  <td className="tnd-num">{fmtINR(s.live)}</td>
                  <td colSpan={6} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {form && (
        <div className="tnd-modal-overlay" onClick={() => !saving && setForm(null)}>
          <div className="tnd-modal" style={{ maxWidth: 760 }} onClick={(e) => e.stopPropagation()}>
            <div className="tnd-modal-head">
              <span className="tnd-modal-title">{form.id ? 'Edit' : 'Add'} Performance Security</span>
              <button className="tnd-icon-x" onClick={() => setForm(null)} disabled={saving}>×</button>
            </div>
            <div className="tnd-modal-body" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
              <div className="leads-enquiries-form-grid">
                {select('Instrument', 'instrumentType', PBG_INSTRUMENTS)}
                {field('Amount (₹) *', 'amount', { type: 'number', placeholder: s.required ? String(s.required) : '' })}
                {field('BG / Instrument No.', 'bgNumber')}
                {field('Issuing Bank', 'issuingBank')}
                {field('Branch', 'issuingBranch')}
                {field('In Favour Of (beneficiary)', 'beneficiaryName')}
                {field('Issue Date', 'issueDate', { type: 'date' })}
                {field('Valid Till', 'validTill', { type: 'date' })}
                {field('Claim Period Till', 'claimPeriodTill', { type: 'date' })}
                {field('Margin / Paid From (our account)', 'paidFromAccount', { placeholder: 'e.g. HDFC Current A/c ••••4321' })}
                {field('Reference (UTR / letter no.)', 'referenceNo')}
                {select('Status', 'status', PBG_STATUSES)}
                {field('Submitted to Client On', 'submittedDate', { type: 'date' })}
                {(form.status === 'Released' || form.releasedDate) && field('Released On *', 'releasedDate', { type: 'date' })}
                {(form.status === 'Released' || form.releasedAmount) && field('Released Amount (₹)', 'releasedAmount', { type: 'number' })}
                <div className="leads-enquiries-form-group" style={{ gridColumn: '1 / -1' }}>
                  <label>Scan of the instrument (PDF / JPG / PNG){form.fileName ? ` — current: ${form.fileName}` : ''}</label>
                  <input type="file" accept="application/pdf,.pdf,image/jpeg,image/png"
                    onChange={(e) => setFormFile(e.target.files?.[0] || null)} />
                </div>
                <div className="leads-enquiries-form-group" style={{ gridColumn: '1 / -1' }}>
                  <label>Notes</label>
                  <textarea rows={2} value={form.notes ?? ''} onChange={(e) => set('notes')(e.target.value)}
                    placeholder="Extension letters, claim conditions, release follow-ups…" />
                </div>
              </div>
              {err && <p className="tnd-emd-alert" style={{ margin: 0 }}>⚠ {err}</p>}
            </div>
            <div className="tnd-modal-foot">
              <button className="tnd-btn tnd-btn-secondary" onClick={() => setForm(null)} disabled={saving}>Cancel</button>
              <button className="tnd-btn tnd-btn-primary" onClick={save} disabled={saving || !(Number(form.amount) > 0)}>
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {viewer && (
        <div className="tnd-file-viewer-overlay" onClick={closeViewer}>
          <div className="tnd-file-viewer-modal" onClick={(e) => e.stopPropagation()}>
            <div className="tnd-file-viewer-header">
              <span className="tnd-file-viewer-title">{viewer.name}</span>
              <div className="tnd-file-viewer-actions">
                <a className="tnd-btn" href={viewer.url} download={viewer.name}>Download</a>
                <button className="tnd-btn" onClick={closeViewer}>✕ Close</button>
              </div>
            </div>
            <div className="tnd-file-viewer-body">
              <iframe src={viewer.url} title={viewer.name} className="tnd-file-viewer-iframe" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
