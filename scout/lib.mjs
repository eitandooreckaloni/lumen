// Pure logic for the scout: no network, no filesystem.

export const NEUTRAL = 2.5; // rating assumed when a criterion is unknown (0-5 scale)
const LEARN_CAP = 15; // most points the reaction history can add or remove

export const slug = (s) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");

export function validateCompany(c, profile) {
  const errors = [];
  if (!c.name) errors.push("name is required");
  if (!profile.stageOrder.includes(c.stage)) errors.push(`stage must be one of: ${profile.stageOrder.join(", ")}`);
  if (!Array.isArray(c.evidence) || c.evidence.length === 0) errors.push("evidence needs at least one source URL or note");
  if (!Array.isArray(c.tags)) errors.push("tags must be an array");
  for (const [k, v] of Object.entries(c.ratings ?? {})) {
    if (!(k in profile.weights)) errors.push(`unknown rating "${k}"`);
    else if (v !== null && !(typeof v === "number" && v >= 0 && v <= 5)) errors.push(`rating "${k}" must be 0-5 or null`);
  }
  return errors;
}

/** Points per tag, learned from yes/no reactions. The latest reaction per company wins. */
export function learnTags(history, companies) {
  const latest = new Map();
  for (const h of history) if (h.type === "reaction") latest.set(h.company, h);
  const counts = {};
  for (const [id, h] of latest) {
    const dir = { yes: 1, no: -1 }[h.value] ?? 0;
    // Explicit tags say what drove the reaction; otherwise use all the company's tags.
    const tags = h.tags?.length ? h.tags : companies[id]?.tags ?? [];
    for (const t of new Set(tags)) {
      counts[t] ??= { net: 0, n: 0 };
      counts[t].net += dir;
      counts[t].n += 1;
    }
  }
  // +2 keeps one reaction from swinging a tag to the maximum.
  return Object.fromEntries(Object.entries(counts).map(([t, { net, n }]) => [t, (net / (n + 2)) * 10]));
}

export function scoreCompany(c, profile, learned = {}) {
  const blocked = [];
  if (!profile.stages.includes(c.stage)) blocked.push(`stage: ${c.stage}`);
  for (const d of c.dealbreakers ?? []) blocked.push(d);

  let sum = 0;
  let total = 0;
  const unknown = [];
  for (const [k, w] of Object.entries(profile.weights)) {
    const r = c.ratings?.[k];
    if (r === null || r === undefined) unknown.push(k);
    sum += w * (r ?? NEUTRAL);
    total += w;
  }
  const base = total ? (sum / total / 5) * 100 : 0;
  const raw = (c.tags ?? []).reduce((a, t) => a + (learned[t] ?? 0), 0);
  const learnedPoints = Math.max(-LEARN_CAP, Math.min(LEARN_CAP, raw));
  const score = Math.round(Math.max(0, Math.min(100, base + learnedPoints)));
  return { score, base: Math.round(base), learned: Math.round(learnedPoints), blocked, unknown };
}

/** Minimal RFC 4180 parser: quoted fields, escaped quotes, newlines inside quotes. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (ch !== "\r") field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

/** LinkedIn's Connections.csv starts with a free-text note before the header row. */
export function parseConnections(text) {
  const rows = parseCsv(text.replace(/^\uFEFF/, ""));
  const h = rows.findIndex((r) => r.includes("First Name") && r.includes("Company"));
  if (h === -1) throw new Error("Connections.csv: no header row with 'First Name' and 'Company'");
  const col = (r, name) => (r[rows[h].indexOf(name)] ?? "").trim();
  return rows.slice(h + 1).filter((r) => r.length > 1).map((r) => ({
    name: `${col(r, "First Name")} ${col(r, "Last Name")}`.trim(),
    url: col(r, "URL"),
    company: col(r, "Company"),
    position: col(r, "Position"),
  }));
}

const SUFFIX = /\b(ltd|inc|llc|ai|io|technologies|labs)\b/g;
const norm = (s) => {
  const base = s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return base.replace(SUFFIX, "").replace(/\s+/g, " ").trim() || base;
};
export const sameCompany = (a, b) => norm(a) !== "" && norm(a) === norm(b);

/** People at the company, then people at its investors or other linked organisations. */
export function findIntros(company, connections, sensitive = []) {
  const flag = (p) => ({ ...p, sensitive: sensitive.some((s) => sameCompany(s, p.company)) });
  const names = [company.name, ...(company.aliases ?? [])];
  return {
    direct: connections.filter((p) => names.some((n) => sameCompany(n, p.company))).map(flag),
    linked: connections.filter((p) => (company.linked ?? []).some((n) => sameCompany(n, p.company))).map(flag),
  };
}

export function linkedinSearch(company, roles) {
  const q = roles?.length ? `${company} ${roles[0]}` : company;
  return `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(q)}`;
}

export function matchesRole(title, profile) {
  const t = title.toLowerCase();
  const has = (list) => list.some((k) => new RegExp(`(^|[^a-z])${k.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z]|$)`).test(t));
  return has(profile.roleKeywords) && !has(profile.hideRoleKeywords);
}
