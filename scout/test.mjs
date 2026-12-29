import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { findIntros, learnTags, matchesRole, nextMove, parseConnections, rankCompanies, scoreCompany, validateCompany } from "./lib.mjs";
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

test("next move puts live conversations first, then follow-ups, then decisions", () => {
  const now = new Date("2026-03-10T12:00:00Z");
  const companies = { a: co({ name: "A" }), b: co({ name: "B" }), c: co({ name: "C" }) };
  const ev = (company, type, value, at = "2026-03-09T12:00:00Z") => ({ company, type, value, at });
  const title = (...h) => nextMove(rankCompanies(profile, companies, h), now).title;
  assert.equal(title(), "Decide on A");
  assert.equal(title(ev("b", "reaction", "yes")), "Reach out to B");
  assert.equal(title(ev("b", "reaction", "yes"), ev("b", "status", "contacted")), "Decide on A");
  assert.equal(title(ev("b", "status", "contacted", "2026-03-01T12:00:00Z")), "Follow up with B");
  assert.equal(title(ev("b", "status", "contacted", "2026-03-01T12:00:00Z"), ev("c", "status", "replied")), "Answer C");
  assert.equal(title(...["a", "b", "c"].map((x) => ev(x, "reaction", "no"))), "Find new companies");
});

test("GitHub storage: appends, retries on conflict, and never treats an error as an empty file", async () => {
  Object.assign(process.env, { SCOUT_DATA_REPO: "o/r", SCOUT_GITHUB_TOKEN: "t" });
  delete process.env.SCOUT_DATA;
  const { appendHistory, readData } = await import("../lib/scout/store.ts");
  const realFetch = globalThis.fetch;
  let file = { text: '{"old":1}\n', sha: "1" };
  let conflicts = 1;
  let broken = false;
  const reply = (status, body = {}) => new Response(JSON.stringify(body), { status });
  globalThis.fetch = async (url, init) => {
    assert.equal(init.headers.authorization, "Bearer t");
    if (broken) return reply(500);
    if (init.method !== "PUT") return file ? reply(200, { encoding: "base64", content: Buffer.from(file.text).toString("base64"), sha: file.sha }) : reply(404);
    const body = JSON.parse(init.body);
    if (conflicts-- > 0) { file = { text: file.text + '{"other":1}\n', sha: "2" }; return reply(409); }
    assert.equal(body.sha, file?.sha);
    file = { text: Buffer.from(body.content, "base64").toString(), sha: "3" };
    return reply(200);
  };
  try {
    await appendHistory({ company: "a", reason: "שלום" });
    const lines = file.text.trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(lines.length, 3); // both the old line and the other writer's line survive
    assert.equal(lines[2].reason, "שלום");
    file = null;
    assert.equal(await readData("history.jsonl"), null);
    await appendHistory({ company: "b" });
    assert.equal(file.text.trim().split("\n").length, 1);
    broken = true;
    await assert.rejects(appendHistory({ company: "c" }), /500/);
  } finally {
    globalThis.fetch = realFetch;
  }
});
