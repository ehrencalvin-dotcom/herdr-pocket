import { test, expect } from "bun:test";
import { cleanSnippets } from "../server/snippets.ts";

test("cleanSnippets: nur gültige Einträge, Längen begrenzt, IDs eindeutig", () => {
  const r = cleanSnippets([
    { id: "a", title: "  Tests  ", text: "Lass alle Tests laufen" },
    { id: "a", title: "Doppelt", text: "x" },
    { title: "", text: "ohne Titel nimmt den Textanfang" },
    { title: "leer", text: "   " },
    "Unsinn", null,
    { id: "<b>", title: "t".repeat(200), text: "y".repeat(20000) },
  ]);
  expect(r.length).toBe(4);
  expect(r[0]).toEqual({ id: "a", title: "Tests", text: "Lass alle Tests laufen" });
  expect(r[1].id).not.toBe("a");
  expect(r[2].title).toBe("ohne Titel nimmt den Textanfang");
  expect(r[3].id).toMatch(/^[\w-]+$/);
  expect(r[3].title.length).toBe(60);
  expect(r[3].text.length).toBe(8000);
});

test("cleanSnippets: höchstens 100 Einträge, kein Array ergibt leere Liste", () => {
  expect(cleanSnippets(Array.from({ length: 150 }, (_, i) => ({ title: "t" + i, text: "x" }))).length).toBe(100);
  expect(cleanSnippets({ length: 3 } as any)).toEqual([]);
});
