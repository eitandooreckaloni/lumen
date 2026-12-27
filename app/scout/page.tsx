import type { Metadata } from "next";
import { linkedinSearch, nextMove, STATUSES } from "../../scout/lib.mjs";
import { loadRows, type Row } from "../../lib/scout/data";
import { hasSession, isConfigured } from "../../lib/scout/session";
import { logout } from "./actions";
import { LoginForm, ReactionForm, StatusForm } from "./forms";
import s from "./scout.module.css";

export const metadata: Metadata = { title: "Lumen Scout", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Jerusalem" });

function Source({ value }: { value: string }) {
  if (!/^https?:\/\//.test(value)) return <span>{value}</span>;
  return <a href={value} target="_blank" rel="noreferrer">{new URL(value).hostname.replace(/^www\./, "")}</a>;
}

function Company({ row, children }: { row: Row; children?: React.ReactNode }) {
  const { c } = row;
  const facts: [string, string | undefined][] = [
    ["Why it fits", c.why],
    ["Likely role", c.role],
    ["Concern", c.concern],
    ["Way in", c.wayIn],
  ];
  return (
    <article id={row.id} className={s.card}>
      <header className={s.cardHead}>
        <h3>{c.name}</h3>
        <span className={s.score} title="Fit score out of 100">{row.score}<small>/100</small></span>
      </header>
      <p className={s.meta}>{[c.stage.replaceAll("-", " "), c.size, c.location].filter(Boolean).join(" · ")}</p>
      {c.summary && <p className={s.summary}>{c.summary}</p>}
      <dl className={s.facts}>
        {facts.map(([label, text]) => text && <div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}
        {row.people.length > 0 && (
          <div>
            <dt>You know</dt>
            <dd>
              {row.people.slice(0, 5).map((p, i) => (
                <span key={i} className={s.person}>
                  {/^https?:\/\//.test(p.url) ? <a href={p.url} target="_blank" rel="noreferrer">{p.name}</a> : p.name}, {p.position} at {p.company}
                  {p.sensitive && <strong> (careful: tied to your employer)</strong>}
                </span>
              ))}
            </dd>
          </div>
        )}
      </dl>
      <p className={s.links}>
        <a href={linkedinSearch(c.name, c.searchRoles)} target="_blank" rel="noreferrer">Find people on LinkedIn</a>
        {c.evidence.map((e, i) => <Source key={i} value={e} />)}
      </p>
      {row.reaction && <p className={s.logged}>You said {row.reaction.value} on {day(row.reaction.at)}{row.reaction.reason && `: “${row.reaction.reason}”`}</p>}
      {row.status && <p className={s.logged}>{row.status.value} since {day(row.status.at)}{row.status.note && `: ${row.status.note}`}</p>}
      {children}
    </article>
  );
}

const Shell = ({ children, signedIn }: { children: React.ReactNode; signedIn?: boolean }) => (
  <div className={s.page}>
    <header className={s.top}>
      <span className={s.brand}>Lumen</span>
      {signedIn && <form action={logout}><button className={s.quiet}>Sign out</button></form>}
    </header>
    <main className={s.main}>{children}</main>
  </div>
);

export default async function ScoutPage() {
  if (!isConfigured()) {
    return <Shell><h1>Scout is off</h1><p>Set <code>SCOUT_PASSWORD</code> (16 characters or more) to turn it on.</p></Shell>;
  }
  if (!(await hasSession())) return <Shell><h1>Sign in to your scout</h1><LoginForm /></Shell>;

  let rows: Row[];
  try {
    rows = await loadRows();
  } catch (e) {
    console.error("scout: load failed", e);
    return <Shell signedIn><h1>Your data did not load</h1><p>Check the data repository settings and token, then reload.</p></Shell>;
  }

  const move = nextMove(rows);
  const open = rows.filter((r) => !r.hidden);
  const active = (r: Row) => r.reaction?.value === "yes" || r.status !== undefined;
  const pipeline = open.filter(active).sort((a, b) => STATUSES.indexOf(b.status?.value ?? "") - STATUSES.indexOf(a.status?.value ?? ""));
  const undecided = open.filter((r) => !active(r));
  const passed = rows.filter((r) => r.hidden);

  return (
    <Shell signedIn>
      <section className={s.move}>
        <p className={s.eyebrow}>Your next move</p>
        <h1>{move.title}</h1>
        <p>{move.detail}</p>
        {move.company && <a href={`#${move.company}`}>Go to it ↓</a>}
      </section>

      <section>
        <h2>In progress <span>{pipeline.length}</span></h2>
        {pipeline.length === 0 && <p className={s.empty}>Companies you say yes to will move here.</p>}
        {pipeline.map((r) => (
          <Company key={r.id} row={r}><StatusForm company={r.id} name={r.c.name} current={r.status?.value} statuses={STATUSES} /></Company>
        ))}
      </section>

      <section>
        <h2>To decide <span>{undecided.length}</span></h2>
        {undecided.length === 0 && <p className={s.empty}>All decided. Ask Claude to run the scout for more.</p>}
        {undecided.map((r) => <Company key={r.id} row={r}><ReactionForm company={r.id} name={r.c.name} /></Company>)}
      </section>

      {passed.length > 0 && (
        <details>
          <summary>Passed or filtered out ({passed.length})</summary>
          {passed.map((r) => (
            <Company key={r.id} row={r}>
              {r.blocked.length > 0 && <p className={s.logged}>Filtered out: {r.blocked.join(", ")}</p>}
              {r.status?.value === "closed"
                ? <StatusForm company={r.id} name={r.c.name} current="closed" statuses={STATUSES} />
                : <ReactionForm company={r.id} name={r.c.name} />}
            </Company>
          ))}
        </details>
      )}
    </Shell>
  );
}
