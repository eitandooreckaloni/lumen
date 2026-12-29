import { defineConfig, devices } from "@playwright/test";
import { SCOUT_TEST_ENV } from "./tests/scout-env";

export default defineConfig({
  testDir: "./tests",
  fullyParallel: false,
  timeout: 20_000,
  expect: { timeout: 8_000 },
  reporter: "list",
  use: {
    baseURL: "http://localhost:3000",
    trace: "on-first-retry",
  },
  webServer: {
    command: "npm run dev",
    url: "http://localhost:3000",
    reuseExistingServer: true,
    timeout: 60_000,
    env: SCOUT_TEST_ENV,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
