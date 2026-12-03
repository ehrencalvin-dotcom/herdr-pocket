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
