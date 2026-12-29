// Source adapters. To support a new kind of platform, add a function here;
// to add another site of an existing kind, only edit sources.json in the data folder.
//
// Every fetching adapter returns [{ kind: "job" | "news", title, url, company?, location?, date? }].

const text = (s = "") =>
  s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();

export function parseRss(xml) {
  const tag = (s, t) => text(s.match(new RegExp(`<${t}(?:\\s[^>]*)?>([\\s\\S]*?)</${t}>`))?.[1]);
  return [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/g)].map(([item]) => ({
    kind: "news", title: tag(item, "title"), url: tag(item, "link"), date: tag(item, "pubDate"),
  }));
}

export const parsers = {
  greenhouse: (d, company) => d.jobs.map((j) => ({ kind: "job", company, title: j.title, url: j.absolute_url, location: j.location?.name })),
  ashby: (d, company) => d.jobs.map((j) => ({ kind: "job", company, title: j.title, url: j.jobUrl, location: j.location })),
  lever: (d, company) => d.map((j) => ({ kind: "job", company, title: j.text, url: j.hostedUrl, location: j.categories?.location })),
};

async function get(url) {
  const res = await fetch(url, { headers: { "user-agent": "job-scout" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}

const board = (kind, url) => async (source) => {
  const items = [];
  const errors = [];
  for (const b of source.boards ?? []) {
    try {
      items.push(...parsers[kind](await (await get(url(encodeURIComponent(b.id)))).json(), b.company));
    } catch (e) {
      errors.push(`${b.company}: ${e.cause?.message ?? e.message}`);
    }
  }
  return { items, errors };
};

export const adapters = {
  rss: async (s) => ({ items: parseRss(await (await get(s.url)).text()), errors: [] }),
  greenhouse: board("greenhouse", (id) => `https://boards-api.greenhouse.io/v1/boards/${id}/jobs`),
  ashby: board("ashby", (id) => `https://api.ashbyhq.com/posting-api/job-board/${id}`),
  lever: board("lever", (id) => `https://api.lever.co/v0/postings/${id}?mode=json`),
};

// Kinds without an adapter: "search" is run by the agent with web search,
// "link" is opened by the person in their own browser (LinkedIn, login-only sites).
export const manualKinds = ["search", "link"];
