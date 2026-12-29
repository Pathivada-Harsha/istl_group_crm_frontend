import React, { useState, useEffect, useCallback } from 'react';
import { Plus, X, Edit2, Upload } from 'lucide-react';
import '../pages-css/PurchaseOrders.css';
import '../pages-css/AuthorizedSignatories.css';
import FilterSelect from '../components/Dropdowns/FilterSelect.js';
import ToastContainer from '../components/Notification_Toast/ToastContainer.js';
import useToast from '../hooks/useToast';
import { useAuth } from '../hooks/useAuth.js';
import { useAuthImage } from '../components/procurement/SignatoryCard.js';

const API = process.env.REACT_APP_API_URL;
const EMPTY = { userId: "", designation: "", mobile: "", email: "" };

function Thumb({ id, headers, version }) {
  const { src, failed } = useAuthImage(`${API}/authorized-signatories/${id}/signature?v=${version || ''}`, headers);
  if (src) return <img className="as-thumb" src={src} alt="Signature" />;
  return <span style={{ fontSize: 11, color: '#94a3b8' }}>{failed ? 'n/a' : '…'}</span>;
}

export default function AuthorizedSignatories() {
  const { user, pagePermissions } = useAuth();
  const perms = pagePermissions?.AUTHORIZED_SIGNATORIES || [];
  const canView = perms.includes('VIEW');
  const canCreate = perms.includes('CREATE');
  const canEdit = perms.includes('EDIT');
  const canToggle = perms.includes('TOGGLE_STATUS');
  const { toasts, removeToast, showSuccess, showError, showWarning } = useToast();

  // Identity is the server session; these headers are vestigial but kept for consistency with other pages.
  const headers = {
    'X-User-Id': user?.id || localStorage.getItem('userId'),
    'X-User-Role': user?.role || localStorage.getItem('userRole'),
  };

  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [q, setQ] = useState('');
  const [fStatus, setFStatus] = useState('');
  const [users, setUsers] = useState([]);
  const [userQuery, setUserQuery] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);

  const [modal, setModal] = useState(null);          // null | { id|null }
  const [form, setForm] = useState(EMPTY);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);      // object URL of the newly chosen file
  const [saving, setSaving] = useState(false);
  const [imgVersion, setImgVersion] = useState(0);   // bumps after an upload so thumbnails refetch

  const load = useCallback(async () => {
    if (!canView) return;
    setLoading(true);
    try {
      const p = new URLSearchParams();
      if (q.trim()) p.append('q', q.trim());
      if (fStatus) p.append('active', fStatus === 'active' ? 'true' : 'false');
      const r = await fetch(`${API}/authorized-signatories?${p}`, { credentials: 'include', headers });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.message || 'Failed to load authorized signatories');
      setRows(d.data || []);
    } catch (e) { showError(e.message); }
    finally { setLoading(false); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, fStatus, canView]);

  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);

  // Users that can still be turned into a signatory (one profile per user). Read-only source: the Users master is never modified.
  useEffect(() => {
    if (!modal) { setUsers([]); return; }
    (async () => {
      try {
        const r = await fetch(`${API}/authorized-signatories/users${modal.id ? `?includeProfileId=${modal.id}` : ''}`, { credentials: 'include', headers });
        const d = await r.json().catch(() => null);
        if (!r.ok) { showError(d?.message || `Could not load users (HTTP ${r.status})`); setUsers([]); return; }
        setUsers(d?.data || []);
      } catch { showError('Could not load users'); setUsers([]); }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modal]);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const userOptions = users.map(u => ({ value: String(u.id), label: u.name + (u.email ? ' (' + u.email + ')' : '') }));
  const filteredUsers = users.filter(u => !userQuery.trim() || [u.name, u.email, u.designation, u.phone].filter(Boolean).join(' ').toLowerCase().includes(userQuery.trim().toLowerCase()));
  const selectedUser = users.find(u => String(u.id) === String(form.userId));
  const pickUser = (v) => {
    const u = users.find(x => String(x.id) === String(v));
    setForm(f => ({ ...f, userId: v || '', designation: u?.designation || '', mobile: u?.phone || '', email: u?.email || '' }));
    setPickerOpen(false); setUserQuery('');
  };
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const openAdd = () => { setUserQuery(''); setPickerOpen(true); setForm(EMPTY); setFile(null); setPreview(null); setModal({ id: null }); };
  const openEdit = (row) => {
    setForm({ userId: row.userId ? String(row.userId) : '', designation: row.designation, mobile: row.mobile, email: row.email });
    setUserQuery(''); setPickerOpen(false);
    setFile(null); setPreview(null); setModal({ id: row.id });
  };
  const closeModal = () => { setModal(null); setFile(null); setPreview(null); };

  const pickFile = (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (!/^image\/(png|jpeg)$/.test(f.type) && !/\.(png|jpe?g)$/i.test(f.name)) { showWarning('Signature must be a PNG, JPG or JPEG image'); return; }
    if (f.size > 2 * 1024 * 1024) { showWarning('Signature image must be under 2 MB'); return; }
    setFile(f); setPreview(URL.createObjectURL(f));
  };

  const save = async () => {
    const f = form;
    if (!f.userId) return showWarning('Select a user');
    if (!f.designation.trim()) return showWarning('Designation is required');
    if (!/^\+?[0-9][0-9 -]{6,18}$/.test(f.mobile.trim())) return showWarning('Enter a valid mobile number');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) return showWarning('Enter a valid email address');
    if (!modal.id && !file) return showWarning('Signature image is required');
    const body = new FormData();
    Object.entries(f).forEach(([k, v]) => body.append(k, (v || '').toString().trim()));
    if (file) body.append('signature', file);
    setSaving(true);
    try {
      const r = await fetch(modal.id ? `${API}/authorized-signatories/${modal.id}` : `${API}/authorized-signatories`,
        { method: modal.id ? 'PUT' : 'POST', credentials: 'include', headers, body });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.message || 'Save failed');
      showSuccess(d.message || 'Saved');
      if (file) setImgVersion(v => v + 1);
      closeModal(); load();
    } catch (e) { showError(e.message); }
    finally { setSaving(false); }
  };

  const toggle = async (row) => {
    try {
      const r = await fetch(`${API}/authorized-signatories/${row.id}/status`, {
        method: 'PATCH', credentials: 'include', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: !row.active }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.message || 'Status change failed');
      showSuccess(row.active ? 'Deactivated — no longer selectable on new POs' : 'Activated');
      load();
    } catch (e) { showError(e.message); }
  };

  if (!canView) {
    return <div className="purchase-orders-container"><div className="as-empty">You do not have permission to view Authorized Signatories.</div></div>;
  }

  const statusOptions = [{ value: '', label: 'All Status' }, { value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }];
  const editingRow = modal?.id ? rows.find(r => r.id === modal.id) : null;

  return (
    <div className="purchase-orders-container">
      <ToastContainer toasts={toasts} removeToast={removeToast} />
      <div className="purchase-orders-header">
        <div className="purchase-orders-breadcrumb">Procurement › Authorized Signatories</div>
        <div className="page-header-with-filter">
          <h1 className="purchase-orders-title">Authorized Signatories</h1>
          {canCreate && (
            <button className="purchase-orders-btn-primary" onClick={openAdd}><Plus size={16} /> Add Authorized Signatory</button>
          )}
        </div>
      </div>

      <div className="as-toolbar">
        <input className="as-search" type="search" name="as-search-query" autoComplete="off" readOnly onFocus={e => e.target.removeAttribute('readonly')} placeholder="Search name, designation, email, mobile…" value={q} onChange={e => setQ(e.target.value)} />
        <div className="as-filter"><FilterSelect value={fStatus} options={statusOptions} placeholder="All Status" onChange={v => setFStatus(v || '')} /></div>
      </div>

      <div className="purchase-orders-table-container">
        <div className="purchase-orders-table-scroll">
          <table className="as-table">
            <thead>
              <tr>
                <th>Name</th><th>Designation</th><th>Mobile</th><th>Email</th>
                <th>Signature</th><th>Status</th><th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={8} className="as-empty">Loading…</td></tr>}
              {!loading && rows.length === 0 && <tr><td colSpan={8} className="as-empty">No authorized signatories found.</td></tr>}
              {!loading && rows.map(r => (
                <tr key={r.id}>
                  <td style={{ fontWeight: 600 }}>{r.fullName}</td>
                  <td>{r.designation}</td>
                  <td>{r.mobile}</td>
                  <td>{r.email}</td>
                  <td>{r.hasSignature ? <Thumb id={r.id} headers={headers} version={imgVersion} /> : '—'}</td>
                  <td><span className={`as-badge ${r.active ? 'on' : 'off'}`}>{r.active ? 'Active' : 'Inactive'}</span></td>
                  <td>
                    <div className="as-actions">
                      {canEdit && <button className="purchase-orders-btn-small" onClick={() => openEdit(r)} title="Edit"><Edit2 size={14} /> Edit</button>}
                      {canToggle && <button className="purchase-orders-btn-small" onClick={() => toggle(r)}>{r.active ? 'Deactivate' : 'Activate'}</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {modal && (
        <div className="purchase-orders-modal-overlay">
          <div className="purchase-orders-create-modal" style={{ maxWidth: 720 }} onClick={e => e.stopPropagation()}>
            <div className="purchase-orders-modal-header">
              <h2>{modal.id ? 'Edit Authorized Signatory' : 'Add Authorized Signatory'}</h2>
              <button className="purchase-orders-modal-close" onClick={closeModal}><X size={22} /></button>
            </div>
            <div className="purchase-orders-modal-content as-modal-body">
              <div className="po-form-group">
                <label>Select User *</label>
                {form.userId && !pickerOpen ? (
                  <div className="as-user-selected">
                    <div className="as-user-avatar">{(selectedUser?.name || editingRow?.fullName || '?').charAt(0).toUpperCase()}</div>
                    <div className="as-user-main">
                      <div className="as-user-name">{selectedUser?.name || editingRow?.fullName}</div>
                      <div className="as-user-sub">{[selectedUser?.designation, selectedUser?.email, selectedUser?.phone].filter(Boolean).join('  ·  ')}</div>
                    </div>
                    {!modal.id && <button type="button" className="purchase-orders-btn-small" onClick={() => setPickerOpen(true)}>Change</button>}
                  </div>
                ) : (
                  <div className="as-user-picker">
                    <input name="as-user-search" type="search" autoComplete="off" placeholder="Search by name, email, designation or phone…"
                      value={userQuery} onChange={e => setUserQuery(e.target.value)} />
                    <div className="as-user-list">
                      {filteredUsers.length === 0 && <div className="as-user-none">{users.length ? 'No matching users' : 'No users available'}</div>}
                      {filteredUsers.map(u => (
                        <button type="button" key={u.id} className={'as-user-row' + (String(u.id) === String(form.userId) ? ' sel' : '')} onClick={() => pickUser(String(u.id))}>
                          <span className="as-user-avatar">{(u.name || '?').charAt(0).toUpperCase()}</span>
                          <span className="as-user-main">
                            <span className="as-user-name">{u.name}</span>
                            <span className="as-user-sub">{[u.designation, u.email, u.phone].filter(Boolean).join('  ·  ') || '—'}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="as-hint">Designation and contact details below are used only on PO documents; the Users master is not changed.</div>
              </div>
              <div className="po-form-row">
                <div className="po-form-group"><label>Full Name</label><input value={selectedUser?.name || editingRow?.fullName || ''} readOnly disabled autoComplete="off" /></div>
                <div className="po-form-group"><label>Designation *</label><input name="sig-designation" autoComplete="off" value={form.designation} onChange={e => set('designation', e.target.value)} maxLength={150} /></div>
              </div>
              <div className="po-form-row">
                <div className="po-form-group"><label>Contact Number *</label><input name="sig-contact-number" type="tel" autoComplete="off" value={form.mobile} onChange={e => set('mobile', e.target.value)} maxLength={20} placeholder="+91 9XXXXXXXXX" /></div>
                <div className="po-form-group"><label>Email Address *</label><input name="sig-contact-email" type="text" inputMode="email" autoComplete="off" value={form.email} onChange={e => set('email', e.target.value)} maxLength={190} /></div>
              </div>
              <div className="po-form-group">
                <label>Signature Image * <span style={{ fontSize: 11, fontWeight: 400 }}>(PNG, JPG or JPEG, max 2 MB)</span></label>
                <div className="as-upload">
                  <div className="as-upload-preview">
                    {preview ? <img src={preview} alt="New signature" />
                      : editingRow?.hasSignature ? <CurrentSignature id={modal.id} headers={headers} version={imgVersion} />
                      : <span>No signature</span>}
                  </div>
                  <label className="purchase-orders-btn-secondary" style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Upload size={14} /> {modal.id ? 'Replace' : 'Upload'}
                    <input type="file" accept="image/png,image/jpeg" style={{ display: 'none' }} onChange={pickFile} />
                  </label>
                  {file && <span className="as-hint">{file.name}</span>}
                </div>
              </div>
            </div>
            <div className="purchase-orders-modal-actions">
              <button className="purchase-orders-btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : (modal.id ? 'Save Changes' : 'Add Signatory')}</button>
              <button className="purchase-orders-btn-secondary" onClick={closeModal}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function CurrentSignature({ id, headers, version }) {
  const { src, failed } = useAuthImage(`${API}/authorized-signatories/${id}/signature?v=${version}`, headers);
  return src ? <img src={src} alt="Current signature" /> : <span>{failed ? 'Unavailable' : 'Loading…'}</span>;
}
