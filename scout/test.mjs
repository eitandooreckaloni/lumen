import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { findIntros, learnTags, matchesRole, parseConnections, scoreCompany, validateCompany } from "./lib.mjs";
import { parseRss, parsers } from "./sources.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const profile = JSON.parse(readFileSync(join(here, "templates/profile.json"), "utf8"));
const co = (o = {}) => ({ name: "Acme", stage: "seed", tags: ["health"], evidence: ["x"], ratings: { mission: 5, users: 5, role: 5, size: 5, location: 5 }, ...o });

test("scores, blocks late stages and reports unknowns", () => {
  assert.equal(scoreCompany(co(), profile).score, 100);
  assert.deepEqual(scoreCompany(co({ stage: "series-c-plus" }), profile).blocked, ["stage: series-c-plus"]);
  const r = scoreCompany(co({ ratings: {} }), profile);
  assert.equal(r.score, 50);
  assert.equal(r.unknown.length, 5);
});

test("reactions move similar companies, and only the latest one counts", () => {
  const companies = { a: co(), b: co() };
  const no = { type: "reaction", company: "a", value: "no" };
  assert.ok(learnTags([no], companies).health < 0);
  assert.ok(learnTags([no, { ...no, value: "yes" }], companies).health > 0);
  const many = Array.from({ length: 5 }, (_, i) => `t${i}`);
  const learned = Object.fromEntries(many.map((t) => [t, -9]));
  assert.equal(scoreCompany(co({ tags: many }), profile, learned).learned, -15);
});

test("rejects bad companies", () => {
  assert.equal(validateCompany(co(), profile).length, 0);
  assert.equal(validateCompany(co({ stage: "huge", evidence: [], ratings: { mission: 9, vibe: 1 } }), profile).length, 4);
});

test("reads a LinkedIn export and flags sensitive contacts", () => {
  const csv = 'Notes:\n"When exporting, some emails, may be missing"\n\nFirst Name,Last Name,URL,Email Address,Company,Position,Connected On\nDana,Levi,https://l/1,,"Acme, Ltd.","VP, Product",01 Jan 2026\nNoa,Bar,https://l/2,,Fund One,Partner,01 Jan 2026\nGil,Tal,https://l/3,,Acmeville,CEO,01 Jan 2026\n';
  const people = parseConnections(csv);
  assert.equal(people.length, 3);
  const r = findIntros(co({ linked: ["Fund One"] }), people, ["Fund One"]);
  assert.deepEqual(r.direct.map((p) => p.name), ["Dana Levi"]);
  assert.equal(r.linked[0].sensitive, true);
});

test("role filter respects word boundaries and hidden roles", () => {
  const p = { roleKeywords: ["product", "gtm"], hideRoleKeywords: ["sdr", "engineer"] };
  assert.ok(matchesRole("Product Manager", p));
  assert.ok(matchesRole("Head of GTM", p));
  assert.ok(!matchesRole("Product Engineer", p));
  assert.ok(!matchesRole("Production Lead", p));
});

test("parses each source format", () => {
  assert.deepEqual(parseRss("<rss><item><title><![CDATA[A &amp; B]]></title><link>https://x/1</link></item></rss>"), [{ kind: "news", title: "A & B", url: "https://x/1", date: "" }]);
  assert.equal(parsers.greenhouse({ jobs: [{ title: "PM", absolute_url: "u", location: { name: "TLV" } }] }, "Acme")[0].location, "TLV");
  assert.equal(parsers.ashby({ jobs: [{ title: "PM", jobUrl: "u", location: "TLV" }] }, "Acme")[0].url, "u");
  assert.equal(parsers.lever([{ text: "PM", hostedUrl: "u", categories: { location: "TLV" } }], "Acme")[0].title, "PM");
});

test("command line: init, add, react, list, status", () => {
  const dir = mkdtempSync(join(tmpdir(), "scout-"));
  const run = (...a) => spawnSync(process.execPath, [join(here, "cli.mjs"), ...a], { env: { ...process.env, SCOUT_DATA: dir }, encoding: "utf8" });
  assert.equal(run("init").status, 0);
  writeFileSync(join(dir, "in.json"), JSON.stringify([co(), co({ name: "Other" })]));
  assert.equal(run("add", join(dir, "in.json")).status, 0);
  assert.equal(run("react", "acme", "no", "--reason", "too far").status, 0);
  assert.equal(run("status", "other", "contacted").status, 0);
  const out = run("list").stdout;
  assert.ok(!out.includes("Acme") && out.includes("Other") && out.includes("contacted"));
  assert.match(run("list", "--all").stdout, /Acme/);
  assert.equal(run("react", "nobody", "yes").status, 1);
  assert.equal(run("sources").status, 0);
});
