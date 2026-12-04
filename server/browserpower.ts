// Browser für die Agents an- und abschalten (Docker-Betrieb): ctl lädt das Chrome-Image und startet den Container
// (browser-on) bzw. entfernt ihn (browser-off). Danach verbindet die App die Agents mit dem Browser (MCP-Server) oder
// trennt sie. Ein Vorgang zur Zeit; Fortschritt aus $STATE/ctl/browser.log, das ctl während des Downloads schreibt.
import { readFileSync } from "fs";
import { join } from "path";

export class PowerError extends Error { constructor(public status: number, msg: string) { super(msg); } }
export type PowerPhase = "pull" | "start" | "connect" | "stop" | "done" | "failed";
export interface PowerJob { on: boolean; phase: PowerPhase; percent: number | null; error: string | null; startedAt: number; endedAt: number | null }

// Fortschritt von docker pull ohne Terminal: je Schicht der letzte Zustand, fertige zählen ganz, geladene fast
const LAYER = /^([0-9a-f]{12}): (.+)$/;
const WEIGHT: [RegExp, number][] = [[/^(Pull complete|Already exists)/, 1], [/^Extracting/, 0.8], [/^(Download complete|Verifying Checksum)/, 0.7]];
export function pullProgress(log: string): number | null {
  if (/^Status: (Downloaded newer image|Image is up to date)/m.test(log)) return 100;
  const layers = new Map<string, number>();
  for (const line of log.split("\n")) {
    const m = line.trim().match(LAYER);
    if (!m) continue;
    const w = WEIGHT.find(([re]) => re.test(m[2]))?.[1] ?? 0;
    layers.set(m[1], Math.max(layers.get(m[1]) ?? 0, w));
  }
  if (!layers.size) return null;
  let sum = 0; for (const v of layers.values()) sum += v;
  return Math.round(sum / layers.size * 100);
}

type Ctl = (cmd: "browser-on" | "browser-off") => Promise<{ ok: boolean; msg: string }>;
export class BrowserPower {
  private cur: PowerJob | null = null;
  private running = false;
  constructor(private o: {
    stateDir: string; ctl: Ctl;
    ready: () => Promise<boolean>;            // antwortet Chrome (DevTools)?
    after: (on: boolean) => Promise<void>;    // Agents verbinden bzw. trennen, Schalter speichern
    readyTimeoutMs?: number; readyEveryMs?: number;
  }) {}

  private log(): string { try { return readFileSync(join(this.o.stateDir, "ctl", "browser.log"), "utf8").slice(-200_000); } catch { return ""; } }

  job(): PowerJob | null {
    const j = this.cur;
    if (!j) return null;
    // Während ctl arbeitet, steht die Phase in seinem Protokoll
    if (this.running && (j.phase === "pull" || j.phase === "start")) {
      const log = this.log();
      const ph = [...log.matchAll(/^phase (pull|start)$/gm)].pop()?.[1] as PowerPhase | undefined;
      if (ph) j.phase = ph;
      j.percent = j.phase === "pull" ? pullProgress(log) : null;
    }
    return { ...j };
  }

  start(on: boolean): PowerJob {
    if (this.running) throw new PowerError(409, "Der Browser wird gerade umgeschaltet");
    this.running = true;
    const j: PowerJob = { on, phase: on ? "pull" : "stop", percent: null, error: null, startedAt: Date.now(), endedAt: null };
    this.cur = j;
    void this.run(j).finally(() => { this.running = false; j.endedAt = Date.now(); });
    return { ...j };
  }

  private async run(j: PowerJob): Promise<void> {
    const fail = (msg: string) => { j.phase = "failed"; j.percent = null; j.error = msg; };
    try {
      const r = await this.o.ctl(j.on ? "browser-on" : "browser-off");
      if (!r.ok) return fail(r.msg || "Das ging nicht");
      if (j.on) {
        j.phase = "connect"; j.percent = null;
        const end = Date.now() + (this.o.readyTimeoutMs ?? 120_000);
        let up = false;
        while (!(up = await this.o.ready().catch(() => false)) && Date.now() < end) await Bun.sleep(this.o.readyEveryMs ?? 1000);
        if (!up) return fail("Chrome läuft, antwortet aber nicht. Im Tab Einstellungen, Browser neu starten");
      }
      await this.o.after(j.on);
      j.phase = "done";
    } catch (e: any) { fail(String(e?.message || e).slice(0, 300)); }
  }
}
