import { test, expect } from "bun:test";
test("Name der App wird bereinigt", async () => {
  const { cleanName } = await import("../server/store.ts");
  expect(cleanName("  Meine   Agents ")).toBe("Meine Agents");
  expect(cleanName("<b>x</b>")).toBe("bx/b");
  expect(cleanName("")).toBe("herdr");
  expect(cleanName(undefined, "Alt")).toBe("Alt");
  expect(cleanName("a".repeat(50)).length).toBe(30);
});
