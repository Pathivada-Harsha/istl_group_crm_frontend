// The number a make-driven BOM line reads off a make (module Wp / inverter kW).
// Mirrors VariantAttributes.numeric on the server: a plain number, or a number
// followed by a unit this key accepts ("620 Wp", "110 kW"). Any other unit
// ("110 kVA") is treated as missing so the line is flagged, not mis-sized.
const ALLOWED_UNITS = {
  wattage: ["", "w", "wp"],
  capacity: ["", "kw", "kwp", "kwac"],
};

export function parseDriverValue(raw, key) {
  if (raw == null) return NaN;
  const s = String(raw).trim().replace(/,/g, "");
  if (s === "") return NaN;
  const m = /^([0-9]+(?:\.[0-9]+)?)\s*([A-Za-z]*)$/.exec(s);
  if (!m) return NaN;
  const units = ALLOWED_UNITS[key] || [""];
  return units.includes(m[2].toLowerCase()) ? Number(m[1]) : NaN;
}
