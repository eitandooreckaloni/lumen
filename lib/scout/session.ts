import { createHmac, scryptSync, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

// One-person login: a long password in the environment and a signed, expiring cookie.
// Changing SCOUT_PASSWORD signs out every device.

const COOKIE = "scout_session";
const DAYS = 30;
const MIN_LENGTH = 16; // long enough that guessing is not practical without rate limiting

let cached: { password: string; key: Buffer } | null = null;

function signingKey(): Buffer | null {
  const password = process.env.SCOUT_PASSWORD ?? "";
  if (password.length < MIN_LENGTH) return null;
  if (cached?.password !== password) cached = { password, key: scryptSync(password, "lumen-scout-session", 32) };
  return cached.key;
}

const mac = (key: Buffer, value: string) => createHmac("sha256", key).update(value).digest();

export const isConfigured = () => signingKey() !== null;

export function passwordMatches(input: string): boolean {
  const key = signingKey();
  return key !== null && timingSafeEqual(mac(key, input), mac(key, process.env.SCOUT_PASSWORD!));
}

export async function startSession() {
  const key = signingKey();
  if (!key) throw new Error("Scout is not configured");
  const expires = new Date(Date.now() + DAYS * 86_400_000);
  const value = String(expires.getTime());
  (await cookies()).set(COOKIE, `${value}.${mac(key, value).toString("base64url")}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/scout",
    expires,
  });
}

export async function endSession() {
  (await cookies()).delete({ name: COOKIE, path: "/scout" });
}

export async function hasSession(): Promise<boolean> {
  const key = signingKey();
  const [value, signature] = ((await cookies()).get(COOKIE)?.value ?? "").split(".");
  if (!key || !value || !signature) return false;
  const given = Buffer.from(signature, "base64url");
  const wanted = mac(key, value);
  return given.length === wanted.length && timingSafeEqual(given, wanted) && Number(value) > Date.now();
}
