// ─────────────────────────────────────────────────────────────────────────────
//  Last-procured-cost hint — shared by the lead BOM tab and the project Planned
//  BOM tab, so the two can never disagree about what a hint means.
//
//  A read-only suggestion beside the rate: what this exact catalog item, in this
//  exact catalog make, last cost on a real PO. Never applied automatically.
//  Backend: BomPurchaseHistoryService, via GET /leads/{id}/bom/purchase-hints and
//  GET /projects/{id}/bom/purchase-hints (same response shape).
// ─────────────────────────────────────────────────────────────────────────────
import React, { useState, useEffect, useMemo, useRef } from "react";
import api from "../../services/leadsapi.js";

const fmtINR = n => Number(Math.round((Number(n) || 0) * 100) / 100)
  .toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Keyed by item+make and NOT by _key or id: blankLine() mints a fresh _key on
// every load() and a new line's id is null, so a key-based cache would go blank
// after every save. Item+make survives reloads untouched.
export const hintKey = l => (l?.bomItemId && l?.variantId ? `${l.bomItemId}:${l.variantId}` : null);

// Whether a purchased rate is even comparable to this line. The unit lives on the
// LINE while a hint is shared across every line using that item+make, so this can
// only be decided here — two lines can share one hint and disagree on unit.
//
// Normalisation stops at case and whitespace on purpose. A synonym table
// ("Nos" = "each" = "pcs") is fuzzy matching wearing a hat, and the whole feature
// is built on refusing to guess. A BLANK on either side is not a mismatch — most
// lines carry no unit at all, and treating that as a conflict would disable apply
// almost everywhere.
const normUnit = u => String(u ?? "").trim().toLowerCase().replace(/\s+/g, " ");
export const unitsDiffer = (a, b) => {
  const x = normUnit(a), y = normUnit(b);
  return !!x && !!y && x !== y;
};

const fmtHintDate = iso => {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "2-digit" });
};

/**
 * Hints for every catalog-identified line, keyed "bomItemId:variantId".
 *
 * Only catalog-identified lines can be priced: a free-text line has no item or
 * make to match on, and guessing from its typed name is exactly what this
 * feature refuses to do.
 *
 * @param lines   the tab's BOM lines
 * @param path    the route to ask, e.g. `/leads/12/bom/purchase-hints`
 * @param enabled false while the tab is loading, or when rates are hidden
 */
export function usePurchaseHints(lines, path, enabled = true) {
  // A value of null is a remembered MISS — it stops a pair that has no history
  // being re-asked on every keystroke, which a plain "not in the object" check would do.
  const [hints, setHints] = useState({});
  const hintCache = useRef({});
  // Pairs a request is already fetching, so a second render cannot ask again for
  // something still in flight.
  const hintPending = useRef(new Set());
  const [staleDays, setStaleDays] = useState(90);
  const [openHint, setOpenHint] = useState(null); // _key of the row whose panel is open

  const pairKeys = useMemo(
    () => [...new Set(lines.map(hintKey).filter(Boolean))].sort(),
    [lines]);

  // One request per tab open, then deltas only. Every way a pair can appear —
  // picking a make, picking an item, adding a line, importing, suggesting,
  // loading a template — funnels through `lines`, so nothing needs its own hook.
  //
  // Responses are NOT sequence-guarded, deliberately. Each request writes only the
  // keys it asked for and asks only for keys nobody else is fetching, so two
  // replies can never disagree about a key and a slow one is still correct when it
  // lands. Discarding it by sequence would strand those pairs with no hint until
  // something unrelated changed the line set.
  useEffect(() => {
    if (!enabled || !path) return;
    const missing = pairKeys.filter(k => !(k in hintCache.current) && !hintPending.current.has(k));
    if (missing.length === 0) return;

    missing.forEach(k => hintPending.current.add(k));
    (async () => {
      try {
        const res = await api.get(path, { params: { pairs: missing.join(",") } });
        const got = res?.data?.hints || {};
        // Misses are cached as explicit nulls — see the state comment above.
        for (const k of missing) hintCache.current[k] = got[k] ?? null;
        if (res?.data?.staleDays != null) setStaleDays(res.data.staleDays);
        setHints({ ...hintCache.current });
      } catch (e) {
        // A missing price hint is never worth a toast: the tab is fully usable
        // without it and the rate field behaves exactly as it always has. Nothing
        // is cached, so the next change to the line set retries.
        if (e?.message !== "SESSION_EXPIRED") console.warn("Price hints unavailable", e);
      } finally {
        missing.forEach(k => hintPending.current.delete(k));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pairKeys.join("|"), enabled, path]);

  // Absent OR null both mean "no price to suggest" — null is a remembered miss.
  // Either way there is nothing to render, which is how a blank never gets shown
  // as if it were a price.
  const hintFor = l => hints[hintKey(l)] || null;

  return { hintFor, staleDays, openHint, setOpenHint };
}

/**
 * The note under a line's rate: the last procured cost, click to use it. A
 * suggestion only — the ex-GST label is on the caption because a procured rate
 * excludes tax, freight and handling and is not a landed cost.
 *
 * `onApply` is the ONLY path by which a hint reaches the field, and what lands
 * there is an ordinary editable value. It is a COST: no margin is added here,
 * because markup belongs further down the proposal flow.
 */
export function RateHintNote({ hint, line, canEdit, open, onToggle, onApply }) {
  if (!hint) return null;
  const rateClash = unitsDiffer(hint.unit, line.unit);
  return (
    <span className={`lbm-rate-note lbm-rate-note--${
      hint.match === "ITEM" ? "other" : hint.stale ? "stale" : "ok"}`}>
      {hint.match === "ITEM" && (
        // The other make's name LEADS, so this can never be misread as the price
        // of the make actually selected.
        <span className="lbm-rate-make" title="This make was never purchased. Price shown is for a different make.">
          {hint.makeLabel} ·
        </span>
      )}
      {canEdit ? (
        <button type="button" className="lbm-rate-apply"
          disabled={rateClash}
          title={rateClash
            ? `Purchased per ${hint.unit}, this line is per ${line.unit} — not comparable, so it cannot be applied.`
            : `Use ₹${fmtINR(hint.unitRate)} — last procured cost, ex-GST`}
          onClick={onApply}>
          ₹{fmtINR(hint.unitRate)}
        </button>
      ) : (
        <span className="lbm-rate-apply lbm-rate-apply--ro">₹{fmtINR(hint.unitRate)}</span>
      )}
      <span className="lbm-rate-tag">ex-GST</span>
      {hint.stale && <span className="lbm-rate-tag lbm-rate-tag--stale">{`${hint.ageDays}d old`}</span>}
      {rateClash && <span className="lbm-rate-tag lbm-rate-tag--clash"
        title={`Purchased per ${hint.unit}; this line is per ${line.unit}.`}>
        {`per ${hint.unit} ≠ ${line.unit}`}</span>}
      <button type="button" className="lbm-rate-more"
        aria-expanded={open}
        title={open ? "Hide purchase details" : "Show when, from whom, and how many"}
        onClick={onToggle}>
        {open ? "▾" : "▸"}
      </button>
    </span>
  );
}

/**
 * The purchase history under a line, as a real table row rather than a floating
 * card: the BOM table scrolls horizontally, and a popover would be clipped by it.
 * Draft POs count towards the hint, so every line carries its PO status — a price
 * nobody has approved says so.
 */
export function HintPanelRow({ hint, colSpan, staleDays }) {
  if (!hint) return null;
  return (
    <tr className="lbm-hint-row">
      <td colSpan={colSpan}>
        <div className="lbm-hint-panel">
          <div className="lbm-hint-head">
            Last {hint.history.length === 1 ? "purchase" : `${hint.history.length} purchases`} ·
            {" "}procured cost, ex-GST (excludes tax, freight and handling — not landed cost)
            {hint.match === "ITEM" && " · a DIFFERENT make: the one you selected was never purchased"}
          </div>
          <table className="lbm-hint-table">
            <thead>
              <tr>
                <th>Date</th><th>Vendor</th><th className="lbm-hint-num">Qty</th>
                <th className="lbm-hint-num">Rate</th><th>Make</th><th>PO</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {hint.history.map((r, hi) => (
                <tr key={`${r.poNo}-${hi}`}>
                  <td>{fmtHintDate(r.orderDate)}</td>
                  <td>{r.vendorName || "—"}</td>
                  <td className="lbm-hint-num">
                    {Number(r.quantity).toLocaleString("en-IN")} {r.unit}
                  </td>
                  <td className="lbm-hint-num">₹{fmtINR(r.unitRate)}</td>
                  <td>{r.makeLabel || "—"}</td>
                  <td>{r.poNo}</td>
                  <td>{r.poStatus || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="lbm-hint-foot">
            Ordered rate, not amount paid. Flagged stale after {staleDays} days.
          </div>
        </div>
      </td>
    </tr>
  );
}
