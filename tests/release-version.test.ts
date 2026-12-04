import { test, expect } from "bun:test";
import { nextVersion } from "../scripts/release-version.ts";

test("nextVersion: erster Release v1.0.0, danach nach Stufe, nur saubere Tags zählen", () => {
  expect(nextVersion([], "minor")).toBe("v1.0.0");
  expect(nextVersion([], "patch")).toBe("v1.0.0");
  expect(nextVersion(["v1.0.0", "v1.2.0", "v1.10.0"], "minor")).toBe("v1.11.0");
  expect(nextVersion(["v1.2.3"], "patch")).toBe("v1.2.4");
  expect(nextVersion(["v1.2.3"], "major")).toBe("v2.0.0");
  expect(nextVersion(["v1.0", "test", "v9.9.9-rc1", "v1.4.0"], "minor")).toBe("v1.5.0");
});
