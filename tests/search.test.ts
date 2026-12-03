import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { snippet, lineText, collect, searchTranscripts, SearchError } from "../server/search.ts";

const L = (o: any) => JSON.stringify(o);

test("snippet: Ausschnitt um den Treffer, Groß/klein egal", () => {
  expect(snippet("Das Cloudflare-Problem war der Tunnel", "cloudflare")).toBe("Das Cloudflare-Problem war der Tunnel");
  const long = "a ".repeat(100) + "TREFFER" + " b".repeat(100);
  const s = snippet(long, "treffer")!;
  expect(s.startsWith("…") && s.endsWith("…")).toBe(true);
  expect(s).toContain("TREFFER");
  expect(snippet("nichts", "x1")).toBeNull();
});

test("lineText: nur echte Nachrichten und Antworttexte", () => {
  expect(lineText({ type: "user", message: { content: "Hallo" } })).toEqual({ role: "du", text: "Hallo" });
  expect(lineText({ type: "user", isMeta: true, message: { content: "Hallo" } })).toBeNull();
  expect(lineText({ type: "user", message: { content: [{ type: "tool_result", content: "Hallo" }] } })).toBeNull();
  expect(lineText({ type: "user", message: { content: "<system-reminder>Hallo</system-reminder>" } })).toBeNull();
  expect(lineText({ type: "assistant", message: { content: [{ type: "text", text: "Antwort" }, { type: "tool_use", input: { x: "Hallo" } }] } })).toEqual({ role: "claude", text: "Antwort" });
  expect(lineText({ type: "assistant", isSidechain: true, message: { content: [{ type: "text", text: "Sub" }] } })).toBeNull();
});

test("collect: gruppiert nach Sitzung, neueste zuerst, Treffer nur im Text, höchstens drei je Sitzung", () => {
  const p1 = "/r/-home-a-src-app/s1.jsonl", p2 = "/r/-home-a-src-web/s2.jsonl";
  const lines = [
    p1 + ":" + L({ type: "user", cwd: "/home/a/src/app", timestamp: "2026-11-20T10:00:00Z", message: { content: "Tunnel kaputt" } }),
    p1 + ":" + L({ type: "assistant", cwd: "/home/a/src/app", timestamp: "2026-11-20T10:01:00Z", message: { content: [{ type: "tool_use", input: { cmd: "tunnel" } }] } }),
    p2 + ":" + L({ type: "assistant", cwd: "/home/a/src/web", timestamp: "2026-11-24T10:00:00Z", message: { content: [{ type: "text", text: "Der Tunnel läuft" }] } }),
    ...[1, 2, 3, 4].map(i => p2 + ":" + L({ type: "user", cwd: "/home/a/src/web", timestamp: "2026-11-2" + i + "T09:00:00Z", message: { content: "tunnel " + i } })),
    "kaputt",
  ];
  const r = collect(lines, "tunnel");
  expect(r.map(s => [s.sessionId, s.project])).toEqual([["s2", "web"], ["s1", "app"]]);
  expect(r[0].hits.length).toBe(3);
  expect(r[0].hits[0]).toMatchObject({ role: "claude", snippet: "Der Tunnel läuft" });
  expect(r[1].hits.length).toBe(1);
});

let root = "";
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "herdr-search-"));
  mkdirSync(join(root, "-home-a-src-app", "s1", "subagents"), { recursive: true });
  writeFileSync(join(root, "-home-a-src-app", "s1.jsonl"), [
    L({ type: "user", cwd: "/home/a/src/app", timestamp: "2026-11-20T10:00:00Z", message: { content: "Wo hatten wir das Grünkohl-Problem?" } }),
    L({ type: "assistant", cwd: "/home/a/src/app", timestamp: "2026-11-20T10:01:00Z", message: { content: [{ type: "text", text: "Nirgends" }] } }),
  ].join("\n") + "\n");
  writeFileSync(join(root, "-home-a-src-app", "s1", "subagents", "x.jsonl"), L({ type: "user", cwd: "/home/a/src/app", timestamp: "2026-11-20T10:00:00Z", message: { content: "Grünkohl im Subagent" } }) + "\n");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("searchTranscripts mit echtem rg: Umlaute, ohne Subagents, kurze Suche abgelehnt", async () => {
  const r = await searchTranscripts(root, "grünkohl");
  expect(r.truncated).toBe(false);
  expect(r.sessions.length).toBe(1);
  expect(r.sessions[0]).toMatchObject({ sessionId: "s1", cwd: "/home/a/src/app", project: "app" });
  expect(r.sessions[0].hits[0].snippet).toContain("Grünkohl-Problem");
  expect((await searchTranscripts(root, "gibtsnicht")).sessions).toEqual([]);
  await expect(searchTranscripts(root, "ab")).rejects.toThrow("Mindestens 3");
});

test("fehlt ripgrep, gibt es 503 mit verständlicher Meldung statt 500", async () => {
  const e: any = await searchTranscripts("/tmp", "hallo welt", "rg-gibt-es-nicht-xyz").catch(x => x);
  expect(e).toBeInstanceOf(SearchError);
  expect(e.status).toBe(503);
  expect(e.message).toContain("ripgrep");
});
