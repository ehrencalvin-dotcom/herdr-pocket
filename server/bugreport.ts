// Fehler melden oder Idee vorschlagen: Meldung mit optionalen Diagnosedaten als GitHub-Issue anlegen (Label bug bzw. enhancement).
// Weg 1: "gh issue create" mit dem angemeldeten GitHub-Konto dieses Rechners.
// Weg 2 (Rückfall): vorausgefüllte Seite "Neues Issue", die der Browser öffnet.
// Das Repo ist öffentlich: vor dem Senden wird alles Persönliche geschwärzt, und der Nutzer sieht vorher genau den Text.
import type { Exec } from "./git.ts";

export type Kind = "bug" | "idea";
export type Report = { title: string; text: string; diag?: string; kind?: Kind };
export type Prepared = { repo: string; title: string; body: string; via: "gh" | "web"; why?: string; label?: string };
export const kindOf = (v: unknown): Kind => (v === "idea" ? "idea" : "bug");
const LABEL: Record<Kind, string> = { bug: "bug", idea: "enhancement" };
export class ReportError extends Error { constructor(public status: number, msg: string) { super(msg); } }

const ESC = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Schlüssel, Tokens, Adressen und persönliche Pfade durch Platzhalter ersetzen
export function redact(t: string, ctx: { home?: string; user?: string; host?: string } = {}): string {
  let s = t;
  const rules: [RegExp, string][] = [
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "<privater-schlüssel>"],
    [/\bsk-ant-[\w-]{10,}/g, "<schlüssel>"],
    [/\bsk-[A-Za-z0-9_-]{20,}/g, "<schlüssel>"],
    [/\bgsk_[A-Za-z0-9]{10,}/g, "<schlüssel>"],
    [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, "<schlüssel>"],
    [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, "<schlüssel>"],
    [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, "<schlüssel>"],
    [/\bAKIA[0-9A-Z]{16}\b/g, "<schlüssel>"],
    [/\bAIza[0-9A-Za-z_-]{30,}/g, "<schlüssel>"],
    [/\b\d{6,12}:AA[A-Za-z0-9_-]{30,}/g, "<telegram-token>"],
    [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "<jwt>"],
    [/\b(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{16,}/gi, "$1 <geheim>"],
    [/\b((?:api[_-]?key|secret|token|password|passwort|pwd|auth)["']?\s*[:=]\s*["']?)[^\s"',;]{6,}/gi, "$1<geheim>"],
    [/(https?:\/\/)[^\s/:@]+:[^\s/@]+@/g, "$1<zugang>@"],
    [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<e-mail>"],
    [/\b(?!127\.0\.0\.1\b)(?:\d{1,3}\.){3}\d{1,3}\b/g, "<ip>"],
    [/\b(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}\b/gi, "<ip>"],
    [/\b[0-9a-f]{41,}\b/gi, "<hex>"],   // 40 Zeichen bleiben: Commit-Kennungen
  ];
  for (const [re, rep] of rules) s = s.replace(re, rep);
  if (ctx.home && ctx.home.length > 1) s = s.replace(new RegExp(ESC(ctx.home), "g"), "~");
  s = s.replace(/\/home\/[^/\s]+/g, "/home/<user>").replace(/\/Users\/[^/\s]+/g, "/Users/<user>");
  if (ctx.user && ctx.user.length > 2) s = s.replace(new RegExp("\\b" + ESC(ctx.user) + "\\b", "gi"), "<user>");
  if (ctx.host && ctx.host.length > 2 && ctx.host !== "localhost") s = s.replace(new RegExp("\\b" + ESC(ctx.host) + "\\b", "gi"), "<host>");
  return s;
}

export function issueBody(r: Report): string {
  return r.text.trim() + (r.diag ? "\n\n<details><summary>Diagnose</summary>\n\n```\n" + r.diag.trim() + "\n```\n</details>\n" : "\n") +
    (r.kind === "idea" ? "\n_Wunsch aus der App._\n" : "\n_Gemeldet aus der App._\n");
}

// GitHub begrenzt die Adresse; lange Diagnosen werden für den Rückfallweg gekürzt
export function newIssueUrl(repo: string, title: string, body: string, max = 7000, label?: string): string {
  let b = body;
  const url = () => "https://github.com/" + repo + "/issues/new?title=" + encodeURIComponent(title) + (label ? "&labels=" + encodeURIComponent(label) : "") + "&body=" + encodeURIComponent(b);
  while (url().length > max && b.length > 200) b = b.slice(0, Math.floor(b.length * 0.8)) + "\n…(gekürzt)";
  return url();
}

// Welcher Weg geht: gh installiert und angemeldet?
export async function ghReady(exec: Exec, gh: string | null): Promise<string | null> {
  if (!gh) return "gh ist nicht installiert";
  const r = await exec([gh, "auth", "status"], { timeoutMs: 15_000 });
  return r.code === 0 ? null : "gh ist nicht angemeldet";
}

export function prepare(r: Report, repo: string, ctx: Parameters<typeof redact>[1], ghWhy: string | null): Prepared {
  const title = redact(String(r.title || "").trim(), ctx).slice(0, 200);
  const text = String(r.text || "").trim();
  if (title.length < 4) throw new ReportError(400, "Bitte einen kurzen Titel angeben");
  const kind = kindOf(r.kind);
  if (text.length < 10) throw new ReportError(400, kind === "idea" ? "Bitte beschreiben, was du dir wünschst" : "Bitte beschreiben, was passiert ist");
  if (text.length > 20_000) throw new ReportError(400, "Die Beschreibung ist zu lang");
  const body = issueBody({ title, kind, text: redact(text, ctx), diag: r.diag ? redact(r.diag, ctx).slice(-12_000) : undefined });
  const label = LABEL[kind];
  return ghWhy ? { repo, title, body, via: "web", why: ghWhy, label } : { repo, title, body, via: "gh", label };
}

export async function submit(exec: Exec, gh: string, p: Prepared): Promise<string> {
  const args = [gh, "issue", "create", "-R", p.repo, "--title", p.title, "--body", p.body];
  let r = await exec(p.label ? [...args, "--label", p.label] : args, { timeoutMs: 60_000 });
  // Label setzen dürfen nur Leute mit Schreibrechten im Repo: dann ohne Label anlegen
  if (r.code !== 0 && p.label && /label/i.test(r.err + r.out)) r = await exec(args, { timeoutMs: 60_000 });
  if (r.code !== 0) throw new ReportError(502, "GitHub hat die Meldung nicht angenommen: " + (r.err || r.out).trim().slice(0, 300));
  const url = (r.out.match(/https:\/\/github\.com\/\S+\/issues\/\d+/) || [""])[0];
  return url || r.out.trim();
}
