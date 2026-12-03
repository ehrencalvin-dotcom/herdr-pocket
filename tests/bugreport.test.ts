import { test, expect } from "bun:test";
import { redact, prepare, newIssueUrl, submit, ghReady } from "../server/bugreport.ts";

const ctx = { home: "/home/max", user: "max", host: "werkbank" };

test("Schwärzen: Schlüssel, Tokens, Adressen, Pfade, Nutzer und Rechner", () => {
  const t = [
    "key sk-ant-api03-abcdefghijklmnopqrstuv", "groq gsk_abcdefghijklmnop1234", "gh ghp_abcdefghijklmnopqrstuvwxyz0123",
    "tg 123456789:AAabcdefghijklmnopqrstuvwxyz0123456789", "Authorization: Bearer abcdefghijklmnop0123456789",
    "jwt eyJhbGciOiJI.eyJzdWIiOiIxMjM0.c2lnbmF0dXJlXzEyMw", "password=hunter2hunter2", "Mail an max.mustermann@firma.de",
    "Server 192.168.1.20 und 127.0.0.1", "Pfad /home/max/src/app und /home/anna/x", "Nutzer max auf werkbank",
    "https://user:pass@example.com/x", "commit 0123456789abcdef0123456789abcdef01234567",
  ].join("\n");
  const r = redact(t, ctx);
  for (const bad of ["sk-ant-api03", "gsk_abc", "ghp_abc", "AAabcdef", "abcdefghijklmnop0123456789", "eyJhbGci", "hunter2", "mustermann", "firma.de", "192.168", "/home/max", "anna", "werkbank", "user:pass"])
    expect(r).not.toContain(bad);
  expect(r).toContain("127.0.0.1");
  expect(r).toContain("~/src/app");
  expect(r).toContain("0123456789abcdef0123456789abcdef01234567");
  expect(r).toContain("<user> auf <host>");
});

test("Vorbereiten: Pflichtfelder, geschwärzter Text, Weg gh oder Webseite", () => {
  expect(() => prepare({ title: "x", text: "lang genug hier" }, "o/r", ctx, null)).toThrow("Titel");
  expect(() => prepare({ title: "Geht nicht", text: "kurz" }, "o/r", ctx, null)).toThrow("beschreiben");
  const p = prepare({ title: "Fehler bei max", text: "Absturz in /home/max/src", diag: "App: abc\nsk-ant-xyzxyzxyzxyzxyz" }, "o/r", ctx, null);
  expect(p.via).toBe("gh");
  expect(p.title).toBe("Fehler bei <user>");
  expect(p.body).toContain("Absturz in ~/src");
  expect(p.body).toContain("<details><summary>Diagnose</summary>");
  expect(p.body).not.toContain("sk-ant-xyz");
  expect(prepare({ title: "Geht nicht", text: "Beschreibung hier" }, "o/r", ctx, "gh ist nicht angemeldet")).toMatchObject({ via: "web", why: "gh ist nicht angemeldet" });
});

test("Rückfallseite: vorausgefüllt und gekürzt, damit die Adresse nicht zu lang wird", () => {
  const u = newIssueUrl("o/r", "Titel ä", "x".repeat(20000));
  expect(u.startsWith("https://github.com/o/r/issues/new?title=Titel%20%C3%A4&body=")).toBe(true);
  expect(u.length).toBeLessThanOrEqual(7000);
  expect(decodeURIComponent(u)).toContain("(gekürzt)");
});

test("gh: angemeldet prüfen und Issue anlegen", async () => {
  const calls: string[][] = [];
  const exec = async (cmd: string[]) => { calls.push(cmd); return cmd[1] === "auth" ? { code: 1, out: "", err: "not logged in" } : { code: 0, out: "https://github.com/o/r/issues/7\n", err: "" }; };
  expect(await ghReady(exec as any, null)).toBe("gh ist nicht installiert");
  expect(await ghReady(exec as any, "/usr/bin/gh")).toBe("gh ist nicht angemeldet");
  const url = await submit(exec as any, "/usr/bin/gh", { repo: "o/r", title: "T", body: "B", via: "gh" });
  expect(url).toBe("https://github.com/o/r/issues/7");
  expect(calls.at(-1)).toEqual(["/usr/bin/gh", "issue", "create", "-R", "o/r", "--title", "T", "--body", "B"]);
});

test("Idee: Label enhancement, eigener Hinweis im Text, eigene Meldung bei zu kurzem Text", () => {
  expect(() => prepare({ title: "Dunkles Design", text: "kurz", kind: "idea" }, "o/r", ctx, null)).toThrow("wünschst");
  const p = prepare({ title: "Dunkles Design", text: "Bitte ein dunkles Design", kind: "idea" }, "o/r", ctx, null);
  expect(p.label).toBe("enhancement");
  expect(p.body).toContain("_Wunsch aus der App._");
  const f = prepare({ title: "Geht nicht", text: "Beschreibung hier" }, "o/r", ctx, null);
  expect([f.label, f.body.includes("_Gemeldet aus der App._")]).toEqual(["bug", true]);
  expect(newIssueUrl("o/r", "T", "B", 7000, "enhancement")).toBe("https://github.com/o/r/issues/new?title=T&labels=enhancement&body=B");
});

test("gh: Label mitgeben, ohne Rechte dafür ohne Label erneut anlegen", async () => {
  const calls: string[][] = [];
  const exec = async (cmd: string[]) => { calls.push(cmd); return cmd.includes("--label") ? { code: 1, out: "", err: "could not add label: 'enhancement' not found" } : { code: 0, out: "https://github.com/o/r/issues/8\n", err: "" }; };
  const url = await submit(exec as any, "gh", { repo: "o/r", title: "T", body: "B", via: "gh", label: "enhancement" });
  expect(url).toBe("https://github.com/o/r/issues/8");
  expect(calls.map(c => c.includes("--label"))).toEqual([true, false]);
});
