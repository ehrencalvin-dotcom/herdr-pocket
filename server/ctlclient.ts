// Aufträge an den Steuerdienst ctl (docker/ctl.sh) im Docker-Betrieb: Datei $STATE/ctl/request.json schreiben,
// auf $STATE/ctl/result.json mit derselben id warten. ctl hat als einziger Dienst den Docker-Socket.
import { mkdirSync, writeFileSync, renameSync, readFileSync, statSync } from "fs";
import { join } from "path";
import { randomBytes } from "crypto";

export type CtlCmd = "update-app" | "restart-app" | "restart-herdr" | "restart-browser" | "browser-on" | "browser-off";
const TAG = /^(sha-[0-9a-f]{7,40}|latest)$/;

export function ctlAvailable(stateDir: string, now = Date.now()): boolean {
  try { return now - statSync(join(stateDir, "ctl/alive")).mtimeMs < 30_000; } catch { return false; }
}

export async function ctlRequest(stateDir: string, cmd: CtlCmd, tag?: string, timeoutMs = 120_000): Promise<{ ok: boolean; msg: string }> {
  if (tag !== undefined && !TAG.test(tag)) return { ok: false, msg: "Ungültiger Tag" };
  const dir = join(stateDir, "ctl");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const id = randomBytes(16).toString("hex");
  const body = '{"id":"' + id + '","cmd":"' + cmd + '"' + (tag !== undefined ? ',"tag":"' + tag + '"' : "") + "}";
  const tmp = join(dir, ".request." + id);
  writeFileSync(tmp, body, { mode: 0o600 });
  renameSync(tmp, join(dir, "request.json"));
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    await Bun.sleep(200);
    try {
      const r = JSON.parse(readFileSync(join(dir, "result.json"), "utf8"));
      if (r?.id === id) return { ok: r.ok === true, msg: String(r.msg || "") };
    } catch {}
  }
  return { ok: false, msg: "ctl antwortet nicht" };
}
