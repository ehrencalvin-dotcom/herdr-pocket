import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync, statSync, mkdirSync, utimesSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { ctlRequest, ctlAvailable } from "../server/ctlclient.ts";

const dir = () => mkdtempSync(join(tmpdir(), "ctl-"));

test("ctlRequest schreibt den Auftrag in der Form, die ctl.sh annimmt, mit Rechten 600", async () => {
  const s = dir();
  const p = ctlRequest(s, "update-app", "sha-abc1234", 2000);
  await Bun.sleep(50);
  const f = join(s, "ctl/request.json");
  const body = readFileSync(f, "utf8");
  expect(body).toMatch(/^\{"id":"[0-9a-f]{32}","cmd":"update-app","tag":"sha-abc1234"\}$/);
  expect(statSync(f).mode & 0o777).toBe(0o600);
  const id = JSON.parse(body).id;
  writeFileSync(join(s, "ctl/result.json"), JSON.stringify({ id: "anderer", ok: true, msg: "x", at: 1 }));
  await Bun.sleep(300);
  writeFileSync(join(s, "ctl/result.json"), JSON.stringify({ id, ok: true, msg: "Aktualisiert", at: 2 }));
  expect(await p).toEqual({ ok: true, msg: "Aktualisiert" });
});

test("ctlRequest ohne Tag lässt das Feld weg", async () => {
  const s = dir();
  const p = ctlRequest(s, "restart-app", undefined, 300);
  await Bun.sleep(50);
  expect(readFileSync(join(s, "ctl/request.json"), "utf8")).toMatch(/^\{"id":"[0-9a-f]{32}","cmd":"restart-app"\}$/);
  await p;
});

test("ctlRequest meldet, wenn ctl nicht antwortet", async () => {
  expect(await ctlRequest(dir(), "restart-app", undefined, 300)).toEqual({ ok: false, msg: "ctl antwortet nicht" });
});

test("ctlRequest lehnt einen ungültigen Tag ab, ohne eine Datei zu schreiben", async () => {
  const s = dir();
  expect(await ctlRequest(s, "update-app", "sha-x;rm", 300)).toEqual({ ok: false, msg: "Ungültiger Tag" });
  expect(existsSync(join(s, "ctl/request.json"))).toBe(false);
});

test("ctlAvailable: nur mit frischem Lebenszeichen", () => {
  const s = dir();
  expect(ctlAvailable(s)).toBe(false);
  mkdirSync(join(s, "ctl"), { recursive: true });
  writeFileSync(join(s, "ctl/alive"), "");
  expect(ctlAvailable(s)).toBe(true);
  const old = new Date(Date.now() - 60_000);
  utimesSync(join(s, "ctl/alive"), old, old);
  expect(ctlAvailable(s)).toBe(false);
});
