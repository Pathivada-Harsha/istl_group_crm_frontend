// ─────────────────────────────────────────────────────────────────────────────
//  StandardBomEditor — the "Standard BOMs by capacity" tab of a project-type
//  template (LeadTemplatesAdmin).
//
//  A standard BOM is a fixed, ready-made BOM for ONE exact capacity in kW: item,
//  make, quantity, unit and unit rate as typed here — never a formula. "Suggest
//  scope / BOM" on a lead or project uses it when the capacity matches exactly,
//  and the lead / project gets a copy. Optionally a capacity-specific scope; when
//  none is set, the scope still comes from the template.
//
//  Editable by anyone who can open the Templates page (MASTER_DATA), like the
//  rest of it; canEdit stays as a prop so a read-only mount is still possible.
// ─────────────────────────────────────────────────────────────────────────────
import React, { useState, useEffect, useCallback } from "react";
import { Plus, Save, Trash2, RefreshCw, AlertTriangle, ArrowLeft, ChevronRight } from "lucide-react";
import api from "../../services/leadsapi.js";
import FilterSelect from "../Dropdowns/FilterSelect.js";
import UnitSelectCell from "../Dropdowns/UnitSelectCell.js";
import BomItemAutocomplete from "./BomItemAutocomplete.js";
import { variantLabel } from "./TemplateLineVariantsModal.js";
import ScopeTreeEditor, {
  hydrateTree, namedNodes, validateTree, treeForSave, SubItemsSummary, SubItemsToggle,
} from "./ScopeTreeEditor.js";
import { distributeWeights, setWeightAt, validateWeights, weightSum, fmtWeight } from "../../utils/scopeWeights.js";
import { parseDriverValue } from "../../utils/driverValue.js";
import { variantOptionLabel, composeVariantSpec } from "../../utils/variantOption.js";

const GENERAL = "__general__";

// Column limits — mirror lead_standard_bom / lead_standard_bom_items.
const MAX = { itemName: 300, category: 100, make: 150, unit: 50, notes: 500, activity: 500, scopeCategory: 50 };

const fmtINR = n => "₹" + Number(Math.round((Number(n) || 0) * 100) / 100)
  .toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = (v) => {
  if (!v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

/**
 * Where a new capacity starts from. "FORMULA" copies every row of the template's BOM
 * Lines tab with its quantity sized for the new kW and its default rate, so even the
 * first capacity needs no retyping; "STANDARD" is only offered once a capacity exists.
 */
const copyOptions = (bomLineCount, capacityCount) => [
  ...(bomLineCount > 0
    ? [{ value: "FORMULA", label: `Template BOM Lines (${bomLineCount}) — sized for this capacity` }]
    : []),
  ...(capacityCount > 0 ? [{ value: "STANDARD", label: "Copy of another capacity" }] : []),
  { value: "NONE", label: "Empty" },
];

/** Why a typed number is not acceptable, or "" when it is. */
const numberError = (raw, { label = "Value", required = true, min = 0, exclusiveMin = false, maxDecimals } = {}) => {
  const s = raw == null ? "" : String(raw).trim();
  if (!s) return required ? `${label} is required.` : "";
  const n = Number(s);
  if (!Number.isFinite(n)) return `${label} must be a number.`;
  if (exclusiveMin ? n <= min : n < min) {
    return exclusiveMin ? `${label} must be above ${min}.` : `${label} cannot be less than ${min}.`;
  }
  if (maxDecimals != null) {
    const dot = s.indexOf(".");
    if (dot >= 0 && s.length - dot - 1 > maxDecimals) {
      return `${label} can have at most ${maxDecimals} decimal place${maxDecimals === 1 ? "" : "s"}.`;
    }
  }
  return "";
};

const newKey = () => `n${Math.random().toString(36).slice(2)}`;
const blankLine = (scopeActivity = "") => ({
  _key: newKey(), id: null, scopeActivity, category: "", itemName: "", bomItemId: null, variantId: null,
  make: "", specification: "", unit: "", quantity: "", unitRate: "", notes: "",
  savedRate: null, rateUpdatedAt: null, rateStale: false,
});
const blankScope = () => ({
  id: null, activity: "", category: "", specification: "", unit: "", notes: "",
  weightPct: "", weightManual: false, subItems: [], expanded: false,
});

/** Why this line can't be saved, per field; {} when it can. Mirrors LeadStandardBomService.validateLine. */
const lineErrors = (r) => {
  const e = {};
  if (!r.itemName.trim()) e.itemName = "Item is required.";
  else if (r.itemName.trim().length > MAX.itemName) e.itemName = `At most ${MAX.itemName} characters.`;
  const q = numberError(r.quantity, { label: "Qty", min: 0, maxDecimals: 4 });
  if (q) e.quantity = q;
  const p = numberError(r.unitRate, { label: "Unit rate", min: 0, maxDecimals: 2 });
  if (p) e.unitRate = p;
  return e;
};

const parseAttrs = (raw) => {
  if (!raw) return {};
  if (typeof raw === "object") return raw;
  try { const o = JSON.parse(raw); return o && typeof o === "object" ? o : {}; } catch { return {}; }
};

/**
 * The quantity a module or inverter line needs at this capacity, worked out from the
 * chosen make — the same rule the formula template uses (LeadSuggestionEngine):
 *   modules   = ceil(kW × 1000 ÷ the make's wattage, Wp)
 *   inverters = ceil(kW ÷ the make's capacity, kW)
 * Which of the two a line is comes from the template's own line for the same catalogue
 * item (basis "Module count" / "Inverter count"); without one, a make that records a
 * wattage is a module, and an item named "inverter" whose make records a capacity is an
 * inverter. Returns null for any other line. The result only fills the Qty box — the
 * standard BOM still stores a fixed number the admin can change.
 */
const driverCalc = (line, variant, kw, templateBom) => {
  if (!variant || !(kw > 0)) return null;
  const attrs = parseAttrs(variant.attributeValues);
  const tpl = (templateBom || []).find(b => b.bomItemId != null && b.bomItemId === line.bomItemId
    && (b.basis === "PER_WATT_PEAK" || b.basis === "PER_INVERTER_KW"));
  let key = tpl ? (tpl.basis === "PER_WATT_PEAK" ? "wattage" : "capacity") : null;
  if (!key && attrs.wattage != null && attrs.wattage !== "") key = "wattage";
  if (!key && /inverter/i.test(`${line.itemName} ${line.category}`) && attrs.capacity != null && attrs.capacity !== "") key = "capacity";
  if (!key) return null;
  const d = parseDriverValue(attrs[key], key);
  if (!(d > 0)) return { key, missing: true };
  // Rounded before ceil so 5.5 kW ÷ 550 Wp is 10, not 11 from float noise.
  const raw = key === "wattage" ? (kw * 1000) / d : kw / d;
  const qty = Math.ceil(Math.round(raw * 1e6) / 1e6);
  return { key, qty, how: `${kw} kW ÷ ${d} ${key === "wattage" ? "Wp" : "kW"}` };
};

/** A rate shown as old is one the server dated more than 90 days ago and nobody has changed since. */
const isStale = (r) => r.rateStale && r.savedRate != null && String(r.unitRate) !== "" && Number(r.unitRate) === Number(r.savedRate);

export default function StandardBomEditor({
  templateId, templateScope, templateBom, canEdit, showError, showSuccess, showConfirmation,
  activityNames, registerActivity,
}) {
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState(null);
  const [header, setHeader] = useState(null); // {id, capacityKw, version, updatedByName, updatedAt, notes}
  const [lines, setLines] = useState([]);
  const [scopeLines, setScopeLines] = useState([]);
  const [showScope, setShowScope] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveAttempted, setSaveAttempted] = useState(false);
  const [touched, setTouched] = useState({}); // "key:field" → true once the field is left
  const [variants, setVariants] = useState({}); // bomItemId → [{id, make, model, description}]

  // Add-capacity form
  const [newCap, setNewCap] = useState("");
  const [newCapTouched, setNewCapTouched] = useState(false);
  // null = not chosen yet: default to the template's BOM Lines when it has any.
  const [copyChoice, setCopyChoice] = useState(null);
  const [copySource, setCopySource] = useState("");
  const [creating, setCreating] = useState(false);
  const templateBomCount = (templateBom || []).length;
  const copyFrom = copyChoice ?? (templateBomCount > 0 ? "FORMULA" : "NONE");

  const loadList = useCallback(async () => {
    try {
      const res = await api.get(`/admin/lead-templates/${templateId}/standard-boms`);
      setList(Array.isArray(res) ? res : []);
    } catch (e) {
      if (e.message !== "SESSION_EXPIRED") showError("Failed to load standard BOMs");
    }
  }, [templateId, showError]);

  useEffect(() => {
    (async () => {
      setLoading(true);
      setOpenId(null); setHeader(null); setLines([]); setScopeLines([]); setDirty(false);
      await loadList();
      setLoading(false);
    })();
  }, [loadList]);

  // The makes of each catalogue item in use, for the Make dropdown.
  const loadVariants = useCallback(async (bomItemId) => {
    if (!bomItemId || variants[bomItemId]) return;
    try {
      const [res, item] = await Promise.all([
        api.get(`/bom-items-master/${bomItemId}/variants`),
        // The item's attribute layout, so each make can show its spec (Wp, kW, …).
        api.get(`/bom-items-master/${bomItemId}`).catch(() => null),
      ]);
      const schema = item?.data?.variantAttributes;
      const rows = (Array.isArray(res?.data) ? res.data : [])
        .filter(x => x.isActive !== false)
        .map(x => ({ ...x, spec: composeVariantSpec(schema, x.attributeValues) }));
      setVariants(v => ({ ...v, [bomItemId]: rows }));
    } catch { /* non-fatal: the make stays editable as text */ }
  }, [variants]);

  const applyDetail = (d) => {
    setHeader({ id: d.id, capacityKw: d.capacityKw, version: d.version, updatedByName: d.updatedByName,
      updatedAt: d.updatedAt, notes: d.notes || "" });
    setLines((d.lines || []).map(l => ({
      ...blankLine(l.scopeActivity || ""),
      id: l.id, category: l.category || "", itemName: l.itemName || "",
      bomItemId: l.bomItemId ?? null, variantId: l.variantId ?? null,
      make: l.make || "", specification: l.specification || "", unit: l.unit || "",
      quantity: l.quantity ?? "", unitRate: l.unitRate ?? "", notes: l.notes || "",
      savedRate: l.unitRate ?? null, rateUpdatedAt: l.rateUpdatedAt || null, rateStale: l.rateStale === true,
    })));
    const scope = distributeWeights((d.scopeItems || []).map(s => ({
      id: s.id, activity: s.activity || "", category: s.category || "", specification: s.specification || "",
      unit: s.unit || "", notes: s.notes || "",
      weightPct: s.weightPct != null ? Number(s.weightPct) : "", weightManual: s.weightManual === true,
      subItems: hydrateTree(s.subItems), expanded: false,
    })));
    setScopeLines(scope);
    setShowScope(scope.length > 0);
    setDirty(false); setSaveAttempted(false); setTouched({});
    (d.lines || []).forEach(l => l.bomItemId && loadVariants(l.bomItemId));
  };

  const discardOk = async () => {
    if (!dirty) return true;
    return showConfirmation({
      title: "Discard changes?", type: "confirm",
      message: `The ${header?.capacityKw} kW standard BOM has unsaved changes. Discard them?`,
      confirmText: "Discard", cancelText: "Keep editing",
    });
  };

  const openStandard = async (id) => {
    if (id === openId) return;
    if (!(await discardOk())) return;
    try {
      const d = await api.get(`/admin/lead-templates/${templateId}/standard-boms/${id}`);
      setOpenId(id);
      applyDetail(d);
    } catch (e) { if (e.message !== "SESSION_EXPIRED") showError(e.message || "Failed to open standard BOM"); }
  };

  /** Back to the list of capacities — refreshed, so totals and versions are current. */
  const closeStandard = async () => {
    if (!(await discardOk())) return;
    setOpenId(null); setHeader(null); setLines([]); setScopeLines([]); setDirty(false);
    loadList();
  };

  // ── Add a capacity ──
  const capError = numberError(newCap, { label: "Capacity", min: 0, exclusiveMin: true, maxDecimals: 3 })
    || (list.some(s => Number(s.capacityKw) === Number(newCap)) ? `A standard BOM for ${Number(newCap)} kW already exists.` : "");
  const copySourceError = copyFrom === "STANDARD" && !copySource ? "Pick the capacity to copy." : "";

  const createStandard = async () => {
    setNewCapTouched(true);
    if (capError || copySourceError) return;
    if (!(await discardOk())) return;
    setCreating(true);
    try {
      const d = await api.post(`/admin/lead-templates/${templateId}/standard-boms`, {
        capacityKw: Number(newCap), copyFrom,
        copyFromStandardBomId: copyFrom === "STANDARD" ? Number(copySource) : null,
      });
      setNewCap(""); setNewCapTouched(false); setCopyChoice(null); setCopySource("");
      await loadList();
      setOpenId(d.id);
      applyDetail(d);
      const unsized = (d.lines || []).filter(l => l.quantity == null).length;
      showSuccess(`Standard BOM for ${d.capacityKw} kW created`
        + (unsized ? ` — ${unsized} line(s) need a quantity before it can be saved.` : "."));
    } catch (e) { if (e.message !== "SESSION_EXPIRED") showError(e.message || "Failed to create standard BOM"); }
    finally { setCreating(false); }
  };

  const deleteStandard = async (s) => {
    const ok = await showConfirmation({
      title: "Delete standard BOM", type: "alert",
      message: `Delete the ${s.capacityKw} kW standard BOM? Leads and projects already copied from it keep their copy.`,
      confirmText: "Delete", cancelText: "Cancel",
    });
    if (!ok) return;
    try {
      await api.delete(`/admin/lead-templates/${templateId}/standard-boms/${s.id}`);
      if (openId === s.id) { setOpenId(null); setHeader(null); setLines([]); setScopeLines([]); setDirty(false); }
      await loadList();
      showSuccess(`${s.capacityKw} kW standard BOM deleted`);
    } catch (e) { if (e.message !== "SESSION_EXPIRED") showError(e.message || "Failed to delete standard BOM"); }
  };

  // ── Lines ──
  const upd = (key, patch) => { setDirty(true); setLines(p => p.map(r => (r._key === key ? { ...r, ...patch } : r))); };
  const touch = (key, field) => setTouched(t => ({ ...t, [`${key}:${field}`]: true }));
  const shown = (r, errs, field) => (saveAttempted || touched[`${r._key}:${field}`]) ? errs[field] : "";
  const addLine = (activity) => { setDirty(true); setLines(p => [...p, blankLine(activity)]); };
  const rmLine = (key) => { setDirty(true); setLines(p => p.filter(r => r._key !== key)); };

  // ── Capacity-specific scope ──
  const updScope = (i, k, v) => { setDirty(true); setScopeLines(p => p.map((r, idx) => (idx === i ? { ...r, [k]: v } : r))); };
  const addScopeLine = () => { setDirty(true); setScopeLines(p => distributeWeights([...p, blankScope()])); };
  const rmScopeLine = (i) => { setDirty(true); setScopeLines(p => distributeWeights(p.filter((_, idx) => idx !== i))); };
  const setScopeWeight = (i, raw) => { setDirty(true); setScopeLines(p => setWeightAt(p, i, raw)); };
  const toggleScopeSubs = (i) => setScopeLines(p => p.map((r, idx) => (idx === i ? { ...r, expanded: !r.expanded } : r)));
  const copyTemplateScope = () => {
    setDirty(true);
    setScopeLines(distributeWeights((templateScope || []).map(s => ({
      ...blankScope(), activity: s.activity || "", category: s.category || "", specification: s.specification || "",
      unit: s.unit || "", notes: s.notes || "", weightPct: s.weightPct ?? "", weightManual: s.weightManual === true,
      subItems: hydrateTree(treeForSave(s.subItems || [])),
    }))));
  };
  const clearScope = () => { setDirty(true); setScopeLines([]); };

  const save = async () => {
    const broken = lines.map((r, i) => ({ r, i, errs: lineErrors(r) })).filter(x => Object.keys(x.errs).length);
    if (broken.length) {
      setSaveAttempted(true);
      const f = broken[0];
      showError(`Line ${f.i + 1} “${f.r.itemName.trim() || "(unnamed)"}”: ${Object.values(f.errs)[0]}`
        + (broken.length > 1 ? ` (and ${broken.length - 1} more — see the marked fields.)` : ""));
      return;
    }
    let scopeRows = [];
    if (scopeLines.length) {
      for (const r of scopeLines) if (!r.activity.trim()) { showError("Every scope line needs an activity"); return; }
      const check = validateWeights(scopeLines, r => r.activity.trim());
      if (!check.ok) { showError(check.error); return; }
      for (const r of scopeLines) {
        const sub = validateTree(r.subItems, r.activity.trim());
        if (!sub.ok) { showError(sub.error); return; }
      }
      scopeRows = check.rows;
    }
    setSaving(true);
    try {
      const d = await api.put(`/admin/lead-templates/${templateId}/standard-boms/${header.id}`, {
        notes: header.notes.trim() || null,
        lines: lines.map(r => ({
          id: r.id ?? null, scopeActivity: r.scopeActivity || null, category: r.category || null,
          itemName: r.itemName.trim(), bomItemId: r.bomItemId ?? null, variantId: r.variantId ?? null,
          make: r.make.trim() || null, specification: r.specification || null, unit: r.unit || null,
          quantity: Number(r.quantity), unitRate: Number(r.unitRate), notes: r.notes.trim() || null,
        })),
        scopeItems: scopeRows.map(r => ({
          activity: r.activity.trim(), category: r.category || null, specification: r.specification || null,
          unit: r.unit || null, notes: r.notes || null,
          weightPct: r.weightPct === "" || r.weightPct == null ? null : Number(r.weightPct),
          weightManual: r.weightManual === true, subItems: treeForSave(r.subItems),
        })),
      });
      applyDetail(d);
      await loadList();
      showSuccess(`Standard BOM for ${d.capacityKw} kW saved (v${d.version})`);
    } catch (e) { if (e.message !== "SESSION_EXPIRED") showError(e.message || "Failed to save standard BOM"); }
    finally { setSaving(false); }
  };

  if (loading) return <div className="lta-loading">Loading standard BOMs…</div>;

  // Sections: the capacity's own scope activities when it has them, else the template's.
  const activities = [...new Set((scopeLines.length ? scopeLines : (templateScope || []))
    .map(s => (s.activity || "").trim()).filter(Boolean))];
  const known = new Set(activities.map(a => a.toLowerCase()));
  const sections = [...activities.map(a => ({ key: a, activity: a, title: a })),
    { key: GENERAL, activity: "", title: "General / Unassigned" }];
  const linesFor = (s) => lines.filter(r => {
    const act = (r.scopeActivity || "").trim();
    if (s.key === GENERAL) return !act || !known.has(act.toLowerCase());
    return act.toLowerCase() === s.activity.toLowerCase();
  });
  const total = lines.reduce((sum, r) => sum + (Number(r.quantity) || 0) * (Number(r.unitRate) || 0), 0);
  const staleLines = lines.filter(isStale);
  const moveOptions = [{ value: "", label: "General" }, ...activities.map(a => ({ value: a, label: a }))];
  const scopeOk = scopeLines.length === 0 || validateWeights(scopeLines, r => r.activity).ok;

  return (
    <>
      {/* List view: every capacity of this template. Opening one swaps the whole tab
          to its editor below — the BOM is too wide to sit under the list or in a modal. */}
      {!header && (<>
      <div className="lta-tab-actions">
        <span className="lta-hint">
          A fixed BOM for one exact capacity. “Suggest scope / BOM” uses it when a lead's or project's capacity matches
          exactly; otherwise the formula in BOM Lines is used. Leads and projects get a copy — editing here never changes them.
        </span>
        <button className="lta-btn-ghost" onClick={loadList} title="Refresh"><RefreshCw size={13} /> Refresh</button>
      </div>

      {!canEdit && (
        <div className="lta-empty-block">View only.</div>
      )}

      {canEdit && (
        <div className="lta-sb-add">
          <label className="lta-field"><span>Capacity (kW) *</span>
            <input className="lta-inp" type="number" min="0" step="any" inputMode="decimal" value={newCap}
              placeholder="e.g. 5" aria-invalid={newCapTouched && !!capError}
              aria-describedby="lta-sb-cap-err"
              onChange={e => setNewCap(e.target.value)} onBlur={() => setNewCapTouched(true)} />
            {newCapTouched && capError && <span id="lta-sb-cap-err" className="lta-field-err">{capError}</span>}
          </label>
          <label className="lta-field"><span>Start from</span>
            <FilterSelect value={copyFrom} onChange={v => { setCopyChoice(v || "NONE"); setCopySource(""); }}
              options={copyOptions(templateBomCount, list.length)} placeholder="Empty" />
          </label>
          {copyFrom === "STANDARD" && (
            <label className="lta-field"><span>Capacity to copy *</span>
              <FilterSelect value={copySource} onChange={v => setCopySource(v)}
                options={list.map(s => ({ value: String(s.id), label: `${s.capacityKw} kW (v${s.version})` }))}
                placeholder={list.length ? "Pick a capacity" : "No capacities yet"} disabled={!list.length} />
              {newCapTouched && copySourceError && <span className="lta-field-err">{copySourceError}</span>}
            </label>
          )}
          <label className="lta-field"><span>&nbsp;</span>
            <button className="lta-btn-primary" onClick={createStandard}
              disabled={creating || (newCapTouched && (!!capError || !!copySourceError))}>
              <Plus size={13} /> {creating ? "Adding…" : "Add capacity"}
            </button>
          </label>
        </div>
      )}

      <div className="lta-table-wrap">
        <table className="lta-table">
          <thead><tr>
            <th>Capacity</th><th>Version</th><th>Lines</th><th>Total value</th>
            <th>Price last updated</th><th>Updated by</th><th className="lta-c-act" />
          </tr></thead>
          <tbody>
            {list.length === 0 && (
              <tr><td colSpan={7} className="lta-empty">No standard BOMs yet. Every capacity uses the formula in BOM Lines.</td></tr>
            )}
            {list.map(s => (
              <tr key={s.id} className="lta-sb-row" onClick={() => openStandard(s.id)}
                title={`Open the ${s.capacityKw} kW standard BOM`}>
                <td><b>{s.capacityKw} kW</b></td>
                <td>v{s.version}</td>
                <td>{s.lineCount}{s.unsizedLineCount > 0 && <span className="lta-badge-off" style={{ marginLeft: 6 }}>{s.unsizedLineCount} without qty</span>}</td>
                <td className="lta-amt">{fmtINR(s.totalValue)}</td>
                <td>
                  {fmtDate(s.priceLastUpdated)}
                  {s.ratesStale && <span className="lta-badge-off" style={{ marginLeft: 6 }}
                    title={`At least one unit rate is older than ${s.staleRateDays || 90} days`}>older than {s.staleRateDays || 90} days</span>}
                </td>
                <td>{s.updatedByName || "—"}<span className="lta-hint"> · {fmtDate(s.updatedAt)}</span></td>
                <td className="lta-c-act">
                  <span className="lta-sb-actions">
                    {canEdit && (
                      <button className="lta-icon-del" title="Delete" onClick={e => { e.stopPropagation(); deleteStandard(s); }}>
                        <Trash2 size={14} />
                      </button>
                    )}
                    <ChevronRight size={16} className="lta-sb-chevron" />
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </>)}

      {/* Detail view: one capacity's BOM, full width, with a way back to the list. */}
      {header && (<>
          {/* Outside the fieldset, so "back" and the switcher still work when view-only. */}
          <div className="lta-sb-bar">
            <button type="button" className="lta-btn-ghost" onClick={closeStandard}>
              <ArrowLeft size={13} /> All capacities
            </button>
            <div className="lta-sb-title">
              <b>{header.capacityKw} kW standard BOM</b>
              <span className="lta-hint">
                v{header.version} · last changed by {header.updatedByName || "—"} on {fmtDate(header.updatedAt)}
                {dirty && <span className="lta-sb-dirty"> · unsaved changes</span>}
              </span>
            </div>
            {list.length > 1 && (
              <div className="lta-sb-switch" title="Open another capacity">
                <FilterSelect value={String(header.id)} onChange={v => v && openStandard(Number(v))}
                  options={list.map(s => ({ value: String(s.id), label: `${s.capacityKw} kW` }))}
                  searchable={false} clearable={false} />
              </div>
            )}
            <span className="lta-sb-total">Total value: <b className="lta-amt">{fmtINR(total)}</b></span>
            {canEdit && (
              <button className="lta-btn-primary" onClick={save} disabled={saving}>
                <Save size={13} /> {saving ? "Saving…" : "Save"}
              </button>
            )}
          </div>
        <fieldset className="lta-fieldset" disabled={!canEdit}>
          <label className="lta-field lta-field--full"><span>Notes</span>
            <input className="lta-inp" maxLength={MAX.notes} value={header.notes}
              onChange={e => { setDirty(true); setHeader(h => ({ ...h, notes: e.target.value })); }} />
          </label>

          {staleLines.length > 0 && (
            <div className="lta-issues">
              <div className="lta-issues-head">
                <b><AlertTriangle size={13} /> {staleLines.length} unit rate{staleLines.length === 1 ? " is" : "s are"} older than 90 days</b>
                <span className="lta-hint">Check them before this BOM is suggested on new leads. Changing a rate dates it today.</span>
              </div>
            </div>
          )}

          {sections.map(section => {
            const secLines = linesFor(section);
            if (section.key === GENERAL && secLines.length === 0 && activities.length > 0) {
              return canEdit ? (
                <button key={section.key} className="lta-add-material" onClick={() => addLine("")}>＋ Add general material</button>
              ) : null;
            }
            return (
              <div key={section.key} className="lta-section">
                <div className="lta-section-head">
                  <span className="lta-section-title">{section.title}</span>
                  <span className="lta-section-count">{secLines.length}</span>
                </div>
                {secLines.length === 0 ? (
                  <div className="lta-section-empty">No materials for this activity yet.</div>
                ) : (
                  <div className="lta-table-wrap">
                    <table className="lta-table lta-table--bom">
                      <thead><tr>
                        <th className="lta-c-no">#</th><th className="lta-c-item">Component *</th><th>Specifications</th><th>Make</th>
                        <th className="lta-c-qty">Qty *</th><th className="lta-c-unit">Units</th><th>Unit Price *</th>
                        <th className="lta-c-amt">Amount</th><th>Notes</th><th className="lta-c-move">Scope activity</th><th className="lta-c-act" />
                      </tr></thead>
                      <tbody>
                        {secLines.map((r, i) => {
                          const errs = lineErrors(r);
                          const itemErr = shown(r, errs, "itemName");
                          const qtyErr = shown(r, errs, "quantity");
                          const rateErr = shown(r, errs, "unitRate");
                          const makes = r.bomItemId ? (variants[r.bomItemId] || []) : [];
                          const chosen = makes.find(v => String(v.id) === String(r.variantId));
                          const calc = driverCalc(r, chosen, Number(header.capacityKw), templateBom);
                          return (
                            <tr key={r._key}>
                              <td className="lta-c-no">{i + 1}</td>
                              <td className="lta-c-item">
                                <BomItemAutocomplete
                                  value={r.itemName}
                                  placeholder="Component name"
                                  disabled={!canEdit}
                                  onChange={v => upd(r._key, { itemName: v.slice(0, MAX.itemName) })}
                                  onSelect={item => {
                                    upd(r._key, {
                                      itemName: item.itemName || r.itemName, bomItemId: item.id ?? null, variantId: null,
                                      make: item.makeBrand || r.make, unit: item.defaultUnit || r.unit || "",
                                      category: item.category || r.category,
                                      specification: r.specification || item.specification || "",
                                    });
                                    if (item.id) loadVariants(item.id);
                                  }}
                                />
                                {itemErr && <span className="lta-field-err">{itemErr}</span>}
                              </td>
                              <td><input className="lta-inp" value={r.specification} placeholder="Specifications"
                                onChange={e => upd(r._key, { specification: e.target.value })} /></td>
                              <td>
                                {makes.length > 0 ? (
                                  <FilterSelect value={r.variantId != null ? String(r.variantId) : ""}
                                    disabled={!canEdit} placeholder="— make —"
                                    options={makes.map(v => ({ value: String(v.id), label: variantOptionLabel(v) || variantLabel(v) }))}
                                    onChange={val => {
                                      const v = makes.find(x => String(x.id) === String(val));
                                      if (!v) { upd(r._key, { variantId: null }); return; }
                                      // A module / inverter make sizes its own quantity for this capacity.
                                      const c = driverCalc(r, v, Number(header.capacityKw), templateBom);
                                      upd(r._key, {
                                        variantId: v.id, make: variantLabel(v), specification: v.spec || v.description || r.specification,
                                        ...(c?.qty ? { quantity: String(c.qty) } : {}),
                                      });
                                    }} />
                                ) : (
                                  <input className="lta-inp" maxLength={MAX.make} value={r.make} placeholder="Make / brand"
                                    onChange={e => upd(r._key, { make: e.target.value })} />
                                )}
                              </td>
                              <td className="lta-c-qty">
                                <input className="lta-inp" type="number" min="0" step="any" inputMode="decimal" value={r.quantity}
                                  placeholder="qty" aria-invalid={!!qtyErr}
                                  onChange={e => upd(r._key, { quantity: e.target.value })} onBlur={() => touch(r._key, "quantity")} />
                                {qtyErr && <span className="lta-field-err">{qtyErr}</span>}
                                {calc?.qty != null && Number(r.quantity) !== calc.qty && canEdit && (
                                  <button type="button" className="lta-cell-advice"
                                    title={`Calculated from the selected make: ${calc.how}, rounded up`}
                                    onClick={() => upd(r._key, { quantity: String(calc.qty) })}>
                                    ⇢ Use {calc.qty} ({calc.how})
                                  </button>
                                )}
                                {calc?.qty != null && Number(r.quantity) === calc.qty && (
                                  <span className="lta-hint" title="Calculated from the selected make, rounded up">= {calc.how}</span>
                                )}
                                {calc?.missing && (
                                  <span className="lta-hint">
                                    This make records no {calc.key === "wattage" ? "wattage (Wp)" : "capacity (kW)"} — enter the quantity.
                                  </span>
                                )}
                              </td>
                              <td className="lta-c-unit"><UnitSelectCell className="lta-inp" value={r.unit}
                                onChange={v => upd(r._key, { unit: v })} /></td>
                              <td>
                                <input className="lta-inp" type="number" min="0" step="0.01" inputMode="decimal" value={r.unitRate}
                                  placeholder="0" aria-invalid={!!rateErr}
                                  onChange={e => upd(r._key, { unitRate: e.target.value })} onBlur={() => touch(r._key, "unitRate")} />
                                {rateErr && <span className="lta-field-err">{rateErr}</span>}
                                {isStale(r) && (
                                  <span className="lta-badge-off" title={`Rate last updated ${fmtDate(r.rateUpdatedAt)}`}>
                                    {fmtDate(r.rateUpdatedAt)}
                                  </span>
                                )}
                              </td>
                              <td className="lta-c-amt lta-amt">{fmtINR((Number(r.quantity) || 0) * (Number(r.unitRate) || 0))}</td>
                              <td><input className="lta-inp" maxLength={MAX.notes} value={r.notes}
                                onChange={e => upd(r._key, { notes: e.target.value })} /></td>
                              <td className="lta-c-move">
                                <FilterSelect value={known.has((r.scopeActivity || "").toLowerCase()) ? r.scopeActivity : ""}
                                  disabled={!canEdit} options={moveOptions} placeholder="General"
                                  onChange={v => upd(r._key, { scopeActivity: v || "" })} />
                              </td>
                              <td className="lta-c-act">
                                {canEdit && <button className="lta-icon-del" title="Remove line" onClick={() => rmLine(r._key)}><Trash2 size={14} /></button>}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                {canEdit && (
                  <button className="lta-add-material" onClick={() => addLine(section.activity)}>
                    ＋ Add material{section.key !== GENERAL ? ` to ${section.title}` : ""}
                  </button>
                )}
              </div>
            );
          })}

          {/* Optional capacity-specific scope */}
          <div className="lta-section">
            <div className="lta-section-head">
              <span className="lta-section-title">Capacity-specific scope (optional)</span>
              {/* Shown open whenever the capacity has a scope, so a view-only user
                  (whose buttons the fieldset disables) still sees it. */}
              <button className="lta-section-import" onClick={() => setShowScope(v => !v)} type="button">
                {showScope ? "Hide" : "Show"}
              </button>
              <span className="lta-section-count">{scopeLines.length}</span>
            </div>
            {showScope && (
              <div className="lta-tab-body">
                {scopeLines.length === 0 ? (
                  <div className="lta-section-empty">
                    No capacity-specific scope — the scope comes from the project-type template (Scope Lines).
                  </div>
                ) : (
                  <div className="lta-table-wrap">
                    <table className="lta-table">
                      <thead><tr><th className="lta-c-no">#</th><th>Activity *</th><th>Category</th><th>Specification</th><th className="lta-c-unit">Unit</th><th className="lta-c-weight">Weight %</th><th>Notes</th><th className="lta-c-act" /></tr></thead>
                      <tbody>
                        {scopeLines.map((r, i) => (
                          <React.Fragment key={r.id ?? `s${i}`}>
                            <tr>
                              <td className="lta-c-no">
                                {i + 1}
                                <SubItemsToggle count={namedNodes(r.subItems).length} open={r.expanded} onToggle={() => toggleScopeSubs(i)} />
                              </td>
                              <td>
                                <input className="lta-inp" maxLength={MAX.activity} value={r.activity} placeholder="Activity"
                                  aria-invalid={saveAttempted && !r.activity.trim()}
                                  onChange={e => updScope(i, "activity", e.target.value)} />
                                {saveAttempted && !r.activity.trim() && <span className="lta-field-err">Activity is required.</span>}
                              </td>
                              <td><input className="lta-inp" maxLength={MAX.scopeCategory} value={r.category} placeholder="Optional"
                                onChange={e => updScope(i, "category", e.target.value)} /></td>
                              <td><input className="lta-inp" value={r.specification} placeholder="Optional"
                                onChange={e => updScope(i, "specification", e.target.value)} /></td>
                              <td className="lta-c-unit"><UnitSelectCell className="lta-inp" value={r.unit} onChange={v => updScope(i, "unit", v)} /></td>
                              <td className="lta-c-weight">
                                <input className={`lta-inp lta-inp--w${r.weightManual ? " lta-w-pinned" : ""}`}
                                  type="number" min="0" max="100" step="0.01" value={r.weightPct}
                                  onChange={e => setScopeWeight(i, e.target.value)} />
                              </td>
                              <td><input className="lta-inp" maxLength={MAX.notes} value={r.notes}
                                onChange={e => updScope(i, "notes", e.target.value)} /></td>
                              <td className="lta-c-act">
                                {canEdit && <button className="lta-icon-del" onClick={() => rmScopeLine(i)}><Trash2 size={14} /></button>}
                              </td>
                            </tr>
                            {!r.expanded && namedNodes(r.subItems).length > 0 && (
                              <tr className="lta-subrow"><td className="lta-c-no" /><td colSpan={7}>
                                <SubItemsSummary subs={r.subItems} onExpand={() => toggleScopeSubs(i)} />
                              </td></tr>
                            )}
                            {r.expanded && (
                              <tr className="lta-subrow"><td colSpan={8}>
                                <ScopeTreeEditor subs={r.subItems}
                                  onChange={next => updScope(i, "subItems", next)}
                                  parentName={r.activity.trim()} options={activityNames} register={registerActivity} />
                              </td></tr>
                            )}
                          </React.Fragment>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {scopeLines.length > 0 && (
                  <div className={`lta-weight-total${scopeOk ? " lta-weight-total--ok" : " lta-weight-total--err"}`}>
                    <span>Total weight: <b>{fmtWeight(weightSum(scopeLines))}%</b></span>
                    <span className="lta-hint">{scopeOk ? "Adds up." : "Must add up to 100% before saving."}</span>
                  </div>
                )}
                {canEdit && (
                  <div className="lta-tab-actions">
                    {scopeLines.length === 0 && (templateScope || []).length > 0 && (
                      <button className="lta-btn-ghost" onClick={copyTemplateScope}>Copy the template's scope</button>
                    )}
                    {scopeLines.length > 0 && (
                      <button className="lta-btn-ghost" onClick={clearScope}
                        title="Remove the capacity-specific scope — the template's scope is used again">Use template scope</button>
                    )}
                    <button className="lta-btn-ghost" onClick={addScopeLine}><Plus size={13} /> Add line</button>
                  </div>
                )}
              </div>
            )}
          </div>

          {canEdit && (
            <div className="lta-card-foot">
              <button className="lta-btn-primary" onClick={save} disabled={saving}>
                <Save size={13} /> {saving ? "Saving…" : `Save ${header.capacityKw} kW standard BOM`}
              </button>
            </div>
          )}
        </fieldset>
      </>)}
    </>
  );
}
