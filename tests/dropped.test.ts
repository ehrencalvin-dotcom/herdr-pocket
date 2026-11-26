import { test, expect } from "bun:test";
import { describeDrop, matchSent, pruneDismissed } from "../server/dropped.ts";

const COLD = "cache-tax: the prompt cache went cold 10h44m ago. Sending this re-writes up to 128,990 tokens at $8/MTok = $1.03 (a warm turn would have cost $0.03). Send it again to pay it, and keepwarm will then hold the cache for 3h00m. Or /clear and start from a note.";

test("describeDrop: cache-tax auf Deutsch mit Preis", () => {
  expect(describeDrop(COLD)).toEqual({
    title: "Cache ist kalt, Nachricht nicht gesendet",
    text: "Seit 10h44m keine Antwort mehr, der Zwischenspeicher ist abgelaufen. Senden schreibt bis zu 128.990 Tokens neu, etwa 1,03 $ zu API-Preisen (warm wären es 0,03 $). Danach hält keepwarm den Cache 3h00m warm.",
    cost: "1,03 $",
  });
});

test("describeDrop: anderer Hook zeigt den Grund unverändert", () => {
  expect(describeDrop("my-hook: nicht jetzt")).toEqual({ title: "Nachricht von einem Plugin angehalten", text: "my-hook: nicht jetzt", cost: null });
});

test("matchSent: nur die kurz vor dem Verwerfen gesendete Nachricht", () => {
  const at = 1_000_000;
  expect(matchSent({ text: "Hallo", at: at - 2000 }, at)).toBe("Hallo");
  expect(matchSent({ text: "Hallo", at: at + 3000 }, at)).toBe("Hallo");
  expect(matchSent({ text: "alt", at: at - 10 * 60_000 }, at)).toBe(null);
  expect(matchSent(undefined, at)).toBe(null);
});

test("pruneDismissed: Einträge älter als 7 Tage fallen raus", () => {
  const now = 10 * 86_400_000;
  expect(pruneDismissed({ a: now - 86_400_000, b: now - 8 * 86_400_000 }, now)).toEqual({ a: now - 86_400_000 });
});
