import { test, expect } from "bun:test";
import { parseDialog, markOpencodeCursor, denyOption } from "../server/prompt.ts";
import { Actions } from "../server/actions.ts";
import type { Snapshot } from "../server/model.ts";

const F = (n: string) => Bun.file(import.meta.dir + "/fixtures/dialogs/" + n).text();
const cxApprove = await F("cx-approve.txt"), cxHooks = await F("cx-hooks.txt"), cxUpdate = await F("cx-update.txt");
const ocText = await F("oc-approve.txt"), ocRow = await F("oc-approve-row.ansi");

test("Codex-Freigabe: Frage, Befehl, drei Optionen ohne Tastenkürzel, Ablehnen ist Nein", () => {
  const d = parseDialog(cxApprove)!;
  expect(d.kind).toBe("permission");
  expect(d.question).toBe("Would you like to run the following command?");
  expect(d.detail).toContain("$ date");
  expect(d.options).toEqual(["Yes, proceed", "Yes, and don't ask again for commands that start with `date`", "No, and tell Codex what to do differently"]);
  expect(denyOption(d)).toBe(3);
});

test("Codex-Auswahl (Hooks, Update) wird zur Frage", () => {
  expect(parseDialog(cxHooks)).toMatchObject({ kind: "question", question: "Hooks need review", options: ["Review hooks", "Trust all and continue", "Continue without trusting (hooks won't run)"] });
  expect(parseDialog(cxUpdate)!.options[1]).toBe("Skip");
});

test("opencode-Freigabe: Knöpfe nebeneinander, Markierung aus den Farben", () => {
  expect(parseDialog(ocText)).toMatchObject({ kind: "permission", title: "opencode", detail: "$ ls -la .", options: ["Allow once", "Allow always", "Reject"], nav: "row", cursor: 1 });
  // Markierung auf "Reject" verschieben: Hintergrund tauschen
  const moved = ocRow.replace("48;2;245;167;66m Allow once", "48;2;30;30;30m Allow once").replace(/48;2;245;167;66mAllow once/, "48;2;30;30;30mAllow once").replace(/48;2;30;30;30mReject/, "48;2;245;167;66mReject");
  expect(parseDialog(markOpencodeCursor(ocText, moved))!.cursor).toBe(3);
  expect(parseDialog(markOpencodeCursor(ocText, ocRow))!.cursor).toBe(1);
});

const snap = (): Snapshot => ({ ok: true, spaces: [], shells: [], agents: [{ id: "w1:p1", kind: "opencode", ws: "w1", tab: "w1:t1", project: "x", cwd: "/x", title: "t", status: "blocked", sessionId: null, since: 0 }] });
function fake(text: string, ansi: string) {
  const calls: any[] = [];
  const fn = async (m: string, p: any) => { calls.push({ m, p }); if (m === "pane.read") return { read: { text: p.format === "ansi" ? ansi : text } }; return {}; };
  return { calls, fn };
}

test("opencode beantworten: vom markierten Knopf nach rechts zählen, dann Enter", async () => {
  const { calls, fn } = fake(ocText, ocRow);
  const a = new Actions(fn as any, snap);
  const d = (await a.dialog("w1:p1"))!;
  expect(d.deny).toBe(3);
  await a.answer("w1:p1", d.hash, 3);
  expect(calls.at(-1)).toEqual({ m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["right", "right", "enter"] } });
  await a.answer("w1:p1", d.hash, 1);
  expect(calls.at(-1).p.keys).toEqual(["enter"]);
});

test("Codex beantworten: Ziffer", async () => {
  const { calls, fn } = fake(cxApprove, "");
  const a = new Actions(fn as any, snap);
  await a.answer("w1:p1", parseDialog(cxApprove)!.hash, 1);
  expect(calls.at(-1)).toEqual({ m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["1"] } });
});

test("Fortsetzen: jeder Agent mit eigener Schreibweise", () => {
  expect(Actions.resumeArgs("claude", "s1")).toEqual(["--resume", "s1"]);
  expect(Actions.resumeArgs("codex", "s1")).toEqual(["resume", "s1"]);
  expect(Actions.resumeArgs("opencode", "ses_1")).toEqual(["--session", "ses_1"]);
});
