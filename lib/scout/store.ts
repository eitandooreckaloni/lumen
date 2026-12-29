import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";

// Private scout data. In production it is read from and written to a private GitHub
// repository, the same one the scout uses in chat. For local work, set SCOUT_DATA to a folder.

type GitHubFile = { text: string; sha: string };

function github() {
  const repo = process.env.SCOUT_DATA_REPO;
  const token = process.env.SCOUT_GITHUB_TOKEN;
  if (!repo || !token) throw new Error("Set SCOUT_DATA_REPO and SCOUT_GITHUB_TOKEN, or SCOUT_DATA for a local folder");
  const call = (file: string, init?: RequestInit) =>
    fetch(`https://api.github.com/repos/${repo}/contents/${file}`, {
      ...init,
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
    });
  return {
    async read(file: string): Promise<GitHubFile | null> {
      const res = await call(file);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`GitHub answered ${res.status} reading ${file}`);
      const body = await res.json();
      // GitHub leaves the content out above 1 MB. Fail rather than treat the file as empty.
      if (body.encoding !== "base64") throw new Error(`${file} is too large to read`);
      return { text: Buffer.from(body.content, "base64").toString("utf8"), sha: body.sha };
    },
    write: (file: string, text: string, sha?: string) =>
      call(file, {
        method: "PUT",
        body: JSON.stringify({ message: `Update ${file}`, content: Buffer.from(text).toString("base64"), sha }),
      }),
  };
}

export async function readData(file: string): Promise<string | null> {
  const folder = process.env.SCOUT_DATA;
  if (!folder) return (await github().read(file))?.text ?? null;
  try {
    return await readFile(join(folder, file), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

export async function appendHistory(event: Record<string, unknown>): Promise<void> {
  const file = "history.jsonl";
  const line = JSON.stringify({ at: new Date().toISOString(), ...event }) + "\n";
  if (process.env.SCOUT_DATA) return appendFile(join(process.env.SCOUT_DATA, file), line);

  const gh = github();
  // GitHub refuses the write if the file changed since it was read, so read again and retry.
  for (let attempt = 0; attempt < 4; attempt++) {
    const current = await gh.read(file);
    const text = current?.text ?? "";
    const res = await gh.write(file, text + (text && !text.endsWith("\n") ? "\n" : "") + line, current?.sha);
    if (res.ok) return;
    if (res.status !== 409 && res.status !== 422) throw new Error(`GitHub answered ${res.status} writing ${file}`);
  }
  throw new Error("History kept changing; try again");
}
