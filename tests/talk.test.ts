import { test, expect } from "bun:test";
import { feedDigest, systemPrompt, feedSince, splitHandoff, safePrefix, Talk, type Proc } from "../server/talk.ts";

test("feedDigest: knapp, neueste Einträge bleiben, wenn es zu lang wird", () => {
  const feed: any[] = [{ t: "user", v: "Bau Login" }, { t: "tool", k: "Edit", a: "src/a.ts", s: "ok" }, { t: "diff", f: "src/a.ts", add: 3, del: 1, lines: [] }, { t: "text", v: "Fertig" }];
  expect(feedDigest(feed)).toBe("NUTZER: Bau Login\n  (Werkzeug Edit: src/a.ts)\n  (geändert src/a.ts +3 -1)\nAGENT: Fertig");
  const long = Array.from({ length: 50 }, (_, i) => ({ t: "text", v: "Eintrag " + i + " " + "x".repeat(100) }));
  const d = feedDigest(long as any, 1000);
  expect(d).toStartWith("… (ältere Einträge weggelassen)");
  expect(d).toContain("Eintrag 49");
  expect(d).not.toContain("Eintrag 0 ");
  expect(feedSince(feed, 3)).toBe("AGENT: Fertig");
  expect(feedSince(feed, 4)).toBe("");
});

test("systemPrompt: Regeln fürs Sprechen, Übergabe-Marke, Agent und Plan", () => {
  const p = systemPrompt({ project: "shop", cwd: "/h/shop", title: "Checkout", status: "working" }, { feed: [{ t: "user", v: "Mach Checkout" }], plan: [["A", "done"], ["B", "run"]] } as any);
  expect(p).toContain("<<AGENT:");
  expect(p).toContain("Projekt shop (/h/shop)");
  expect(p).toContain("[x] A\n[>] B");
  expect(p).toContain("NUTZER: Mach Checkout");
});

test("splitHandoff und safePrefix", () => {
  expect(splitHandoff("Mach ich, ich geb's weiter.\n<<AGENT: Führe die Tests aus und behebe Fehler.>>")).toEqual({ speak: "Mach ich, ich geb's weiter.", tasks: ["Führe die Tests aus und behebe Fehler."] });
  expect(splitHandoff("Nur reden.")).toEqual({ speak: "Nur reden.", tasks: [] });
  expect(safePrefix("Hallo <<AG")).toBe(6);
  expect(safePrefix("Hallo <")).toBe(6);
  expect(safePrefix("Hallo")).toBe(5);
});

function fakeProc(script: (msg: any) => string[]): { start: any; written: any[] } {
  const written: any[] = [];
  let push: (l: string) => void = () => {};
  const queue: string[] = []; let wake: (() => void) | null = null;
  push = l => { queue.push(l); wake?.(); };
  async function* lines() { while (true) { while (queue.length) yield queue.shift()!; await new Promise<void>(r => (wake = r)); wake = null; } }
  const proc: Proc = { write(l) { const m = JSON.parse(l); written.push(m); for (const out of script(m)) setTimeout(() => push(out), 1); }, lines: lines(), kill() {} };
  return { start: (model: string, system: string) => { written.push({ model, system }); return proc; }, written };
}
const delta = (t: string) => JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: t } } });

test("Talk: streamt Text, hält die Übergabe zurück und liefert sie am Ende", async () => {
  const { start, written } = fakeProc(() => [delta("Klar, "), delta("ich gebe es weiter. <<AG"), delta("ENT: Tests laufen lassen>>"), JSON.stringify({ type: "result", result: "Klar, ich gebe es weiter. <<AGENT: Tests laufen lassen>>" })]);
  const t = new Talk(start, "sonnet", "SYS", 0);
  const ev: any[] = [];
  await t.say("Lass die Tests laufen", e => ev.push(e));
  expect(written[0]).toEqual({ model: "sonnet", system: "SYS" });
  expect(written[1]).toEqual({ type: "user", message: { role: "user", content: "Lass die Tests laufen" } });
  const spoken = ev.filter(e => e.t === "delta").map(e => e.v).join("");
  expect(spoken).toBe("Klar, ich gebe es weiter. ");
  expect(ev.at(-1)).toEqual({ t: "done", text: "Klar, ich gebe es weiter.", tasks: ["Tests laufen lassen"] });
});

test("Talk: Nachrichten laufen nacheinander, abgebrochene liefern keine Wörter mehr", async () => {
  let n = 0;
  const { start } = fakeProc(m => { n++; return [delta("Antwort " + n), JSON.stringify({ type: "result", result: "Antwort " + n })]; });
  const t = new Talk(start, "haiku", "S", 0);
  const a: any[] = [], b: any[] = [];
  const p1 = t.say("eins", e => a.push(e), () => true);
  const p2 = t.say("zwei", e => b.push(e));
  await Promise.all([p1, p2]);
  expect(a.filter(e => e.t === "delta")).toEqual([]);
  expect(a.at(-1).t).toBe("done");
  expect(b.filter(e => e.t === "delta").map(e => e.v).join("")).toBe("Antwort 2");
});

test("fehlt claude, meldet das Gespräch das verständlich statt mit einem internen Fehler", async () => {
  const { startClaude, Talk } = await import("../server/talk.ts");
  const t = new Talk(startClaude("/tmp", { PATH: "/gibt/es/nicht" }), "haiku", "sys", 0);
  const ev: any[] = [];
  await t.say("Hallo", e => ev.push(e));
  expect(ev).toEqual([{ t: "error", v: "Claude lässt sich nicht starten (claude nicht gefunden)" }]);
});

test("Aufträge an den Agent nur aus einer Nachricht des Nutzers, nicht aus Begrüßung oder Fertig-Meldung", async () => {
  const { tasksToForward } = await import("../server/talk.ts");
  expect(tasksToForward(undefined, ["Tests laufen lassen"])).toEqual(["Tests laufen lassen"]);
  expect(tasksToForward("agent_done", ["rm -rf"])).toEqual([]);
  expect(tasksToForward("start", ["x"])).toEqual([]);
});
