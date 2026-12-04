import { test, expect } from "bun:test";
import { answerLabel, toJsonl } from "../server/activity.ts";

test("answerLabel: Ablehnen, Option, Freitext", () => {
  expect(answerLabel("esc")).toBe("Abgelehnt");
  expect(answerLabel(1)).toBe("Option 1 gewählt");
  expect(answerLabel("submit")).toBe("Antwort abgeschickt");
  expect(answerLabel(undefined, "ja bitte")).toBe("Antwort geschrieben");
});

test("toJsonl: eine Zeile je Eintrag, älteste zuerst", () => {
  const e = [{ t: "2", s: "done", pane: "p", project: "a", w: "Fertig", d: "x" }, { t: "1", s: "working", pane: "p", project: "a", w: "Arbeitet", d: "y\nz" }] as any;
  const out = toJsonl(e);
  expect(out.split("\n").filter(Boolean).map(l => JSON.parse(l).t)).toEqual(["1", "2"]);
  expect(out.endsWith("\n")).toBe(true);
});
