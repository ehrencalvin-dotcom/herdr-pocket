import { test, expect } from "bun:test";
import { pickSleepers, addSleeper, dropAwake, SLEEP_HOURS, type Candidate, type Sleeper } from "../server/sleep.ts";

const H = 3_600_000, NOW = 1_800_000_000_000;
const cand = (o: Partial<Candidate> = {}): Candidate => ({ id: "w1:p1", kind: "claude", status: "done", sessionId: "s1", pinned: false, queue: 0, lastActive: NOW - 13 * H, since: NOW - 13 * H, ...o });
const sl = (o: Partial<Sleeper> = {}): Sleeper => ({ sessionId: "s1", cwd: "/x", project: "x", title: "T", ws: "w1", model: null, effort: null, mode: null, sleptAt: NOW, lastActive: NOW - H, auto: true, ...o });

test("nach der eingestellten Zeit ohne Nachricht wird ein fertiger Claude-Agent schlafen gelegt", () => {
  expect(pickSleepers([cand()], 12, NOW).map(a => a.id)).toEqual(["w1:p1"]);
  expect(pickSleepers([cand({ status: "idle" })], 12, NOW)).toHaveLength(1);
  expect(pickSleepers([cand({ lastActive: NOW - 11 * H })], 12, NOW)).toEqual([]);
});

test("nie schlafen legen: arbeitend, wartend, angeheftet, mit Warteschlange, ohne Sitzung, Agent ohne Fortsetzen, ausgeschaltet", () => {
  for (const o of [{ status: "working" }, { status: "blocked" }, { pinned: true }, { queue: 1 }, { sessionId: null }, { kind: "gemini" }] as Partial<Candidate>[])
    expect(pickSleepers([cand(o)], 12, NOW)).toEqual([]);
  expect(pickSleepers([cand()], 0, NOW)).toEqual([]);
});

test("ohne Verlauf zählt die Zeit seit dem letzten Statuswechsel", () => {
  expect(pickSleepers([cand({ lastActive: null, since: NOW - 13 * H })], 12, NOW)).toHaveLength(1);
  expect(pickSleepers([cand({ lastActive: null, since: NOW - H })], 12, NOW)).toEqual([]);
});

test("addSleeper ersetzt dieselbe Sitzung, neueste zuerst, höchstens 100", () => {
  let l = addSleeper([sl({ sessionId: "a" }), sl({ sessionId: "b" })], sl({ sessionId: "a", title: "neu" }));
  expect(l.map(s => s.sessionId)).toEqual(["a", "b"]);
  expect(l[0].title).toBe("neu");
  for (let i = 0; i < 120; i++) l = addSleeper(l, sl({ sessionId: "n" + i }));
  expect(l).toHaveLength(100);
  expect(l[0].sessionId).toBe("n119");
});

test("dropAwake entfernt Sitzungen, die wieder laufen", () => {
  expect(dropAwake([sl({ sessionId: "a" }), sl({ sessionId: "b" })], ["b", null]).map(s => s.sessionId)).toEqual(["a"]);
});

test("erlaubte Stufen", () => {
  expect(SLEEP_HOURS).toEqual([0, 2, 6, 12, 24, 48]);
});

test("Codex und opencode mit Sitzung dürfen schlafen", () => {
  expect(pickSleepers([cand({ kind: "codex" }), cand({ id: "w1:p2", kind: "opencode" })], 12, NOW)).toHaveLength(2);
});
