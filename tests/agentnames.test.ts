import { test, expect } from "bun:test";
import { cleanAgentName, nameKey } from "../server/agentnames.ts";

test("Agent-Namen müssen nicht leer sein und dürfen höchstens 60 Zeichen haben", () => {
  expect(cleanAgentName("  Erna  ")).toBe("Erna");
  expect(cleanAgentName(" \n ")).toBeNull();
  expect(cleanAgentName("x".repeat(61))).toBeNull();
  expect(cleanAgentName(null)).toBeNull();
});

test("Namen werden unabhängig von Großschreibung und Unicode-Form verglichen", () => {
  expect(nameKey("Ärna")).toBe(nameKey("A\u0308RNA"));
});
