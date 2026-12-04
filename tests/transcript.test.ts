import { test, expect } from "bun:test";
import { parseTranscript, transcriptPath, readSession, patchLines } from "../server/transcript.ts";

const text = await Bun.file(import.meta.dir + "/fixtures/transcript.jsonl").text();

test("Feed hat die erwartete Reihenfolge, Meta-Nachrichten fehlen", () => {
  const s = parseTranscript(text);
  expect(s.feed.map(x => x.t)).toEqual(["user", "text", "tool", "tool", "diff", "tool", "tool"]);
  expect((s.feed[0] as any).v).toBe("Setz bitte Prio 1 um.");
});

test("Werkzeugstatus: ok, err und run ohne Ergebnis", () => {
  const tools = parseTranscript(text).feed.filter(x => x.t === "tool") as any[];
  expect(tools.find(t => t.k === "Read").s).toBe("ok");
  expect(tools.find(t => t.k === "Read").a).toBe("/home/alex/src/idlegame/docs/bericht.md");
  expect(tools.find(t => t.k === "Bash").s).toBe("err");
  expect(tools.find(t => t.k === "Bash").a).toBe("npm test -- offline");
  expect(tools.find(t => t.k === "Agent").s).toBe("run");
});

test("Edit mit structuredPatch wird diff mit Zählern", () => {
  const d = parseTranscript(text).feed.find(x => x.t === "diff") as any;
  expect(d.f).toBe("/home/alex/src/idlegame/src/offline.ts");
  expect(d.add).toBe(2);
  expect(d.del).toBe(1);
  expect(d.lines).toContain("+  return 1;");
});

test("Plan, Subagents, Kontext, Modell, Effort, Modus", () => {
  const s = parseTranscript(text);
  expect(s.plan).toEqual([["Offline-Fortschritt", "done"], ["Tutorial", "run"], ["Sounds", "todo"]]);
  expect(s.subs).toBe(1);
  expect(s.ctx).toBe(60);
  expect(s.model).toBe("claude-opus-5-5");
  expect(s.effort).toBe("high");
  expect(s.mode).toBe("auto");
  expect(s.changes.length).toBe(1);
});

test("leerer Verlauf", () => {
  const s = parseTranscript("");
  expect(s.feed).toEqual([]);
  expect(s.ctx).toBe(0);
});

test("transcriptPath ersetzt Sonderzeichen durch Minus", () => {
  expect(transcriptPath("/home/alex/src/herdr_mobileview", "abc").endsWith("/.claude/projects/-home-alex-src-herdr-mobileview/abc.jsonl")).toBe(true);
});

test("readSession liefert null, wenn die Datei fehlt", async () => {
  expect(await readSession("/gibt/es/nicht", "x")).toBeNull();
});

test("gültiges JSON mit fremder Form wirft nicht", () => {
  const weird = [
    JSON.stringify({ type: "assistant", message: { content: 5, usage: null } }),
    JSON.stringify({ type: "assistant", message: { content: [null, { type: "tool_use", id: "x", name: "TodoWrite", input: { todos: [null, { content: "a", status: "pending" }] } }] } }),
    JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "e1", name: "Edit", input: null }] } }),
    JSON.stringify({ type: "user", message: { content: [null, { type: "tool_result", tool_use_id: "e1" }] }, toolUseResult: { structuredPatch: [null, { lines: null }] } }),
    JSON.stringify({ type: "user", message: null }),
    JSON.stringify(null),
    JSON.stringify(42),
  ].join("\n");
  expect(() => parseTranscript(weird)).not.toThrow();
});

test("readTail liest nur das Ende ab einer Zeilengrenze", async () => {
  const { readTail } = await import("../server/transcript.ts");
  const f = require("os").tmpdir() + "/tail-" + Math.random().toString(36).slice(2) + ".jsonl";
  await Bun.write(f, Array.from({ length: 1000 }, (_, i) => JSON.stringify({ n: i })).join("\n") + "\n");
  const t = await readTail(f, 200);
  expect(t.length).toBeLessThanOrEqual(200);
  const first = t.split("\n")[0];
  expect(() => JSON.parse(first)).not.toThrow();
  expect(t.trim().endsWith('{"n":999}')).toBe(true);
});

test("Komprimierung: Zusammenfassung wird eigener Eintrag 'compact', nicht deine Nachricht", () => {
  const lines = [
    { type: "user", message: { role: "user", content: "Erste Frage" } },
    { type: "system", subtype: "compact_boundary", content: "Conversation compacted", compactMetadata: { trigger: "auto" } },
    { type: "user", isCompactSummary: true, isVisibleInTranscriptOnly: true, message: { role: "user", content: "This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.\n\n<system-reminder>\nintern\n</system-reminder>\nSummary:\n1. Ziel: App bauen\n\nIf you need specific details from before compaction (like exact code snippets), read the full transcript at: /x.jsonl\nContinue the conversation from where it left off." } },
    { type: "user", message: { role: "user", content: "Weiter" } },
  ].map(x => JSON.stringify(x)).join("\n");
  const f = parseTranscript(lines).feed;
  expect(f.map(x => x.t)).toEqual(["user", "compact", "user"]);
  expect(f[1]).toEqual({ t: "compact", trigger: "auto", v: "Summary:\n1. Ziel: App bauen" } as any);
});

test("Eingebettetes Bild: [Image #N] wird durch den Pfad aus der Meta-Zeile ersetzt", () => {
  const lines = [
    { type: "user", imagePasteIds: [1, 2], message: { role: "user", content: [{ type: "text", text: "[Image #1] und [Image #2] schau mal" }, { type: "image", source: { type: "base64", data: "x" } }, { type: "image", source: { type: "base64", data: "y" } }] } },
    { type: "user", isMeta: true, message: { role: "user", content: [{ type: "text", text: "[Image: source: /home/alex/bilder/a.jpg]" }, { type: "text", text: "[Image: source: /home/alex/bilder/b.png]" }] } },
    { type: "user", message: { role: "user", content: "[Image #1] ohne Meta" } },
  ].map(x => JSON.stringify(x)).join("\n");
  const f = parseTranscript(lines).feed;
  expect(f).toEqual([
    { t: "user", v: "/home/alex/bilder/a.jpg und /home/alex/bilder/b.png schau mal" },
    { t: "user", v: "[Image #1] ohne Meta" },
  ] as any);
});

test("Letzte Aktivität: Zeit der letzten echten Nachricht, nicht der Zeilen beim Fortsetzen nach Neustart", () => {
  const lines = [
    { type: "user", timestamp: "2026-11-20T18:00:00.000Z", message: { role: "user", content: "Hallo" } },
    { type: "assistant", timestamp: "2026-11-20T18:01:00.000Z", message: { role: "assistant", content: [{ type: "text", text: "Hi" }] } },
    { type: "system", subtype: "turn_duration", timestamp: "2026-11-20T18:01:01.000Z" },
    { type: "system", subtype: "informational", timestamp: "2026-11-21T03:00:52.000Z" },
    { type: "user", isMeta: true, timestamp: "2026-11-21T03:00:53.000Z", message: { role: "user", content: "intern" } },
    { type: "derived-from" },
    { type: "user", timestamp: "2026-11-21T03:01:11.000Z", message: { role: "user", content: "<task-notification>\n<status>stopped</status>\n</task-notification>" } },
  ].map(x => JSON.stringify(x)).join("\n");
  expect(parseTranscript(lines).last).toBe(Date.parse("2026-11-20T18:01:00.000Z"));
  expect(parseTranscript("").last).toBe(0);
});

test("Nachricht, die während der Arbeit nachgereicht wurde, erscheint im Chat (nur vom Menschen)", () => {
  const L = (o: any) => JSON.stringify(o);
  const t = [
    L({ type: "user", timestamp: "2026-11-21T22:50:00Z", message: { role: "user", content: "Erste Frage" } }),
    L({ type: "assistant", timestamp: "2026-11-21T22:50:10Z", message: { model: "m", content: [{ type: "text", text: "Ich schaue nach." }] } }),
    L({ type: "attachment", timestamp: "2026-11-21T22:51:06Z", attachment: { type: "queued_command", prompt: "Und bitte auch das hier", commandMode: "prompt", origin: { kind: "human" }, humanTurn: true } }),
    L({ type: "attachment", timestamp: "2026-11-21T22:51:07Z", attachment: { type: "queued_command", prompt: "<task-notification>x</task-notification>", commandMode: "task-notification", origin: { kind: "task-notification" } } }),
    L({ type: "attachment", timestamp: "2026-11-21T22:51:08Z", attachment: { type: "queued_command", prompt: "Nachricht einer anderen Sitzung", commandMode: "prompt", origin: { kind: "peer" } } }),
  ].join("\n");
  const s = parseTranscript(t);
  expect(s.feed.filter(x => x.t === "user").map(x => (x as any).v)).toEqual(["Erste Frage", "Und bitte auch das hier"]);
  expect(s.last).toBe(Date.parse("2026-11-21T22:51:06Z"));
});

test("Eingereihte, noch nicht aufgenommene Nachrichten stehen in pending", () => {
  const L = (o: any) => JSON.stringify(o);
  const q = (operation: string, content?: string, reason?: string) => L({ type: "queue-operation", operation, timestamp: "2026-11-21T22:51:00Z", ...(content !== undefined ? { content } : {}), ...(reason ? { reason } : {}) });
  const t = [
    L({ type: "user", timestamp: "2026-11-21T22:50:00Z", message: { role: "user", content: "Los" } }),
    q("enqueue", "schon aufgenommen"), q("remove", "schon aufgenommen", "absorbed_mid_turn"),
    q("enqueue", "erste wartende"), q("dequeue"),
    q("enqueue", "<task-notification>x</task-notification>"),
    q("enqueue"),
    q("enqueue", "noch offen"),
  ].join("\n");
  expect(parseTranscript(t).pending).toEqual(["noch offen"]);
  // Ohne Text eingereiht, mit Text entfernt: darf keinen anderen Eintrag hängen lassen
  const t2 = [q("enqueue"), q("remove", "<agent-message from=\"a\">", "absorbed_mid_turn"), q("enqueue", "Anmeldedaten"), q("dequeue")].join("\n");
  expect(parseTranscript(t2).pending).toEqual([]);
});

test("openTool: offenes Werkzeug am Ende (z. B. Frage), null sobald ein Ergebnis da ist", () => {
  const ask = JSON.stringify({ type: "assistant", timestamp: "2026-11-22T00:00:00Z", message: { model: "m", content: [{ type: "tool_use", id: "q1", name: "AskUserQuestion", input: { questions: [] } }] } });
  expect(parseTranscript(ask).openTool).toBe("AskUserQuestion");
  const res = JSON.stringify({ type: "user", timestamp: "2026-11-22T00:00:01Z", message: { content: [{ type: "tool_result", tool_use_id: "q1", content: "ok" }] } });
  expect(parseTranscript(ask + "\n" + res).openTool).toBe(null);
  expect(parseTranscript("").openTool).toBe(null);
});

test("dropped: von einem Hook verworfene Nachricht, weg sobald danach eine Nachricht durchging", () => {
  const reason = "cache-tax: the prompt cache went cold 10h44m ago. Sending this re-writes up to 128,990 tokens at $8/MTok = $1.03 (a warm turn would have cost $0.03). Send it again to pay it, and keepwarm will then hold the cache for 3h00m. Or /clear and start from a note.";
  const drop = JSON.stringify({ type: "system", subtype: "informational", uuid: "d1", timestamp: "2026-11-23T07:12:26.897Z", content: "Prompt dropped by a hook: " + reason, level: "warning",
    promptSubmitEnding: { ending: { kind: "dropped_by_hook", reason }, promptKept: false } });
  const notice = JSON.stringify({ type: "system", subtype: "informational", uuid: "n1", timestamp: "2026-11-23T03:01:33Z", content: "cache-tax: resuming cold.", level: "notice" });
  expect(parseTranscript(notice + "\n" + drop).dropped).toEqual({ id: "d1", at: Date.parse("2026-11-23T07:12:26.897Z"), reason });
  const user = JSON.stringify({ type: "user", timestamp: "2026-11-23T07:12:55Z", message: { role: "user", content: "Nochmal" } });
  expect(parseTranscript(drop + "\n" + user).dropped).toBe(null);
  expect(parseTranscript(notice).dropped).toBe(null);
});

test("/model und /effort im Terminal gelten sofort, die nächste Antwort wieder danach", () => {
  const L = (o: any) => JSON.stringify(o);
  const a = (ts: string, model: string) => L({ type: "assistant", timestamp: ts, message: { model, content: [{ type: "text", text: "ok" }] } });
  const out = (ts: string, t: string) => L({ type: "user", timestamp: ts, message: { content: "<local-command-stdout>" + t + "</local-command-stdout>" } });
  let i = parseTranscript([a("2026-11-26T10:00:00Z", "claude-opus-5-5"), out("2026-11-26T10:01:00Z", "Set model to `Sonnet 5.5` and saved as your default for new sessions"), out("2026-11-26T10:01:30Z", "Set effort level to low (saved as your default for new sessions): Quick")].join("\n"));
  expect(i.model).toBe("claude-sonnet-5-5");
  expect(i.effort).toBe("low");
  expect(i.cfgAt).toBe(Date.parse("2026-11-26T10:01:30Z"));
  i = parseTranscript([out("2026-11-26T10:01:00Z", "Set model to `claude-opus-5`"), a("2026-11-26T10:02:00Z", "claude-fable-5-2")].join("\n"));
  expect(i.model).toBe("claude-fable-5-2");
  expect(i.cfgAt).toBe(Date.parse("2026-11-26T10:02:00Z"));
});

test("patchLines: Abschnitte mit Kopfzeile und Kontext, neue Datei komplett als hinzugefügt", () => {
  expect(patchLines({ structuredPatch: [{ oldStart: 3, oldLines: 2, newStart: 3, newLines: 2, lines: [" a", "-b", "+c"] }] })).toEqual(["@@ -3,2 +3,2 @@", " a", "-b", "+c"]);
  expect(patchLines({ type: "create", content: "x\ny\n", structuredPatch: [] })).toEqual(["@@ -0,0 +1,2 @@", "+x", "+y"]);
  expect(patchLines({ structuredPatch: [] })).toEqual([]);
  expect(patchLines({})).toBeNull();
});

test("readSlim: große Bilder und api-request-blob verdrängen den Verlauf nicht", async () => {
  const { readSlim } = await import("../server/transcript.ts");
  const f = require("os").tmpdir() + "/slim-" + Math.random().toString(36).slice(2) + ".jsonl";
  const big = "A".repeat(50_000);
  const img = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: [{ type: "image", source: { type: "base64", data: big } }] }] }, toolUseResult: { type: "image", file: { base64: big } } };
  const blob = { type: "api-request-blob", message: { role: "user", content: [{ type: "text", text: big }] } };
  const lines = [JSON.stringify({ type: "user", message: { role: "user", content: "Erste Frage" } })];
  for (let i = 0; i < 20; i++) lines.push(JSON.stringify(img), JSON.stringify(blob));
  await Bun.write(f, lines.join("\n") + "\n");
  const t = await readSlim(f, 20_000);
  expect(t.length).toBeLessThan(20_000);
  expect(t).not.toContain("api-request-blob");
  expect(parseTranscript(t).feed[0]).toEqual({ t: "user", v: "Erste Frage" });
  // Angehängte Zeilen werden nachgelesen
  const fs = require("fs");
  fs.appendFileSync(f, JSON.stringify({ type: "user", message: { role: "user", content: "Zweite Frage" } }) + "\n");
  const t2 = await readSlim(f, 20_000);
  expect(parseTranscript(t2).feed.filter(x => x.t === "user").map((x: any) => x.v)).toEqual(["Erste Frage", "Zweite Frage"]);
});

test("!-Befehl aus dem Terminal wird ein bash-Eintrag mit Zeit und Ausgabe", () => {
  const L = (o: any) => JSON.stringify(o);
  const t = [
    L({ type: "user", timestamp: "2026-12-02T22:47:17.843Z", message: { role: "user", content: "<bash-input> ping -c 1 192.168.30.1</bash-input>" } }),
    L({ type: "user", timestamp: "2026-12-02T22:47:19.960Z", message: { role: "user", content: "<bash-stdout>PING ok\n1 received\nTo x\n   a..b  main -&gt; main</bash-stdout><bash-stderr>warn &amp; mehr</bash-stderr>" } }),
    L({ type: "user", timestamp: "2026-12-02T22:48:00.000Z", message: { role: "user", content: "<bash-input>true</bash-input>" } }),
    L({ type: "user", timestamp: "2026-12-02T22:48:01.000Z", message: { role: "user", content: "<bash-stdout></bash-stdout><bash-stderr></bash-stderr>" } }),
    L({ type: "user", timestamp: "2026-12-02T22:49:00.000Z", message: { role: "user", content: "<bash-input>sleep 60</bash-input>" } }),
  ].join("\n");
  const f = parseTranscript(t).feed as any[];
  expect(f.map(x => x.t)).toEqual(["bash", "bash", "bash"]);
  expect(f[0]).toEqual({ t: "bash", cmd: "ping -c 1 192.168.30.1", at: Date.parse("2026-12-02T22:47:17.843Z"), out: "PING ok\n1 received\nTo x\n   a..b  main -> main", err: "warn & mehr" });
  expect(f[1].out).toBe("");
  expect(f[1].err).toBeUndefined();
  expect(f[2].out).toBeUndefined();
});

test("antworten-Block wird aus dem Text gelöst und zu opts, ungültiger bleibt stehen", async () => {
  const { splitAnswers } = await import("../server/transcript.ts");
  const blk = '```antworten\n[{"label": "Ja, beides", "text": "Ja, mach beides."},\n {"label": "Nein", "text": "Nein."}, {"label": "", "text": "x"}]\n```';
  expect(splitAnswers("Soll ich?\n\n" + blk)).toEqual({ v: "Soll ich?", opts: [{ label: "Ja, beides", text: "Ja, mach beides." }, { label: "Nein", text: "Nein." }] });
  expect(splitAnswers("Text ohne Block")).toEqual({ v: "Text ohne Block" });
  const kaputt = "Soll ich?\n```antworten\n[kein json\n```";
  expect(splitAnswers(kaputt)).toEqual({ v: kaputt });
  const L = (o: any) => JSON.stringify(o);
  const f = parseTranscript(L({ type: "assistant", timestamp: "2026-12-03T08:00:00Z", message: { role: "assistant", content: [{ type: "text", text: "Soll ich?\n\n" + blk }] } })).feed as any[];
  expect(f).toEqual([{ t: "text", at: Date.parse("2026-12-03T08:00:00Z"), v: "Soll ich?", opts: [{ label: "Ja, beides", text: "Ja, mach beides." }, { label: "Nein", text: "Nein." }] }]);
});

test("readSlim: halbes UTF-8-Zeichen am Dateiende verschiebt die Leseposition nicht", async () => {
  const { readSlim } = await import("../server/transcript.ts");
  const { mkdtempSync, writeFileSync, appendFileSync } = await import("fs");
  const { tmpdir } = await import("os");
  const f = (await import("path")).join(mkdtempSync((await import("path")).join(tmpdir(), "slim-")), "s.jsonl");
  writeFileSync(f, '{"a":"eins"}\n');
  await readSlim(f);
  const line = Buffer.from('{"a":"größer"}\n');
  const cut = line.indexOf(0xc3) + 1;   // mitten im ö
  appendFileSync(f, line.subarray(0, cut));
  expect(await readSlim(f)).toBe('{"a":"eins"}\n');
  appendFileSync(f, line.subarray(cut));
  expect(await readSlim(f)).toBe('{"a":"eins"}\n{"a":"größer"}\n');
});

// Jede Nachricht im Chat zeigt ihre Zeit: deine Nachrichten und die Antworten des Agents tragen at aus dem Verlauf
test("Claude: Nachrichten und Antworten tragen ihre Zeit", () => {
  const t = [
    { type: "user", timestamp: "2026-12-04T10:00:00.000Z", message: { role: "user", content: "Hallo" }, uuid: "u1" },
    { type: "assistant", timestamp: "2026-12-04T10:00:05.000Z", message: { role: "assistant", content: [{ type: "text", text: "Hi" }, { type: "tool_use", id: "t1", name: "Read", input: { file_path: "/a" } }] }, uuid: "a1" },
    { type: "attachment", timestamp: "2026-12-04T10:00:09.000Z", attachment: { type: "queued_command", commandMode: "prompt", origin: { kind: "human" }, prompt: "Noch was" }, uuid: "q1" },
  ].map(x => JSON.stringify(x)).join("\n");
  const f = parseTranscript(t).feed as any[];
  expect(f.find(x => x.t === "user" && x.v === "Hallo").at).toBe(Date.parse("2026-12-04T10:00:00.000Z"));
  expect(f.find(x => x.t === "text").at).toBe(Date.parse("2026-12-04T10:00:05.000Z"));
  expect(f.find(x => x.t === "user" && x.v === "Noch was").at).toBe(Date.parse("2026-12-04T10:00:09.000Z"));
  expect(f.find(x => x.t === "tool").at).toBeUndefined();
});
