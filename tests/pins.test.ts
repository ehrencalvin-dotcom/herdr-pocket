import { test, expect } from "bun:test";
import { pinKey, setPin, isPinned, followSessions } from "../server/pins.ts";

test("pinKey nimmt die Sitzung, sonst die Pane", () => {
  expect(pinKey({ id: "w1:p1", sessionId: "s1" })).toBe("s1");
  expect(pinKey({ id: "w1:p1", sessionId: null })).toBe("w1:p1");
});

test("setPin heftet an und löst, ohne Doppelte", () => {
  let l = setPin([], "s1", true);
  l = setPin(l, "s1", true);
  expect(l).toEqual(["s1"]);
  expect(isPinned(l, { id: "w1:p1", sessionId: "s1" })).toBe(true);
  expect(setPin(l, "s1", false)).toEqual([]);
});

test("Angeheftet bleibt auch, wenn die Pane-ID wechselt, aber die Sitzung gleich ist", () => {
  expect(isPinned(["s1"], { id: "w9:p4", sessionId: "s1" })).toBe(true);
});

test("Liste ist begrenzt, älteste fallen raus", () => {
  let l: string[] = [];
  for (let i = 0; i < 205; i++) l = setPin(l, "k" + i, true);
  expect(l.length).toBe(200);
  expect(l[0]).toBe("k5");
});

test("Neue Sitzung in derselben Pane (z. B. /clear) übernimmt den Pin", () => {
  const a = (sessionId: string | null, cwd = "/p") => ({ id: "w1:p1", sessionId, cwd });
  let r = followSessions(["s1"], {}, [a("s1")]);
  expect(r.list).toEqual(["s1"]);
  r = followSessions(r.list, r.seen, [a("s2")]);
  expect(r.list).toEqual(["s2"]);
  expect(r.seen["w1:p1"]).toEqual({ sid: "s2", cwd: "/p" });
});

test("Pin wandert nicht, wenn die Pane einem anderen Ordner gehört oder die alte Sitzung noch läuft", () => {
  let r = followSessions(["s1"], { "w1:p1": { sid: "s1", cwd: "/p" } }, [{ id: "w1:p1", sessionId: "s2", cwd: "/anders" }]);
  expect(r.list).toEqual(["s1"]);
  r = followSessions(["s1"], { "w1:p1": { sid: "s1", cwd: "/p" } }, [{ id: "w1:p1", sessionId: "s2", cwd: "/p" }, { id: "w2:p1", sessionId: "s1", cwd: "/p" }]);
  expect(r.list).toEqual(["s1"]);
});

test("Ohne Sitzung (kurz nach /clear) bleibt der letzte Stand gemerkt", () => {
  let r = followSessions(["s1"], { "w1:p1": { sid: "s1", cwd: "/p" } }, [{ id: "w1:p1", sessionId: null, cwd: "/p" }]);
  expect(r.seen["w1:p1"]).toEqual({ sid: "s1", cwd: "/p" });
  r = followSessions(r.list, r.seen, [{ id: "w1:p1", sessionId: "s2", cwd: "/p" }]);
  expect(r.list).toEqual(["s2"]);
});
