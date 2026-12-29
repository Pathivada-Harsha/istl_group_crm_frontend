// How a make reads in a Make dropdown: brand + model, then its spec, so a module
// shows its Wp and an inverter its kW — "Goldi — 590 Wp · TOPCon" rather than a
// bare "Goldi". Only the dropdown text; what a BOM line stores as its make is
// unchanged.

const norm = (s) => String(s || "").toLowerCase().replace(/[\s·]/g, "");

/**
 * "make model — spec". Spec parts the name already carries ("Adani 600Wp" and
 * "600 Wp") are left out so nothing reads twice.
 */
export function variantOptionLabel(v, spec = v?.spec) {
  const name = [v?.make, v?.model].filter(Boolean).join(" ").trim();
  const have = norm(name);
  const parts = String(spec || "").split("·").map(p => p.trim())
    .filter(p => p && !have.includes(norm(p)));
  if (!parts.length) return name;
  return name ? `${name} — ${parts.join(" · ")}` : parts.join(" · ");
}

const parseJson = (raw, fallback) => {
  if (!raw) return fallback;
  if (typeof raw === "object") return raw;
  try { return JSON.parse(raw) ?? fallback; } catch { return fallback; }
};

/**
 * A make's spec ("590 Wp · TOPCon") from the item's attribute schema (order and
 * units) and the make's stored values. Mirrors LeadScopeService.composeSpec, for
 * screens that load makes straight from the catalogue.
 */
export function composeVariantSpec(schemaRaw, valuesRaw) {
  const schema = parseJson(schemaRaw, []);
  const values = parseJson(valuesRaw, {});
  if (!Array.isArray(schema) || !values || typeof values !== "object") return "";
  return schema
    .filter(f => f && f.key && values[f.key] != null && String(values[f.key]).trim() !== "")
    .map(f => `${values[f.key]}${f.unit ? ` ${String(f.unit).trim()}` : ""}`)
    .join(" · ");
}
