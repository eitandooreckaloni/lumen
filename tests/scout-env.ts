import { tmpdir } from "node:os";
import { join } from "node:path";

// The scout tests use made-up data in a temporary folder, never the real data.
export const SCOUT_TEST_ENV = {
  SCOUT_PASSWORD: "correct-horse-battery",
  SCOUT_DATA: join(tmpdir(), "lumen-scout-test"),
};
