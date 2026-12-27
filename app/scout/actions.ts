"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { REACTIONS, STATUSES } from "../../scout/lib.mjs";
import { loadCompanies } from "../../lib/scout/data";
import { endSession, hasSession, passwordMatches, startSession } from "../../lib/scout/session";
import { appendHistory } from "../../lib/scout/store";

export type FormState = { error?: string };

const field = (form: FormData, name: string) => String(form.get(name) ?? "").trim().slice(0, 2000);

export async function login(_: FormState, form: FormData): Promise<FormState> {
  if (!passwordMatches(String(form.get("password") ?? ""))) {
    await new Promise((r) => setTimeout(r, 1000));
    return { error: "That password is not right." };
  }
  await startSession();
  redirect("/scout");
}

export async function logout() {
  await endSession();
  redirect("/scout");
}

async function log(type: "reaction" | "status", allowed: string[], form: FormData, textField: "reason" | "note"): Promise<FormState> {
  // Server actions are public endpoints, so each one checks the session itself.
  if (!(await hasSession())) return { error: "You were signed out. Reload the page and sign in again." };
  const company = field(form, "company");
  const value = field(form, "value");
  if (!allowed.includes(value)) return { error: "Choose one of the options." };
  try {
    if (!Object.hasOwn(await loadCompanies(), company)) return { error: "That company is no longer on the list." };
    await appendHistory({ type, company, value, [textField]: field(form, textField) || undefined });
  } catch (e) {
    console.error("scout: save failed", e);
    return { error: "Could not save that. Try again." };
  }
  revalidatePath("/scout");
  return {};
}

export async function saveReaction(_: FormState, form: FormData) {
  return log("reaction", REACTIONS, form, "reason");
}

export async function saveStatus(_: FormState, form: FormData) {
  return log("status", STATUSES, form, "note");
}
