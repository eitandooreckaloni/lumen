import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { SCOUT_TEST_ENV } from "./scout-env";

const dir = SCOUT_TEST_ENV.SCOUT_DATA;
const company = (name: string, mission: number, extra = {}) => ({
  name, stage: "seed", tags: [], evidence: ["https://example.com/a", "javascript:alert(1)"],
  ratings: { mission }, summary: `${name} summary`, wayIn: `Ask about ${name}`, ...extra,
});

test.describe.configure({ mode: "serial" });

test.beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "profile.json"), readFileSync("scout/templates/profile.json"));
  writeFileSync(join(dir, "companies.json"), JSON.stringify({
    alpha: company("Alpha", 5), beta: company("Beta", 3), late: company("Late", 5, { stage: "series-c-plus" }),
  }));
  writeFileSync(join(dir, "connections.csv"), "First Name,Last Name,URL,Email Address,Company,Position,Connected On\nDana,Levi,https://example.com/dana,,Alpha,PM,x\n");
});

async function signIn(page: Page, password = SCOUT_TEST_ENV.SCOUT_PASSWORD) {
  await page.goto("/scout");
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}
const card = (page: Page, name: string) => page.getByRole("article").filter({ has: page.getByRole("heading", { name, exact: true }) });

test("shows nothing private without the password", async ({ page, context }) => {
  await signIn(page, "wrong-password-here");
  await expect(page.getByText("That password is not right.")).toBeVisible();
  await context.addCookies([{ name: "scout_session", value: `${Date.now() + 1e9}.forged`, domain: "localhost", path: "/scout" }]);
  const html = await (await page.request.get("/scout")).text();
  expect(html).not.toContain("Alpha");
});

test("deciding moves a company into the pipeline and saves the reason", async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Decide on Alpha");
  await expect(card(page, "Alpha")).toContainText("Dana Levi");
  await expect(card(page, "Alpha").locator('a[href^="javascript"]')).toHaveCount(0);

  await card(page, "Alpha").getByLabel("Why, for Alpha").fill("Great users");
  await card(page, "Alpha").getByRole("button", { name: "Yes" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Reach out to Alpha");

  await card(page, "Alpha").getByLabel("Status of Alpha").selectOption("replied");
  await card(page, "Alpha").getByRole("button", { name: "Update" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Answer Alpha");
  await expect(card(page, "Alpha").getByLabel("Status of Alpha")).toHaveValue("replied");

  const events = readFileSync(join(dir, "history.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  expect(events).toMatchObject([
    { type: "reaction", company: "alpha", value: "yes", reason: "Great users" },
    { type: "status", company: "alpha", value: "replied" },
  ]);
});

test("a no hides the company, and signing out locks the page", async ({ page }) => {
  await signIn(page);
  await card(page, "Beta").getByRole("button", { name: "No", exact: true }).click();
  await expect(page.getByText("Passed or filtered out (2)")).toBeVisible();
  await expect(card(page, "Beta")).toBeHidden();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to your scout" })).toBeVisible();
});

test("saving after the session ends is refused", async ({ page, context }) => {
  await signIn(page);
  await expect(card(page, "Alpha")).toBeVisible();
  await context.clearCookies();
  await card(page, "Alpha").getByRole("button", { name: "Yes" }).click();
  await expect(card(page, "Alpha").getByRole("alert")).toContainText("signed out");
  expect(() => readFileSync(join(dir, "history.jsonl"))).toThrow();
});
