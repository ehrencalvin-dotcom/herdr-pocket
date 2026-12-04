import { test, expect } from "bun:test";
import { handoffCommand } from "../server/handoff.ts";

test("handoffCommand: Ordner sicher gequotet, je Agent der passende Befehl", () => {
  expect(handoffCommand("claude", "/home/a/src/app", "abc-123")).toBe("cd '/home/a/src/app' && claude --resume abc-123");
  expect(handoffCommand("codex", "/x", "0199-aa")).toBe("cd '/x' && codex resume 0199-aa");
  expect(handoffCommand("opencode", "/x", "ses_1")).toBe("cd '/x' && opencode --session ses_1");
  expect(handoffCommand("claude", "/a/it's $(rm)", "s")).toBe("cd '/a/it'\\''s $(rm)' && claude --resume s");
});

test("handoffCommand: ohne Sitzung oder mit seltsamer Sitzungs-ID nichts", () => {
  expect(handoffCommand("claude", "/x", null)).toBeNull();
  expect(handoffCommand("claude", "/x", "a; rm -rf /")).toBeNull();
  expect(handoffCommand("unbekannt", "/x", "abc")).toBeNull();
});
