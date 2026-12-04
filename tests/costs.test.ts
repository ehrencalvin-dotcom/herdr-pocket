import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { CostIndex, dayKey, startOfDay } from "../server/costs.ts";

const NOW = new Date(2026, 10, 25, 15, 0).getTime();
const at = (daysAgo: number, h = 10) => new Date(new Date(NOW).setHours(h, 0, 0, 0) - daysAgo * 86400_000).toISOString();
// Opus 5.5: 4 $ je Million Input, also 1 Mio Input = 4 $; Haiku 5.5 über 100k Tokens fünffach: 0,5 Mio = 0,25 $
const A = (id: string, ts: string, cwd: string, mio = 1, model = "claude-opus-5-5") =>
  JSON.stringify({ type: "assistant", timestamp: ts, cwd, message: { id, model, usage: { input_tokens: mio * 1e6, output_tokens: 0 }, content: [] } });

let root = "";
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "herdr-costs-"));
  mkdirSync(join(root, "-h-src-app", "s1", "subagents"), { recursive: true });
  mkdirSync(join(root, "-h-src-web"), { recursive: true });
  writeFileSync(join(root, "-h-src-app", "s1.jsonl"), [
    A("m1", at(0), "/h/src/app"),
    // Zweite Zeile derselben Antwort: zählt nur einmal, die letzte gilt
    A("m1", at(0), "/h/src/app", 2),
    A("m2", at(2), "/h/src/app"),
    A("alt", at(9), "/h/src/app", 5),
    JSON.stringify({ type: "user", timestamp: at(0), message: { content: "usage assistant" } }),
  ].join("\n") + "\n");
  writeFileSync(join(root, "-h-src-app", "s1", "subagents", "agent-x.jsonl"), A("sub1", at(1), "/h/src/app", 0.5, "claude-haiku-5-5") + "\n");
  writeFileSync(join(root, "-h-src-web", "s2.jsonl"), A("w1", at(0, 9), "/h/src/web", 0.25) + "\n" + A("w0", at(0, 8), "/h/src/web/.claude/worktrees/agent-abc", 0) + "\n" + '{"type":"assistant","halb');
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("report: je Tag, Projekt, Sitzung (mit Subagents) und Modell, Vorzeitraum getrennt", async () => {
  const ix = new CostIndex(root);
  await ix.refresh();
  const r = ix.report(7, NOW);
  expect(r.from).toBe(startOfDay(NOW) - 6 * 86400_000);
  expect(r.total).toBeCloseTo(8 + 4 + 0.25 + 1, 5);
  expect(r.msgs).toBe(5);
  expect(r.byDay.length).toBe(7);
  expect(r.byDay[6]).toMatchObject({ day: dayKey(NOW), cost: 9 });
  expect(r.byDay[6].top).toEqual([{ project: "app", cost: 8 }, { project: "web", cost: 1 }]);
  // Der Worktree eines Subagents zählt zu "web", nicht als eigenes Projekt
  expect(r.byProject.map(p => [p.project, Math.round(p.cost * 100) / 100])).toEqual([["app", 12.25], ["web", 1]]);
  expect(r.bySession[0]).toMatchObject({ sessionId: "s1", project: "app", cwd: "/h/src/app" });
  expect(r.bySession[0].sub).toBeCloseTo(0.25, 5);
  expect(r.byModel.map(m => m.model)).toEqual(["claude-opus-5-5", "claude-haiku-5-5"]);
  expect(ix.report(14, NOW).prevTotal).toBe(0);
  // Ein Tag: Vorzeitraum ist gestern (nur der Subagent), zwei Tage weiter liegt die alte Antwort (20 $) im Vorzeitraum
  expect(ix.report(1, NOW).prevTotal).toBeCloseTo(0.25, 5);
  expect(ix.report(7, NOW + 2 * 86400_000).prevTotal).toBeCloseTo(20, 5);
});

test("refresh liest nur Neues; angefangene letzte Zeile zählt erst, wenn sie fertig ist", async () => {
  const ix = new CostIndex(root, 0);
  await ix.refresh();
  const before = ix.report(7, NOW).total;
  appendFileSync(join(root, "-h-src-web", "s2.jsonl"), "\n" + A("w2", at(0, 11), "/h/src/web", 0.5) + "\n");
  await ix.refresh();
  expect(ix.report(7, NOW).total).toBeCloseTo(before + 2, 5);
});

test("report über eine Zeitumstellung: Zeitraum beginnt um Mitternacht Ortszeit, Tage zählen alles", () => {
  const tz = process.env.TZ;
  process.env.TZ = "Europe/Berlin";
  try {
    const now = new Date(2026, 2, 31, 15, 0).getTime();   // 29.03. hatte nur 23 Stunden
    const r = new CostIndex(root).report(7, now);
    expect(r.from).toBe(new Date(2026, 2, 25).getTime());
    expect(r.byDay.map(d => d.day)).toEqual([25, 26, 27, 28, 29, 30, 31].map(d => dayKey(new Date(2026, 2, d, 12).getTime())));
  } finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
});
