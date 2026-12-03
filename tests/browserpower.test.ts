import { test, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { BrowserPower, PowerError, pullProgress } from "../server/browserpower.ts";

let T: string;
const wait = async (f: () => boolean, ms = 3000) => { for (let i = 0; i < ms / 10 && !f(); i++) await Bun.sleep(10); return f(); };
beforeEach(() => { T = mkdtempSync(join(tmpdir(), "bpow-")); mkdirSync(join(T, "ctl")); });
afterEach(() => rmSync(T, { recursive: true, force: true }));

// Ausgabe von docker pull ohne Terminal (eine Zeile je Zustandswechsel einer Schicht)
const PULL = [
  "158.0-ls141: Pulling from linuxserver/chrome",
  "a1b2c3d4e5f6: Already exists",
  "b1b2c3d4e5f6: Pulling fs layer",
  "c1b2c3d4e5f6: Pulling fs layer",
  "d1b2c3d4e5f6: Pulling fs layer",
];

test("pullProgress: Anteil fertiger Schichten, vor der ersten Schicht null", () => {
  expect(pullProgress("phase pull\n")).toBeNull();
  expect(pullProgress(["phase pull", ...PULL].join("\n"))).toBe(25);
  expect(pullProgress(["phase pull", ...PULL, "b1b2c3d4e5f6: Pull complete", "c1b2c3d4e5f6: Download complete"].join("\n"))).toBe(68);
  expect(pullProgress(["phase pull", ...PULL, "Digest: sha256:abc", "Status: Downloaded newer image for x"].join("\n"))).toBe(100);
  expect(pullProgress("phase pull\nStatus: Image is up to date for x\n")).toBe(100);
});

function power(o: { ctlOk?: boolean; msg?: string; ready?: () => boolean; log?: (ctlDir: string) => void } = {}) {
  const calls: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(r => release = r);
  const p = new BrowserPower({
    stateDir: T,
    ctl: async cmd => { calls.push(cmd); o.log?.(join(T, "ctl")); await gate; return { ok: o.ctlOk !== false, msg: o.msg || "" }; },
    ready: async () => (o.ready ? o.ready() : true),
    after: async on => { calls.push("after:" + on); },
    readyTimeoutMs: 300, readyEveryMs: 10,
  });
  return { p, calls, release };
}

test("Einschalten: Download mit Fortschritt, Start, Agents verbinden, fertig", async () => {
  const { p, calls, release } = power({ log: d => writeFileSync(join(d, "browser.log"), ["phase pull", ...PULL].join("\n") + "\n") });
  const j = p.start(true);
  expect(j.on).toBe(true);
  expect(await wait(() => calls.includes("browser-on"))).toBe(true);
  expect(p.job()!.phase).toBe("pull");
  expect(p.job()!.percent).toBe(25);
  appendFileSync(join(T, "ctl/browser.log"), "phase start\n");
  expect(p.job()!.phase).toBe("start");
  release();
  expect(await wait(() => p.job()!.phase === "done")).toBe(true);
  expect(calls).toEqual(["browser-on", "after:true"]);
  expect(p.job()!.error).toBeNull();
});

test("Einschalten: ctl meldet einen Fehler, Agents bleiben unverändert", async () => {
  const { p, calls, release } = power({ ctlOk: false, msg: "Chrome ließ sich nicht herunterladen" });
  p.start(true); release();
  expect(await wait(() => p.job()!.phase === "failed")).toBe(true);
  expect(p.job()!.error).toBe("Chrome ließ sich nicht herunterladen");
  expect(calls).toEqual(["browser-on"]);
});

test("Einschalten: Chrome startet, antwortet aber nicht", async () => {
  const { p, calls, release } = power({ ready: () => false });
  p.start(true); release();
  expect(await wait(() => p.job()!.phase === "failed")).toBe(true);
  expect(p.job()!.error).toContain("antwortet aber nicht");
  expect(calls).toEqual(["browser-on"]);
});

test("Einschalten: wartet, bis Chrome antwortet", async () => {
  let n = 0;
  const { p, release } = power({ ready: () => ++n > 5 });
  p.start(true); release();
  expect(await wait(() => p.job()!.phase === "done")).toBe(true);
  expect(n).toBeGreaterThan(5);
});

test("Ausschalten: Container weg, dann Agents vom Browser trennen", async () => {
  const { p, calls, release } = power();
  p.start(false);
  expect(p.job()!.phase).toBe("stop");
  release();
  expect(await wait(() => p.job()!.phase === "done")).toBe(true);
  expect(calls).toEqual(["browser-off", "after:false"]);
});

test("Während ein Vorgang läuft, kein zweiter", async () => {
  const { p, release } = power();
  p.start(true);
  expect(() => p.start(false)).toThrow(PowerError);
  release();
  expect(await wait(() => p.job()!.phase === "done")).toBe(true);
  expect(() => p.start(false)).not.toThrow();
});
