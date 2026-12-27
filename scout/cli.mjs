#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { findIntros, learnTags, linkedinSearch, matchesRole, parseConnections, scoreCompany, slug, validateCompany } from "./lib.mjs";
import { adapters, manualKinds } from "./sources.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const STATUSES = ["researching", "contacted", "replied", "meeting", "interviewing", "offer", "closed"];

const HELP = `Usage: node scout/cli.mjs <command>

  init                                   create the data folder from templates
  sources                                list sources, plus the searches and links to run by hand
  fetch                                  pull feeds and job boards into inbox.json
  add <file.json>                        add or update companies (one object or an array)
  list [--all]                           rank companies and write shortlist.md
  react <company> yes|no|maybe [--tags a,b] [--reason "..."]
  status <company> <${STATUSES.join("|")}> [--note "..."]
  history [company]                      show progress and reactions
  intros <company>                       match your LinkedIn export (connections.csv)

Data folder: $SCOUT_DATA, else ../job-scout-data if it exists, else ./scout-data (git-ignored).`;

const { values: opt, positionals: [cmd, ...args] } = parseArgs({
  allowPositionals: true,
  options: { all: { type: "boolean" }, tags: { type: "string" }, reason: { type: "string" }, note: { type: "string" }, help: { type: "boolean", short: "h" } },
});

const sibling = resolve(here, "../../job-scout-data");
const DATA = process.env.SCOUT_DATA ? resolve(process.env.SCOUT_DATA) : existsSync(sibling) ? sibling : resolve(here, "../scout-data");
const path = (f) => join(DATA, f);
const fail = (m) => { console.error(m); process.exit(1); };
const readJson = (f, fallback) => {
  if (!existsSync(path(f))) return fallback ?? fail(`Missing ${path(f)}. Run "init" first.`);
  try { return JSON.parse(readFileSync(path(f), "utf8")); } catch (e) { fail(`${path(f)} is not valid JSON: ${e.message}`); }
};
const writeJson = (f, d) => writeFileSync(path(f), JSON.stringify(d, null, 2) + "\n");
const readHistory = () => existsSync(path("history.jsonl"))
  ? readFileSync(path("history.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const log = (e) => appendFileSync(path("history.jsonl"), JSON.stringify({ at: new Date().toISOString(), ...e }) + "\n");
const find = (companies, name) => {
  const id = slug(name ?? "");
  return companies[id] ? id : fail(`Unknown company "${name ?? ""}". Known: ${Object.keys(companies).join(", ") || "none"}`);
};

const commands = {
  init() {
    mkdirSync(DATA, { recursive: true });
    cpSync(join(here, "templates"), DATA, { recursive: true, force: false }); // never overwrites your edits
    console.log(`Data folder ready: ${DATA}`);
  },

  sources() {
    for (const s of readJson("sources.json")) {
      const known = s.kind in adapters || manualKinds.includes(s.kind);
      console.log(`${s.enabled ? "on " : "off"} ${s.name} [${s.kind}]${known ? "" : "  <- no adapter for this kind"}`);
      if (!s.enabled) continue;
      for (const q of s.queries ?? []) console.log(`      search: ${q}`);
      for (const l of s.links ?? []) console.log(`      open:   ${l}`);
      if (s.note) console.log(`      note:   ${s.note}`);
    }
  },

  async fetch() {
    // Node's fetch ignores HTTPS_PROXY (used in cloud sessions) unless this is set at startup.
    if ((process.env.HTTPS_PROXY || process.env.https_proxy) && !process.env.NODE_USE_ENV_PROXY) {
      const r = spawnSync(process.execPath, process.argv.slice(1), { stdio: "inherit", env: { ...process.env, NODE_USE_ENV_PROXY: "1" } });
      process.exitCode = r.status ?? 1;
      return;
    }
    const profile = readJson("profile.json");
    const inbox = readJson("inbox.json", []);
    const seen = new Set(inbox.map((i) => i.url));
    let failed = 0;
    for (const s of readJson("sources.json").filter((x) => x.enabled && x.kind in adapters)) {
      let result;
      try { result = await adapters[s.kind](s); } catch (e) { result = { items: [], errors: [e.cause?.message ?? e.message] }; }
      const fresh = result.items.filter((i) => i.url && !seen.has(i.url) && (i.kind !== "job" || matchesRole(i.title, profile)));
      for (const i of fresh) { seen.add(i.url); inbox.push({ ...i, source: s.name, foundAt: new Date().toISOString() }); }
      console.log(`${s.name}: ${fresh.length} new of ${result.items.length}`);
      for (const e of result.errors) { failed++; console.error(`  FAILED ${e}`); }
    }
    writeJson("inbox.json", inbox);
    if (failed) process.exitCode = 1;
  },

  add([file]) {
    if (!file) fail("Give a JSON file.");
    const profile = readJson("profile.json");
    const companies = readJson("companies.json", {});
    const incoming = [JSON.parse(readFileSync(file, "utf8"))].flat();
    const problems = incoming.flatMap((c, i) => validateCompany(c, profile).map((e) => `${c.name ?? `#${i}`}: ${e}`));
    if (problems.length) fail(`Nothing added:\n${problems.join("\n")}`);
    for (const c of incoming) {
      const id = slug(c.name);
      companies[id] = { ...companies[id], ...c, updatedAt: new Date().toISOString() };
    }
    writeJson("companies.json", companies);
    console.log(`Saved ${incoming.length}. Total: ${Object.keys(companies).length}`);
  },

  list() {
    const profile = readJson("profile.json");
    const companies = readJson("companies.json", {});
    const history = readHistory();
    const learned = learnTags(history, companies);
    const last = (id, type) => history.findLast((h) => h.company === id && h.type === type)?.value;
    const rows = Object.entries(companies)
      .map(([id, c]) => ({ id, c, ...scoreCompany(c, profile, learned), reaction: last(id, "reaction"), status: last(id, "status") }))
      .sort((a, b) => b.score - a.score);
    const hidden = (r) => r.blocked.length > 0 || r.reaction === "no" || r.status === "closed";
    const shown = rows.filter((r) => opt.all || !hidden(r));

    for (const r of shown) {
      const marks = [r.reaction, r.status, ...r.blocked.map((b) => `blocked: ${b}`)].filter(Boolean).join("; ");
      console.log(`${String(r.score).padStart(3)}  ${r.c.name} (${r.c.stage})${marks ? ` - ${marks}` : ""}`);
    }
    const md = shown.map((r, i) => [
      `## ${i + 1}. ${r.c.name} (${r.score})`,
      `${r.c.summary ?? ""} _${[r.c.stage, r.c.size, r.c.location].filter(Boolean).join(" · ")}_`,
      ``,
      `- **Why it fits:** ${r.c.why ?? "not written yet"}`,
      `- **Likely role:** ${r.c.role ?? "unknown"}`,
      `- **Concern:** ${r.c.concern ?? "none noted"}`,
      `- **Way in:** ${r.c.wayIn ?? "none found yet"}`,
      ...(r.unknown.length ? [`- **Still to check:** ${r.unknown.join(", ")}`] : []),
      ...(r.learned ? [`- **Your past reactions:** ${r.learned > 0 ? "+" : ""}${r.learned} points`] : []),
      ...(r.reaction || r.status ? [`- **Progress:** ${[r.reaction, r.status].filter(Boolean).join(", ")}`] : []),
      `- **Sources:** ${r.c.evidence.join(" , ")}`,
    ].join("\n"));
    writeFileSync(path("shortlist.md"), `# Shortlist\n\n${md.join("\n\n")}\n`);
    const skipped = rows.length - shown.length;
    console.log(`\nWrote ${path("shortlist.md")}${skipped ? ` (${skipped} hidden, use --all)` : ""}`);
  },

  react([name, value]) {
    const companies = readJson("companies.json", {});
    const id = find(companies, name);
    if (!["yes", "no", "maybe"].includes(value)) fail("Reaction must be yes, no or maybe.");
    log({ type: "reaction", company: id, value, tags: opt.tags?.split(",").map((t) => t.trim()).filter(Boolean), reason: opt.reason });
    console.log(`Logged ${value} for ${companies[id].name}.`);
  },

  status([name, value]) {
    const companies = readJson("companies.json", {});
    const id = find(companies, name);
    if (!STATUSES.includes(value)) fail(`Status must be one of: ${STATUSES.join(", ")}`);
    log({ type: "status", company: id, value, note: opt.note });
    console.log(`${companies[id].name} is now ${value}.`);
  },

  history([name]) {
    const id = name && find(readJson("companies.json", {}), name);
    for (const h of readHistory().filter((x) => !id || x.company === id)) {
      console.log([h.at.slice(0, 10), h.company, h.value, h.tags?.join(","), h.reason ?? h.note].filter(Boolean).join("  "));
    }
  },

  intros([name]) {
    const profile = readJson("profile.json");
    const companies = readJson("companies.json", {});
    const c = companies[find(companies, name)];
    if (existsSync(path("connections.csv"))) {
      const found = findIntros(c, parseConnections(readFileSync(path("connections.csv"), "utf8")), profile.sensitiveCompanies);
      for (const [label, people] of [["Works there", found.direct], ["Linked organisation", found.linked]]) {
        for (const p of people) console.log(`${label}: ${p.name}, ${p.position} @ ${p.company} ${p.url}${p.sensitive ? "  [CAREFUL: tied to your current employer]" : ""}`);
      }
      if (!found.direct.length && !found.linked.length) console.log("No first-degree match.");
    } else console.log(`No LinkedIn export yet. Save it as ${path("connections.csv")}`);
    console.log(`Open yourself: ${linkedinSearch(c.name, c.searchRoles)}`);
  },
};

if (!cmd || opt.help) console.log(HELP);
else if (!Object.hasOwn(commands, cmd)) fail(`Unknown command "${cmd}".\n\n${HELP}`);
else await commands[cmd](args);
