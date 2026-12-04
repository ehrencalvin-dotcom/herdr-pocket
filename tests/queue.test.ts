import { test, expect } from "bun:test";
import { PromptQueue } from "../server/queue.ts";
import { tmpdir } from "os";
import { join } from "path";

const file = () => join(tmpdir(), `queue-${Math.random().toString(36).slice(2)}.json`);

test("Queue liefert bei done die erste, beim nächsten done die zweite", () => {
  const q = new PromptQueue(file());
  q.push("p1", "eins"); q.push("p1", "zwei");
  expect(q.onStatus("p1", "working")).toBeNull();
  expect(q.onStatus("p1", "done")!.text).toBe("eins");
  expect(q.onStatus("p1", "idle")!.text).toBe("zwei");
  expect(q.onStatus("p1", "done")).toBeNull();
});

test("Einträge haben stabile IDs, Löschen per ID trifft den richtigen", () => {
  const f = file();
  const q = new PromptQueue(f);
  const a = q.push("p1", "A"); const b = q.push("p1", "B");
  q.onStatus("p1", "done");           // A geht automatisch raus
  expect(q.drop("p1", a.id)).toBe(false); // veraltete Ansicht will A verwerfen: B bleibt
  expect(q.list("p1").map(x => x.text)).toEqual(["B"]);
  expect(q.take("p1", b.id)!.text).toBe("B");
  expect(new PromptQueue(f).list("p1")).toEqual([]);
});

test("restore legt eine nicht zugestellte Nachricht vorne wieder hin", () => {
  const q = new PromptQueue(file());
  q.push("p1", "A"); q.push("p1", "B");
  const e = q.onStatus("p1", "done")!;
  q.restore("p1", e);
  expect(q.list("p1").map(x => x.text)).toEqual(["A", "B"]);
});

test("Queue speichert atomar mit 0600, auch wenn die Datei vorher offener war", () => {
  const f = file();
  require("fs").writeFileSync(f, "{}", { mode: 0o644 });
  const q = new PromptQueue(f);
  q.push("p1", "eins");
  expect(require("fs").statSync(f).mode & 0o777).toBe(0o600);
  expect(new PromptQueue(f).list("p1").map(e => e.text)).toEqual(["eins"]);
});

test("due: wartende Nachrichten bei Agents, die schon eine Weile fertig sind (Zustellung war gescheitert)", () => {
  const q = new PromptQueue(file());
  q.push("p1", "eins"); q.push("p2", "zwei"); q.push("p3", "drei");
  const now = 100_000;
  const agents = [
    { id: "p1", status: "done", since: now - 30_000 },     // lange fertig: nochmal versuchen
    { id: "p2", status: "idle", since: now - 5_000 },      // gerade erst fertig: der Statuswechsel kümmert sich
    { id: "p3", status: "working", since: now - 60_000 },  // arbeitet
    { id: "p4", status: "done", since: 0 },                // nichts in der Warteschlange
  ] as any[];
  expect(q.due(agents, now)).toEqual(["p1"]);
});

test("Zeitpunkt: Eintrag wartet bis 'at', auch wenn der Agent vorher fertig wird, und überlebt einen Neustart", () => {
  const f = file();
  const q = new PromptQueue(f);
  const T = 1_000_000;
  const e = q.push("p", "nach dem Limit weiter", T);
  expect(e.at).toBe(T);
  expect(q.onStatus("p", "done", T - 1)).toBeNull();
  expect(q.due([{ id: "p", status: "idle", since: 0 }], T - 1)).toEqual([]);
  expect(new PromptQueue(f).list("p")[0].at).toBe(T);
  expect(q.due([{ id: "p", status: "idle", since: 0 }], T)).toEqual(["p"]);
  expect(q.onStatus("p", "idle", T)?.text).toBe("nach dem Limit weiter");
});

test("Zeitpunkt: ein wartender Eintrag hält spätere ohne Zeit nicht auf", () => {
  const q = new PromptQueue(file());
  q.push("p", "später", 5000);
  q.push("p", "sofort");
  expect(q.onStatus("p", "done", 1000)?.text).toBe("sofort");
  expect(q.list("p").map(e => e.text)).toEqual(["später"]);
});

test("Eintrag mit Ordner geht nur an einen Agent im selben Ordner (Pane-ID neu vergeben)", () => {
  const f = join(tmpdir(), `q-cwd-${Date.now()}.json`);
  const q = new PromptQueue(f);
  q.push("w1:p2", "für A", undefined, "/home/a/src/a");
  // Anderer Agent unter derselben Pane-ID: nichts zustellen, Eintrag verwerfen und melden
  expect(q.onStatus("w1:p2", "idle", Date.now(), "/home/a/src/b")).toBeNull();
  expect(q.stale("w1:p2", "/home/a/src/b").map(e => e.text)).toEqual(["für A"]);
  expect(q.list("w1:p2")).toEqual([]);
  // Richtiger Ordner: zustellen; Einträge ohne Ordner (alt) gelten weiter
  q.push("w1:p2", "für A", undefined, "/home/a/src/a");
  q.push("w1:p2", "alt");
  expect(q.onStatus("w1:p2", "idle", Date.now(), "/home/a/src/a")!.text).toBe("für A");
  expect(q.onStatus("w1:p2", "idle", Date.now(), "/home/a/src/b")!.text).toBe("alt");
  // Ordner überlebt Speichern und Laden
  q.push("w1:p3", "x", Date.now() + 60_000, "/home/a/src/c");
  expect(new PromptQueue(f).list("w1:p3")[0].cwd).toBe("/home/a/src/c");
});

test("Ordnerbindung: Unterordner (Befehl läuft gerade dort) gilt als derselbe Agent, Namensvetter nicht", () => {
  const q = new PromptQueue(join(tmpdir(), `q-sub-${Date.now()}.json`));
  q.push("w1:p2", "a", undefined, "/home/a/src/app");
  expect(q.stale("w1:p2", "/home/a/src/app/web")).toEqual([]);
  expect(q.onStatus("w1:p2", "idle", Date.now(), "/home/a/src/app/web")!.text).toBe("a");
  q.push("w1:p2", "b", undefined, "/home/a/src/app/web");
  expect(q.onStatus("w1:p2", "idle", Date.now(), "/home/a/src/app")!.text).toBe("b");
  q.push("w1:p2", "c", undefined, "/home/a/src/app");
  expect(q.stale("w1:p2", "/home/a/src/app2").map(e => e.text)).toEqual(["c"]);
});
