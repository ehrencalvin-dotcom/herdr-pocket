// Live-Gespräch mit dem Kontext eines Agents: ein dauerhaft laufender "claude -p" im Stream-JSON-Modus (ohne Werkzeuge)
// spricht mit dir über das, was der Agent tut. Antworten kommen Wort für Wort; Aufträge für den Agent markiert er mit
// <<AGENT: …>>, die App schickt sie dann an den Agent. Je Agent ein Gespräch, nach 10 Minuten Ruhe wird es beendet.
import { langWord, langWordDat } from "./i18n.ts";
import type { FeedItem, SessionInfo } from "./transcript.ts";
import { spawnGroup, killGroup } from "./proc.ts";

const MAX_CTX = 40_000;
const clip = (s: string, n: number) => s.length > n ? s.slice(0, n) + " …" : s;

// Der Verlauf des Agents in knapper Form: was du wolltest, was er geschrieben und getan hat
export function feedDigest(feed: FeedItem[], max = MAX_CTX): string {
  const lines: string[] = [];
  for (const x of feed) {
    if (x.t === "user") lines.push("NUTZER: " + clip(x.v, 1500));
    else if (x.t === "text") lines.push("AGENT: " + clip(x.v, 2500));
    else if (x.t === "tool") lines.push("  (Werkzeug " + x.k + (x.a ? ": " + clip(x.a, 100) : "") + (x.s === "err" ? ", Fehler" : "") + ")");
    else if (x.t === "diff") lines.push("  (geändert " + x.f + " +" + x.add + " -" + x.del + ")");
    else if (x.t === "compact") lines.push("ZUSAMMENFASSUNG FRÜHERER ARBEIT: " + clip(x.v, 6000));
  }
  let out = "", n = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (n + lines[i].length > max) { out = "… (ältere Einträge weggelassen)\n" + out; break; }
    out = lines[i] + "\n" + out; n += lines[i].length + 1;
  }
  return out.trim();
}

export type AgentCtx = { project: string; cwd: string; title: string; status: string };

export function systemPrompt(a: AgentCtx, info: SessionInfo | null): string {
  const plan = info?.plan?.length ? "\nPlan des Agents:\n" + info.plan.map(([t, s]) => (s === "done" ? "[x] " : s === "run" ? "[>] " : "[ ] ") + t).join("\n") : "";
  return [
    "Du bist die Stimme im Sprachgespräch der herdr-App. Der Nutzer spricht mit dir über einen laufenden Coding-Agent (Claude Code, Codex oder opencode) und dessen Arbeit.",
    "Deine Antworten werden vorgelesen. Darum: " + langWord() + ", gesprochene Sprache, kurz (meist ein bis drei Sätze), keine Listen, kein Markdown, keine Codeblöcke, keine Emojis, Pfade und Befehle nur umschreiben oder sehr kurz nennen. Frag nach, wenn etwas unklar ist.",
    "Du selbst kannst nichts ausführen, nichts lesen und nichts ändern. Der Agent kann das. Wenn der Nutzer will, dass etwas getan, geprüft, geändert oder nachgesehen wird, formuliere einen klaren, vollständigen Auftrag an den Agent und schreib ihn ganz am Ende deiner Antwort in eine eigene Zeile: <<AGENT: der Auftrag>>. Sag vorher in einem kurzen Satz, dass du es an den Agent gibst. Den Auftrag liest niemand vor, schreib ihn also so, dass der Agent ihn ohne das Gespräch versteht. Gib nur Aufträge weiter, die der Nutzer wirklich will; bei Zweifeln frag kurz nach.",
    "Nachrichten in eckigen Klammern [ … ] sind Hinweise der App (zum Beispiel neuer Stand des Agents), nicht vom Nutzer.",
    "",
    "Agent: Projekt " + a.project + " (" + a.cwd + "), Sitzung „" + a.title + "“, Zustand: " + a.status + "." + plan,
    "",
    "Bisheriger Verlauf des Agents:",
    feedDigest(info?.feed || []) || "(noch leer)",
  ].join("\n");
}

// Neues seit dem letzten Stand: als Hinweis vor der nächsten Nutzernachricht
export function feedSince(feed: FeedItem[], from: number, max = 8000): string {
  return from < feed.length ? feedDigest(feed.slice(from), max) : "";
}

// Aufträge aus dem Text lösen; der Rest wird vorgelesen
const HANDOFF = /<<\s*AGENT:\s*([\s\S]*?)>>/g;
export function splitHandoff(text: string): { speak: string; tasks: string[] } {
  const tasks = [...text.matchAll(HANDOFF)].map(m => m[1].trim()).filter(Boolean);
  return { speak: text.replace(HANDOFF, "").replace(/\n{3,}/g, "\n\n").trim(), tasks };
}

// Aufträge an den Agent nur aus einer Antwort auf den Nutzer. Bei automatischen Anstößen der App (Begrüßung, Agent fertig)
// spricht niemand: ein dort erzeugtes <<AGENT: …>> (etwa aus Text im Verlauf des Agents) geht nicht an den Agent.
export function tasksToForward(event: unknown, tasks: string[]): string[] { return event ? [] : tasks; }

// Beim Streamen: alles vor einem (möglicherweise beginnenden) "<<" darf schon raus
export function safePrefix(text: string): number {
  const i = text.indexOf("<<");
  if (i >= 0) return i;
  return text.endsWith("<") ? text.length - 1 : text.length;
}

// error: der Prozess ließ sich gar nicht starten (z. B. claude fehlt), die Meldung geht an die App
export type Proc = { write(line: string): void; lines: AsyncIterable<string>; kill(): void; error?: string };
export type StartProc = (model: string, system: string) => Proc;

export function startClaude(cwd: string, env: Record<string, string | undefined>): StartProc {
  return (model, system) => {
    let p: ReturnType<typeof spawnGroup>;
    try {
      p = spawnGroup(["claude", "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--include-partial-messages", "--verbose",
        "--model", model, "--tools", "", "--setting-sources", "", "--strict-mcp-config", "--no-session-persistence", "--system-prompt", system],
        { cwd, env, stdin: "pipe", stderr: "ignore" });
    } catch {
      return { write: () => {}, lines: (async function* () {})(), kill: () => {}, error: "Claude lässt sich nicht starten (claude nicht gefunden)" };
    }
    async function* lines() {
      const dec = new TextDecoder(); let buf = "";
      for await (const chunk of p.stdout as any) {
        buf += dec.decode(chunk, { stream: true });
        let i; while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.trim()) yield l; }
      }
    }
    return { write: l => { try { const s = p.stdin as any; s.write(l + "\n"); s.flush(); } catch {} }, lines: lines(), kill: () => killGroup(p) };
  };
}

export type TalkEvent = { t: "delta"; v: string } | { t: "done"; text: string; tasks: string[] } | { t: "error"; v: string };

// Ein Gespräch: Nachrichten nacheinander, jede liefert ihre Ereignisse über einen Callback
export class Talk {
  private proc: Proc;
  private it: AsyncIterator<string>;
  private chain: Promise<unknown> = Promise.resolve();
  seen: number;
  last = Date.now();
  closed = false;
  constructor(start: StartProc, model: string, system: string, seen: number) {
    this.proc = start(model, system);
    this.it = this.proc.lines[Symbol.asyncIterator]();
    this.seen = seen;
  }
  say(text: string, on: (e: TalkEvent) => void, cancelled: () => boolean = () => false): Promise<void> {
    const job = this.chain.then(() => this.turn(text, on, cancelled));
    this.chain = job.catch(() => {});
    return job;
  }
  private async turn(text: string, on: (e: TalkEvent) => void, cancelled: () => boolean) {
    this.last = Date.now();
    this.proc.write(JSON.stringify({ type: "user", message: { role: "user", content: text } }));
    let full = "", sent = 0;
    while (true) {
      const r = await this.it.next();
      if (r.done) { this.closed = true; on({ t: "error", v: this.proc.error || "Gespräch wurde beendet" }); return; }
      let o: any; try { o = JSON.parse(r.value); } catch { continue; }
      if (o.type === "stream_event" && o.event?.type === "content_block_delta" && o.event.delta?.type === "text_delta") {
        full += o.event.delta.text;
        const upto = safePrefix(full);
        if (upto > sent && !cancelled()) { on({ t: "delta", v: full.slice(sent, upto) }); sent = upto; }
      } else if (o.type === "result") {
        const text = typeof o.result === "string" && o.result ? o.result : full;
        const { speak, tasks } = splitHandoff(text);
        if (!cancelled() && speak.length > sent && !text.includes("<<")) on({ t: "delta", v: speak.slice(sent) });
        on({ t: "done", text: speak, tasks });
        this.last = Date.now();
        return;
      }
    }
  }
  close() { this.closed = true; this.proc.kill(); }
}
