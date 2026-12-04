import { test, expect } from "bun:test";
import { coalesce } from "../server/coalesce.ts";

test("Läufe überlappen nie, der letzte Stand kommt immer als letzter an", async () => {
  let n = 0, active = 0, maxActive = 0;
  const out: number[] = [];
  const run = coalesce(async () => {
    const my = ++n; active++; maxActive = Math.max(maxActive, active);
    await Bun.sleep(my === 1 ? 80 : 5);   // der erste Lauf ist langsam
    out.push(my); active--;
  }, 10);
  run();
  await Bun.sleep(30);                    // erster Lauf läuft
  run(); run();                           // Änderungen währenddessen: genau ein weiterer Lauf danach
  await Bun.sleep(200);
  expect(maxActive).toBe(1);
  expect(out).toEqual([1, 2]);
});

test("mehrere Aufrufe vor dem Start ergeben einen Lauf, Fehler stoppen nichts", async () => {
  let n = 0;
  const run = coalesce(async () => { n++; if (n === 1) throw new Error("x"); }, 5, () => {});
  run(); run(); run();
  await Bun.sleep(30);
  expect(n).toBe(1);
  run(); await Bun.sleep(30);
  expect(n).toBe(2);
});
