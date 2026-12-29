import { findIntros, parseConnections, parseHistory, rankCompanies } from "../../scout/lib.mjs";
import { readData } from "./store";

export interface ScoutEvent {
  at: string;
  type: "reaction" | "status";
  company: string;
  value: string;
  reason?: string;
  note?: string;
}

export interface Person {
  name: string;
  url: string;
  company: string;
  position: string;
  sensitive: boolean;
}

export interface Row {
  id: string;
  c: {
    name: string;
    stage: string;
    evidence: string[];
    summary?: string;
    size?: string;
    location?: string;
    why?: string;
    role?: string;
    concern?: string;
    wayIn?: string;
    searchRoles?: string[];
  };
  score: number;
  blocked: string[];
  unknown: string[];
  hidden: boolean;
  reaction?: ScoutEvent;
  status?: ScoutEvent;
  people: Person[];
}

export async function loadCompanies(): Promise<Record<string, Row["c"]>> {
  return JSON.parse((await readData("companies.json")) ?? "{}");
}

export async function loadRows(): Promise<Row[]> {
  const [profile, companies, history, connections] = await Promise.all([
    readData("profile.json"),
    loadCompanies(),
    readData("history.jsonl"),
    readData("connections.csv"),
  ]);
  if (!profile) throw new Error("profile.json is missing from the data folder");
  const parsed = JSON.parse(profile);
  const known = connections ? parseConnections(connections) : [];
  const rows = rankCompanies(parsed, companies, parseHistory(history ?? "")) as Omit<Row, "people">[];
  return rows.map((r) => {
    const { direct, linked } = findIntros(r.c, known, parsed.sensitiveCompanies);
    return { ...r, people: [...direct, ...linked] };
  });
}
