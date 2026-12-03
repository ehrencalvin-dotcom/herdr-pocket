// Kindprozesse mit verlässlichem Zeitlimit: eigene Prozessgruppe, beim Zeitlimit SIGTERM an die ganze Gruppe,
// nach einer Frist SIGKILL. Hält ein Enkelprozess stdout/stderr offen, wird nach dem Ende des Kindes nur noch
// kurz gelesen und dann zurückgegeben, statt ewig auf das Ende der Pipe zu warten.
import type { Subprocess } from "bun";

export type ProcResult = { code: number; out: string; err: string; timedOut: boolean };
export type ProcOpts = { cwd?: string; env?: Record<string, string | undefined>; timeoutMs?: number; graceMs?: number; drainMs?: number };

// Signal an die ganze Gruppe (das Kind ist Gruppenführer), sonst wenigstens an das Kind selbst
export function killGroup(p: { pid: number; kill: (s?: any) => void }, signal: NodeJS.Signals = "SIGTERM") {
  try { process.kill(-p.pid, signal); return; } catch {}
  try { p.kill(signal); } catch {}
}

// Zeitlimit scharf schalten: SIGTERM an die Gruppe, nach graceMs SIGKILL. Rückgabe: abschalten (nur vor dem Zeitlimit wirksam)
export function armTimeout(p: { pid: number; kill: (s?: any) => void }, ms: number, graceMs = 3000, onFire?: () => void): () => void {
  let fired = false;
  const t = setTimeout(() => {
    fired = true; onFire?.();
    killGroup(p, "SIGTERM");
    const k = setTimeout(() => killGroup(p, "SIGKILL"), graceMs);
    (k as any).unref?.();
  }, ms);
  return () => { if (!fired) clearTimeout(t); };
}

// Startet in eigener Prozessgruppe (detached), damit killGroup auch Enkel trifft
export function spawnGroup(cmd: string[], o: { cwd?: string; env?: Record<string, string | undefined>; stdin?: "ignore" | "pipe"; stdout?: "pipe" | "ignore"; stderr?: "pipe" | "ignore" } = {}): Subprocess<any, any, any> {
  return Bun.spawn(cmd, { cwd: o.cwd, env: o.env as any, stdin: o.stdin ?? "ignore", stdout: o.stdout ?? "pipe", stderr: o.stderr ?? "pipe", detached: true } as any);
}

// Liest einen Strom vollständig als UTF-8 (Zeichen über Chunk-Grenzen bleiben ganz); stop() bricht ab und liefert das Bisherige
function collect(s: ReadableStream<Uint8Array> | null | undefined) {
  const parts: string[] = [];
  const dec = new TextDecoder();
  if (!s) return { done: Promise.resolve(), text: () => "", stop: () => {} };
  const r = s.getReader();
  const done = (async () => {
    try { for (;;) { const { value, done } = await r.read(); if (done) break; parts.push(dec.decode(value, { stream: true })); } parts.push(dec.decode()); } catch {}
  })();
  return { done, text: () => parts.join(""), stop: () => { r.cancel().catch(() => {}); } };
}

// Befehl ausführen und Ausgabe einsammeln. Fehlt das Programm: code 127 und die Fehlermeldung in err
export async function runCmd(cmd: string[], o: ProcOpts = {}): Promise<ProcResult> {
  let p: Subprocess<any, any, any>;
  try { p = spawnGroup(cmd, { cwd: o.cwd, env: o.env }); } catch (e: any) { return { code: 127, out: "", err: String(e?.message || e), timedOut: false }; }
  let timedOut = false;
  const disarm = armTimeout(p, o.timeoutMs ?? 30_000, o.graceMs ?? 3000, () => { timedOut = true; });
  const out = collect(p.stdout as any), err = collect(p.stderr as any);
  const code = await p.exited;
  disarm();
  // Enkel mit geerbter Pipe: nur noch kurz nachlesen
  const drained = await Promise.race([Promise.all([out.done, err.done]).then(() => true), Bun.sleep(o.drainMs ?? 2000).then(() => false)]);
  if (!drained) { out.stop(); err.stop(); }
  return { code, out: out.text(), err: err.text(), timedOut };
}
