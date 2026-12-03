import { test, expect } from "bun:test";
import { runCmd } from "../server/proc.ts";

test("normale Ausgabe, stdout und stderr getrennt", async () => {
  const r = await runCmd(["sh", "-c", "printf 'ä€'; printf x >&2; exit 3"]);
  expect(r).toEqual({ code: 3, out: "ä€", err: "x", timedOut: false });
});

test("Zeitlimit trifft auch Enkel, die die Pipe offen halten", async () => {
  const t0 = Date.now();
  const r = await runCmd(["sh", "-c", "sleep 8 & sleep 8"], { timeoutMs: 300 });
  expect(r.timedOut).toBe(true);
  expect(Date.now() - t0).toBeLessThan(3000);
});

test("Kind, das SIGTERM ignoriert, bekommt nach der Frist SIGKILL", async () => {
  const t0 = Date.now();
  const r = await runCmd(["sh", "-c", "trap '' TERM; sleep 8; sleep 8"], { timeoutMs: 200, graceMs: 300 });
  expect(r.timedOut).toBe(true);
  expect(Date.now() - t0).toBeLessThan(3000);
});

test("Enkel im Hintergrund nach normalem Ende: kein Warten bis zu seinem Ende", async () => {
  const t0 = Date.now();
  const r = await runCmd(["sh", "-c", "echo fertig; (sleep 8) &"], { drainMs: 300 });
  expect(r.code).toBe(0);
  expect(r.out).toBe("fertig\n");
  expect(Date.now() - t0).toBeLessThan(3000);
});

test("fehlendes Programm: Code 127 statt Ausnahme", async () => {
  const r = await runCmd(["gibt-es-nicht-xyz"]);
  expect(r.code).toBe(127);
  expect(r.err).toBeTruthy();
});
