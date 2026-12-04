import { test, expect } from "bun:test";
import { activitySince, briefSince, briefPrompt, summarize, commitsSince, mapLimit, MAX_BACK, type BriefItem } from "../server/brief.ts";
import type { Exec } from "../server/git.ts";

const L = (o: any) => JSON.stringify(o);
const T = (h: number) => new Date(Date.UTC(2026, 10, 25, h)).toISOString();
const TEXT = [
  L({ type: "user", timestamp: T(1), message: { content: "Alt, vor dem Zeitpunkt" } }),
  L({ type: "user", timestamp: T(8), message: { content: "Bau den Login" } }),
  L({ type: "user", timestamp: T(8), isMeta: true, message: { content: "meta" } }),
  L({ type: "user", timestamp: T(8), message: { content: "<system-reminder>x</system-reminder>" } }),
  L({ type: "assistant", timestamp: T(9), message: { model: "claude-opus-5-5", usage: { input_tokens: 1000000, output_tokens: 0 }, content: [{ type: "text", text: "Mache ich." }, { type: "tool_use", name: "Edit", input: { file_path: "/p/a.ts" } }, { type: "tool_use", name: "Bash", input: {} }] } }),
  L({ type: "user", timestamp: T(9), message: { content: [{ type: "tool_result", content: "ok" }] } }),
  L({ type: "assistant", timestamp: T(10), isSidechain: true, message: { content: [{ type: "text", text: "Subagent" }] } }),
  L({ type: "assistant", timestamp: T(10), message: { content: [{ type: "tool_use", name: "Write", input: { file_path: "/p/b.ts" } }, { type: "tool_use", name: "Edit", input: { file_path: "/p/a.ts" } }, { type: "text", text: "Login ist fertig, Tests grün." }] } }),
].join("\n");

test("activitySince: zählt nur ab dem Zeitpunkt, ohne Meta, interne Zeilen, Werkzeugergebnisse und Subagents", () => {
  const a = activitySince(TEXT, Date.parse(T(5)));
  expect(a.prompts).toBe(1);
  expect(a.steps).toBe(4);
  expect(a.files).toEqual(["/p/a.ts", "/p/b.ts"]);
  expect(a.lastText).toBe("Login ist fertig, Tests grün.");
  expect(a.firstAt).toBe(Date.parse(T(8)));
  expect(a.lastAt).toBe(Date.parse(T(10)));
  expect(a.cost).toBeCloseTo(4, 5);
  expect(a.excerpt).toBe("Du: Bau den Login\n\nClaude: Mache ich.\n\nClaude: Login ist fertig, Tests grün.");
  expect(activitySince(TEXT, Date.parse(T(11))).lastAt).toBe(0);
});

test("briefSince: letztes Gelesen, höchstens drei Tage, sonst 12 Stunden", () => {
  const now = 1_000_000_000_000;
  expect(briefSince(now - 3600_000, now)).toBe(now - 3600_000);
  expect(briefSince(now - 10 * 86400_000, now)).toBe(now - MAX_BACK);
  expect(briefSince(null, now)).toBe(now - 12 * 3600_000);
});

const item = (o: Partial<BriefItem> = {}): BriefItem => ({ pane: "w1:p1", sessionId: "s1", cwd: "/p", project: "app", title: "Login", status: "done", sleeping: false,
  prompts: 1, steps: 2, files: ["/p/a.ts"], lastText: "", firstAt: 1, lastAt: 2, cost: 0, excerpt: "Du: x", commits: ["Login gebaut"], summary: null, ...o });

test("briefPrompt enthält Projekt, Commits, Dateinamen und den Auszug", () => {
  const p = briefPrompt(item());
  expect(p).toContain("\"app\"");
  expect(p).toContain("Commits: Login gebaut");
  expect(p).toContain("Geänderte Dateien: a.ts");
  expect(p).toContain("<auszug>\nDu: x\n</auszug>");
});

test("summarize: ruft claude -p mit Haiku ohne Werkzeuge und Sitzung, ersetzt Gedankenstriche, speichert zwischen", async () => {
  const calls: string[][] = [];
  const exec: Exec = async cmd => { calls.push(cmd); return { code: 0, out: "Login gebaut – Tests grün.\n", err: "" }; };
  expect(await summarize(exec, item(), 5)).toBe("Login gebaut, Tests grün.");
  expect(await summarize(exec, item(), 5)).toBe("Login gebaut, Tests grün.");
  expect(calls.length).toBe(1);
  expect(calls[0].slice(0, 2)).toEqual(["claude", "-p"]);
  expect(calls[0]).toContain("--no-session-persistence");
  expect(calls[0][calls[0].indexOf("--model") + 1]).toBe("haiku");
  const bad: Exec = async () => ({ code: 1, out: "", err: "Limit erreicht" });
  await expect(summarize(bad, item({ sessionId: "s2" }), 5)).rejects.toThrow("Limit erreicht");
});

test("commitsSince und mapLimit", async () => {
  const exec: Exec = async cmd => ({ code: 0, out: cmd.find(x => x.startsWith("--since=")) === "--since=@5" ? "Eins\nZwei\n" : "", err: "" });
  expect(await commitsSince(exec, "/p", 5000)).toEqual(["Eins", "Zwei"]);
  let live = 0, max = 0;
  const r = await mapLimit([1, 2, 3, 4, 5], 2, async x => { live++; max = Math.max(max, live); await Bun.sleep(5); live--; return x * 2; });
  expect(r).toEqual([2, 4, 6, 8, 10]);
  expect(max).toBe(2);
});

test("summarize: Text für claude -p steht hinter --", async () => {
  const calls: string[][] = [];
  const exec: Exec = async cmd => { calls.push(cmd); return { code: 0, out: "ok", err: "" }; };
  await summarize(exec, item({ sessionId: "s-strich" }), 7);
  expect(calls[0].at(-2)).toBe("--");
});
