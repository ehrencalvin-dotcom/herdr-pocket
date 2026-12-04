import { claudeCatalog } from "../server/models.ts";
import { test, expect, beforeAll, afterAll } from "bun:test";
import { Window } from "happy-dom";
import { join } from "path";

// Gefälschter Server: liefert web/ und eine kleine API
const WEB = join(import.meta.dir, "../web");
const calls: { m: string; p: string; body: any }[] = [];
const DIALOG = { hash: "abcdef0123456789", title: "Bash command", question: "Do you want to proceed?", detail: "echo hi", options: ["Yes", "Yes, always", "No"], deny: 3 };
const STATE = {
  ok: true,
  spaces: [{ id: "w1", label: "Main", number: 1 }],
  shells: [{ id: "w1:p5", ws: "w1", cwd: "/home/alex/src/ideen", title: "" }],
  agents: [
    { id: "w1:p1", ws: "w1", tab: "w1:t1", project: "smarthome", cwd: "/home/alex/src/smarthome", title: "Firmware-Update", status: "blocked", sessionId: "s1", since: Date.now(), lastActive: Date.now(), dialog: DIALOG, ctx: 38, model: "claude-opus-5-5", effort: "high", mode: "default", plan: [], subs: 0, queue: [], hasHistory: true },
    { id: "w1:p2", ws: "w1", tab: "w1:t2", project: "idlegame", cwd: "/home/alex/src/idlegame", title: "Prio 1", status: "working", sessionId: "s2", since: Date.now(), lastActive: Date.now(), dialog: null, ctx: 71, model: "claude-sonnet-5-5", effort: "medium", mode: "auto", plan: [["A", "done"], ["B", "run"]], subs: 1, usage: { in: 2260, out: 818419, cr: 239602848, cw: 2098465, cost: 80.2276, msgs: 982, subMsgs: 30, models: [{ model: "claude-opus-5-5", in: 2250, out: 815461, cr: 239474363, cw: 2060333, cost: 80.22 }, { model: "claude-haiku-5-5", in: 10, out: 2958, cr: 128485, cw: 38132, cost: 0.0075 }] }, queue: [], hasHistory: true },
  ],
};
const VOICE = { baseUrl: "https://api.groq.com/openai/v1", model: "whisper-large-v3-turbo", language: "de", keyHint: "gsk_…1234", keySource: "dienst" };
const BSTAT = { container: { state: "running", since: "2026-11-23T03:00:40Z" }, cdp: { ok: true, browser: "Chrome/158.0.1" }, mcp: { connected: true, status: "Connected", version: "0.0.84", cdp: "http://127.0.0.1:9222", outputDir: "/home/alex/.cache/playwright-mcp" }, latest: "0.0.86" };
const CODEX_MODELS = { model: "gpt-6-luna", effort: null, models: [
  { slug: "gpt-6.2-sol", name: "GPT-6.2-Sol", desc: "Am stärksten", efforts: ["low", "medium", "high", "xhigh", "ultra"], effort: "low" },
  { slug: "gpt-6-luna", name: "GPT-6-Luna", desc: "Schnell und günstig", efforts: ["low", "medium", "high"], effort: "medium" },
] };
let srv: any;
let pvPing = true;
let SNIPS: any[] = [];
let ACT: any[] = [];
let runsentMock: Record<string, number> = {};
let PRT: any = { allowed: false };
let UPD: any = { available: true, blocker: null, busy: false, branch: "main", current: "aaaaaaa1111", latest: "bbbbbbb2222", behind: 2, ahead: 0, dirty: false, ci: "ok", ciUrl: "https://github.com/x/y/commit/b", checkedAt: Date.now(), commits: [{ sha: "bbbbbbb2222", at: 0, subject: "Neue Funktion" }, { sha: "ccccccc3333", at: 0, subject: "Fehler behoben" }] };
const FEAT = { features: { kinds: ["claude"], localModel: "", telegram: true, mail: false, search: true, gh: true, browser: true }, avail: { claude: true, codex: false, opencode: true, rg: true, gh: true, browser: false, mailMcp: false }, answers: { state: "aus", agents: { claude: "aus", opencode: "aus" } }, usage: "fremd", tips: false };   // was der Server als gesendet kennt (geräteübergreifend)
beforeAll(() => {
  srv = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    async fetch(req) {
      const u = new URL(req.url);
      // Eigener Vorschau-Host im Test: localhost statt 127.0.0.1 (anderer Origin)
      if (u.pathname === "/__herdr/ping") return pvPing ? new Response(null, { status: 204, headers: { "access-control-allow-origin": req.headers.get("origin") || "", "access-control-allow-credentials": "true" } }) : new Response("Access", { status: 401 });
      if (!u.pathname.startsWith("/api/")) {
        const f = Bun.file(join(WEB, u.pathname === "/" ? "index.html" : u.pathname));
        return (await f.exists()) ? new Response(f) : new Response("x", { status: 404 });
      }
      if (authRedirect) return new Response(null, { status: 302, headers: { location: "https://myteam.cloudflareaccess.com/cdn-cgi/access/login/x" } });
      const body = req.method === "GET" ? null : await req.json().catch(() => null);
      calls.push({ m: req.method, p: decodeURIComponent(u.pathname), body });
      const J = (d: any) => Response.json(d);
      if (u.pathname.startsWith("/api/setup")) { const r = setupApi(req.method, u.pathname, body); if (r) return J(r); }
      if (u.pathname === "/api/browser/power") { const r = browserApi(req.method, body); if (r) return J(r); }
      if (u.pathname.endsWith("/prompt") && body && (body.afterReset || body.at)) { calls.push({ m: req.method, p: decodeURIComponent(u.pathname), body }); return J({ queued: true, at: body.at || Date.now() + 3600_000 }); }
      if (u.pathname.endsWith("/prompt") && body && body.runline) runsentMock[body.text] = Date.now();
      if (u.pathname.endsWith("/prompt") && promptDelay) await new Promise(r => setTimeout(r, promptDelay));
      if ((u.pathname.endsWith("/file") || u.pathname.endsWith("/image")) && uploadDelay) await new Promise(r => setTimeout(r, uploadDelay));
      if (u.pathname === "/api/update") return J(UPD);
      if (u.pathname === "/api/prtest") return J(PRT);
      if (u.pathname === "/api/prtest/switch" || u.pathname === "/api/prtest/leave") return J({ ok: true, restarting: true });
      if (u.pathname === "/api/prtest/alive") return J({ ok: true });
      if (u.pathname === "/api/update/failed/dismiss") return J({ ...UPD, failed: undefined });
      if (u.pathname === "/api/app-icon") return J(req.method === "POST" ? { letter: body.letter, v: "neu1" } : { letter: ICON.letter, v: ICON.v });
      if (u.pathname === "/api/codex/models") return J(CODEX_MODELS);
      if (u.pathname === "/api/models") return J({ ai: null, engines: [claudeCatalog(),
        { engine: "codex", name: "Codex", hint: "", model: CODEX_MODELS.model, models: CODEX_MODELS.models.map(m => ({ id: m.slug, name: m.name, desc: m.desc, efforts: m.efforts, effort: m.effort })) },
        { engine: "opencode", name: "opencode", hint: "", model: "litellm/qwen", models: [{ id: "litellm/qwen", name: "Qwen lokal", desc: "litellm", efforts: [], effort: null }, { id: "ollama/llama", name: "Llama", desc: "ollama", efforts: [], effort: null }] }] });
      if (u.pathname === "/api/projects/close") return J({ closed: 2 });
      if (u.pathname === "/api/agents" && req.method === "POST") return body && body.worktree === "dup" ? Response.json({ error: "Den Ordner idlegame-dup gibt es schon" }, { status: 409 }) : J({ pane: "w1:p9", ...(body && body.worktree ? { worktree: "idlegame-" + body.worktree.replace(/\//g, "-") } : {}) });
      if (u.pathname === "/api/preview/ticket") return J({ url: "http://localhost:" + srv.port + "/__herdr/auth?t=tk&to=%2Fpreview%2F" + body.port + "%2F" });
      if (u.pathname === "/api/report/preview") return J({ repo: "o/r", title: "Titel", body: "Text\n<details><summary>Diagnose</summary>", via: "gh" });
      if (u.pathname === "/api/report") return J({ repo: "o/r", title: "Titel", body: "x", via: "gh", created: true, url: "https://github.com/o/r/issues/9" });
      if (u.pathname === "/api/update/apply") return J({ ok: true, restarting: true });
      if (u.pathname.startsWith("/api/auth/") || u.pathname.startsWith("/api/backup/")) calls.push({ m: req.method, p: u.pathname, body });
      if (u.pathname === "/api/auth/security") return SEC.local ? J(SEC.state) : Response.json({ error: "Eigene Anmeldung ist nicht eingeschaltet" }, { status: 404 });
      if (u.pathname === "/api/auth/totp/start") return J({ secret: "JBSWY3DPEHPK3PXP", uri: "otpauth://totp/herdr?secret=JBSWY3DPEHPK3PXP", svg: totpSvg });
      if (u.pathname === "/api/auth/totp/confirm") { SEC.state = { ...SEC.state, totp: true }; return J(SEC.state); }
      if (u.pathname === "/api/backup/export") return J({ format: "herdr-export", version: 1, created: "2026-12-03T10:00:00.000Z", files: {} });
      if (u.pathname === "/api/backup/check" && bkCheckOverride) return J(bkCheckOverride);
      if (u.pathname === "/api/backup/check") return body.password ? J({ files: ["jobs.json", "telegram.key"], secret: true, hasSecrets: true, created: "2026-12-03T10:00:00.000Z", jobs: 2 }) : J({ files: ["jobs.json"], secret: false, hasSecrets: true, created: "2026-12-03T10:00:00.000Z", jobs: 2 });
      if (u.pathname === "/api/backup/import") return J({ files: ["jobs.json"], done: ["jobs.json", "telegram.key"] });
      if (u.pathname === "/api/settings/features") {
        if (req.method === "PUT") { if (body && Array.isArray(body.kinds)) FEAT.features.kinds = body.kinds; for (const k of ["telegram", "answers"]) if (body && typeof body[k] === "boolean") { if (k === "answers") FEAT.answers = { state: body[k] ? "an" : "aus", agents: { claude: body[k] ? "an" : "aus", opencode: body[k] ? "an" : "aus" } }; else (FEAT.features as any)[k] = body[k]; } }
        return J(FEAT);
      }
      if (u.pathname === "/api/brief") return J(BRIEF);
      if (u.pathname === "/api/brief/summarize") return J({ ...BRIEF, items: BRIEF.items.map(x => ({ ...x, summary: "Login fertig, nichts offen." })), errors: [] });
      if (u.pathname.endsWith("/changes")) return J({ changes: [{ f: "/home/alex/src/idlegame/a.ts", lines: ["@@ -1 +1 @@", "-a", "+b"], add: 1, del: 1 }] });
      if (u.pathname.endsWith("/git")) return J(GIT);
      if (u.pathname === "/api/snippets") { if (req.method === "PUT") SNIPS = body.snippets.map((x: any, i: number) => ({ id: x.id || "n" + i, title: x.title || x.text.slice(0, 60), text: x.text })); return J({ snippets: SNIPS }); }
      if (u.pathname === "/api/doctor") return J({ checks: [{ id: "herdr", level: "ok", text: "herdr läuft und antwortet" }, { id: "disk", level: "warn", text: "Noch 8 GB frei", hint: "Bald aufräumen, Chrome und Updates brauchen mehrere GB" }, { id: "tool:codex", level: "error", text: "codex ist nicht installiert", hint: "Einrichtungsassistent öffnen <b>" }] });
      if (u.pathname.endsWith("/git/discard")) return body.path === "neu.md" ? Response.json({ error: "Konflikte bitte den Agent lösen lassen" }, { status: 409 }) : J({ ok: true });
      if (u.pathname.endsWith("/git/commit")) return body.message === "fail" ? Response.json({ error: "Nichts zu committen" }, { status: 409 }) : J({ ok: true, subject: body.message });
      if (u.pathname.endsWith("/git/diff")) { lastQuery = u.search; return J({ path: u.searchParams.get("path"), lines: ["@@ -1 +1 @@", "-alt", "+neu"], more: 0, binary: false }); }
      if (u.pathname === "/api/search") { lastQuery = u.search; return J(SEARCH); }
      if (u.pathname.endsWith("/resume")) return J({ pane: "w1:p2" });
      if (u.pathname === "/api/costs") { lastQuery = u.search; const d = Number(u.searchParams.get("days")); return J({ ...COSTS, days: d, byDay: COSTS.byDay.slice(-d) }); }
      if (u.pathname === "/api/state") return J(STATE);
      if (u.pathname.endsWith("/wake")) return J({ pane: "w1:p2" });
      if (u.pathname.endsWith("/file")) { calls.push({ m: req.method, p: decodeURIComponent(u.pathname), body: null }); return J({ path: "/home/alex/.config/herdr-app/uploads/2026-11-26T10-00-00-000Z/Rechnung_März.pdf" }); }
      if (u.pathname.endsWith("/image")) { calls.push({ m: req.method, p: decodeURIComponent(u.pathname), body: null }); return J({ path: "/home/alex/Bilder/herdr-app-x.png" }); }
      if (u.pathname === "/api/transcribe") return J({ text: "Hallo aus Groq" });
      if (u.pathname === "/api/activity") return J({ entries: ACT });
      if (u.pathname === "/api/settings/voice" && req.method === "GET") return J(VOICE);
      if (u.pathname === "/api/settings/voice" && req.method === "PUT") return J({ ...VOICE, baseUrl: body.baseUrl, model: body.model, language: body.language, keyHint: body.key ? "sk-n…9999" : VOICE.keyHint, keySource: body.key ? "app" : VOICE.keySource });
      if (u.pathname === "/api/settings/voice/test") return J({ ok: true, ms: 231 });
      if (u.pathname === "/api/settings/tts") return J(req.method === "PUT" ? { ...TTS, ...body, keyHint: body.key ? "sk-n…9999" : TTS.keyHint } : TTS);
      if (u.pathname === "/api/settings/telegram") return J(req.method === "PUT" ? { chat: body.chat ?? "-1", groups: TG_GROUPS, keyHint: "1234…abcd" } : { chat: "-1", groups: TG_GROUPS, keyHint: "1234…abcd" });
      if (u.pathname === "/api/settings/telegram/groups" && req.method === "POST") return J({ chat: "-1", groups: [...TG_GROUPS, { id: body.id, title: "Neue Gruppe" }], keyHint: "1234…abcd" });
      if (u.pathname.startsWith("/api/settings/telegram/groups/")) return J({ chat: "-1", groups: TG_GROUPS.slice(0, 1), keyHint: "1234…abcd" });
      if (u.pathname === "/api/settings/telegram/test") return J({ ok: true });
      if (u.pathname === "/api/settings/storage") return J({ days: body && body.days !== undefined ? body.days : 30, uploads: { count: 3, bytes: 4_500_000 }, images: { count: 12, bytes: 21_000_000 } });
      if (u.pathname === "/api/optimize") return J({ prompt: "Klarer: " + body.prompt });
      if (u.pathname === "/api/jobs/optimize") return J({ prompt: "Besser: " + body.prompt });
      if (u.pathname === "/api/jobs" && req.method === "GET") return J({ jobs: JOBS, telegram: true, tgGroups: TG_GROUPS, tgDefault: "-1" });
      if (u.pathname === "/api/projects") return J({ root: "/home/alex/src", projects: noProjects ? [] : ["idlegame", "smarthome"] });
      if (u.pathname.startsWith("/api/share/")) return J(SHARE);
      if (u.pathname.startsWith("/api/talk/")) return new Response(JSON.stringify({ t: "delta", v: "Hallo! Der Agent baut gerade den Login. " }) + "\n" + JSON.stringify({ t: "done", text: "Hallo! Der Agent baut gerade den Login.", tasks: [] }) + "\n", { headers: { "content-type": "application/x-ndjson" } });
      if (u.pathname === "/api/tts") return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/mpeg" } });
      if (u.pathname === "/api/settings/browser") return J(BSTAT);
      if (u.pathname === "/api/settings/browser/mcp") return J({ mcp: { ...BSTAT.mcp, version: body.version, cdp: body.cdp } });
      if (u.pathname === "/api/settings/browser/restart") return J({ ok: true });
      if (u.pathname === "/api/settings") return J(req.method === "PUT" ? { ...body, name: String(body.name || "").trim() || "herdr" } : { notify: { blocked: true, done: true, working: false }, quiet: true, name: "Werkbank" });
      if (u.pathname.endsWith("/dropped")) return J(body && body.send ? { ok: true } : { ok: true, text: "Hallo nochmal" });
      if (u.pathname.endsWith("/feed") && withWelcome) return J({ feed: [], screen: " ▐▛███▛█   Claude Code v2.1.330\n reflect · roher Text", dialog: null, pending: [] });
      if (u.pathname.endsWith("/feed") && withDrop) return J({ feed: [{ t: "user", v: "Vorher" }], screen: null, dialog: null, pending: [],
        dropped: { id: "d1", title: "Cache ist kalt, Nachricht nicht gesendet", text: "Seit 10h44m keine Antwort mehr.", cost: "1,03 $", msg: withDrop === "nomsg" ? null : "Hallo nochmal" } });
      if (u.pathname.endsWith("/feed") && withBrowserFeed) return J({ feed: [{ t: "user", v: "Such was" }, { t: "tool", k: "mcp__claude-in-chrome__navigate", a: "https://example.org", s: "ok" }, { t: "tool", k: "Bash", a: "ls", s: "ok" }, { t: "tool", k: "mcp__browser__browser_click", a: "Anmelden", s: "run" }], screen: null, dialog: null, tip: null, auth: null, panel: null, spinner: null, pending: [] });
      if (u.pathname.endsWith("/feed") && withCompact) return J({ feed: [{ t: "user", v: "Vorher" }, { t: "compact", trigger: "auto", v: "Summary:\n1. **Ziel:** App bauen" }, { t: "user", v: "Weiter" }], screen: null, dialog: null });
      if (u.pathname.endsWith("/prompt") && blockSend) { calls.push({ m: req.method, p: decodeURIComponent(u.pathname), body: await req.json().catch(() => null) }); return new Response(JSON.stringify({ error: "Im Terminal ist ein Menü offen. Erst bedienen oder mit Esc schließen, dann senden." }), { status: 409, headers: { "content-type": "application/json" } }); }
      if (u.pathname.endsWith("/commands") && manyCmds) return J({ commands: Array.from({ length: 20 }, (_, i) => ({ name: "cmd" + i, desc: "" })) });
      if (u.pathname.endsWith("/commands")) return J({ commands: [{ name: "clear", desc: "Leeren" }, { name: "compact", desc: "Zusammenfassen" }, { name: "commit-commands:commit", desc: "Commit" }, { name: "mcp", desc: "MCP" }] });
      if (u.pathname.endsWith("/feed") && quickFeed) return J({ feed: quickFeed, screen: null, dialog: null, tip: quickTip, ...quickFeedExtra });
      if (u.pathname.endsWith("/feed") && withBash) return J({ feed: [{ t: "text", v: "Bitte so:\n```\n! ping -c 1 gw\n```" }, { t: "bash", cmd: "ping -c 1 gw", at: Date.parse("2026-12-02T22:47:17Z"), out: "PING gw\n1 received", err: "warn <x>" }, { t: "bash", cmd: "sleep 9", at: Date.parse("2026-12-02T22:50:00Z") }, { t: "text", v: "Ok" }], screen: null, dialog: null });
      if (u.pathname.endsWith("/feed") && withHist) return J({ feed: [{ t: "user", v: "erste" }, { t: "text", v: "Antwort" }, { t: "user", v: "zweite\nmit Zeile" }, { t: "user", v: "dritte" }], screen: null, dialog: null, tip: null, auth: null, panel: null });
      if (u.pathname.endsWith("/feed") && withSpinner) return J({ feed: [{ t: "user", v: "a" }, { t: "tool", k: "Bash", a: "x", s: "ok" }, { t: "tool", k: "Bash", a: "y", s: "ok" }, { t: "user", v: "b" }, { t: "tool", k: "Bash", a: "z", s: "ok" }, { t: "tool", k: "Read", a: "q", s: "ok" }], screen: null, dialog: null, tip: null, auth: null, panel: null, spinner: { secs: 647, tokens: "11.2k", note: "thinking" }, pending: ["Und das <hier> bitte auch"] });
      if (u.pathname.endsWith("/feed") && withPanel) return J({ feed: [{ t: "user", v: "Hallo" }], screen: null, dialog: null, tip: null, auth: null, panel: { text: "Manage MCP servers\n❯ 1. higgsfield", footer: "↑↓ to navigate · Enter to confirm · Esc to cancel" } });
      if (u.pathname.endsWith("/feed") && withAuth) return J({ feed: [{ t: "user", v: "Hallo" }], screen: null, dialog: null, tip: null, auth: { server: "higgsfield", url: "https://example.ai/oauth?a=1&redirect_uri=http%3A%2F%2Flocalhost%3A5%2Fcallback", paste: true } });
      if (u.pathname.endsWith("/feed") && withTip) return J({ feed: [{ t: "user", v: "Hallo" }], screen: null, dialog: null, tip: tipNow });
      if (u.pathname.endsWith("/feed")) return J({ feed: [{ t: "user", v: "Hallo" }, { t: "user", v: "Schau Bild: /home/alex/bilder/herdr-app-2026-11-20T08-15-14-439Z.png und /tmp/ab/x.JPG an" }, { t: "text", v: "Antwort" }, { t: "text", v: "Bitte so:\n1. Anmelden:\n   ```\n   ! codex login --device-auth\n   ```\n2. Fertig. Und `inline` bleibt. Link: https://auth.openai.com/codex/device?x=1&y=2. Format `x-safari-https://a.b/c` und **https://fett.example/x** und \"https://q.example/z\".\n```\nzeile eins\nzeile <zwei>\n```" }, { t: "text", v: "Übersicht:\n| Name | Wert |\n|---|:-:|\n| eins | **fett** |\n| zwei <b> | 2 |\nEnde." }], screen: null, dialog: DIALOG, runsent: { ...runsentMock } });
      return J({ ok: true });
    },
  });
});
afterAll(() => srv.stop(true));

class FakeWS {
  static last: FakeWS | null = null;
  static refuse = false;
  static count = 0;
  readyState = 0; onopen: any; onmessage: any; onclose: any;
  constructor() {
    FakeWS.count++;
    FakeWS.last = this;
    setTimeout(() => { if (FakeWS.refuse) { this.readyState = 3; this.onclose?.(); } else { this.readyState = 1; this.onopen?.(); } }, 5);
  }
  send() {}
  close() { this.readyState = 3; this.onclose?.(); }
  push(d: any) { this.onmessage?.({ data: JSON.stringify(d) }); }
}

const TTS = { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini-tts", voice: "marin", instructions: "warm", talkModel: "sonnet", keyHint: null };
const TG_GROUPS = [{ id: "-1", title: "Allgemein" }, { id: "-2", title: "Mails" }];
const JOBS = [{ id: "j1", name: "Morgen-Briefing", cwd: "/home/alex/src/idlegame", prompt: "Mails sichten", cron: "0 7 * * 1-5", model: "sonnet", effort: "medium", telegram: true, email: "", enabled: true, created: 1, when: "werktags 07:00", next: Date.now() + 3600_000, running: null, last: { at: Date.now() - 86400_000, ok: true, ms: 42_000, cost: 0.31, text: "3 neue Mails, nichts Dringendes." } }];
const SHARE = { at: 1, title: "", text: "Schau dir das an", url: "https://example.org/x", files: [{ path: "/home/alex/bilder/herdr-app-1.png", name: "foto.png", img: true }, { path: "/home/alex/.config/herdr-app/uploads/2026-11-26T10-00-00-000Z/plan.pdf", name: "plan.pdf", img: false }] };
let authRedirect = false;
let promptDelay = 0;
let uploadDelay = 0;
let totpSvg = '<svg id="qr"></svg>';
let bkCheckOverride: any = null;
let lastQuery = "";
const COSTS = { days: 7, from: 0, total: 120.5, prevTotal: 100, msgs: 4200,
  byDay: Array.from({ length: 90 }, (_, i) => ({ day: new Date(Date.UTC(2026, 7, 28 + i)).toISOString().slice(0, 10), cost: i === 89 ? 20 : i === 88 ? 40 : 5, top: i === 88 ? [{ project: "idlegame", cost: 30 }, { project: "web", cost: 10 }] : [] })),
  byProject: Array.from({ length: 12 }, (_, i) => ({ project: "p" + i, cwd: "/h/p" + i, cost: 12 - i, msgs: 10 })),
  bySession: [{ sessionId: "s7", project: "web", cwd: "/home/alex/src/web", cost: 50, last: Date.now() - 86400_000, sub: 5, pane: null, sleeping: false }, { sessionId: "s2", project: "idlegame", cwd: "/home/alex/src/idlegame", cost: 30, last: Date.now(), sub: 0, pane: "w1:p2", sleeping: false }],
  byModel: [{ model: "claude-opus-5-5", cost: 110, msgs: 4000 }, { model: "claude-haiku-5-5", cost: 10.5, msgs: 200 }] };
const BRIEF = { since: Date.now() - 3 * 3600_000, items: [
  { pane: "w1:p2", sessionId: "s2", cwd: "/home/alex/src/idlegame", project: "idlegame", title: "Prio 1", status: "done", sleeping: false, prompts: 2, steps: 30, files: ["/a.ts", "/b.ts"], lastText: "Fertig, **alles** grün.", firstAt: 1, lastAt: Date.now() - 600_000, cost: 1.5, excerpt: "", commits: ["Login gebaut"], summary: null },
  { pane: null, sessionId: "s9", cwd: "/home/alex/src/alt", project: "alt", title: "Altes", status: "sleep", sleeping: true, prompts: 1, steps: 2, files: [], lastText: "Ok.", firstAt: 1, lastAt: Date.now() - 7200_000, cost: 0, excerpt: "", commits: [], summary: null },
] };
const GIT = { repo: true, root: "/home/alex/src/idlegame", gh: true,
  status: { branch: "feat/login", upstream: "origin/feat/login", ahead: 2, behind: 0, files: [{ path: "src/a.ts", x: ".", y: "M", kind: "geändert", staged: false }, { path: "neu.md", x: "?", y: "?", kind: "unverfolgt", staged: false }] },
  commits: [{ hash: "abcdef123", subject: "Login gebaut", at: Date.now() - 60_000, author: "A", pushed: false }, { hash: "123456789", subject: "Start", at: Date.now() - 86400_000, author: "A", pushed: true }],
  pr: { number: 12, title: "Login", url: "https://github.com/a/b/pull/12", state: "OPEN", draft: false, checks: [{ name: "test", state: "ok" }, { name: "lint", state: "fail" }] } };
const SEARCH = { truncated: false, sessions: [
  { sessionId: "s7", cwd: "/home/alex/src/web", project: "web", last: Date.now() - 86400_000, pane: null, sleeping: false, hits: [{ role: "du", at: 1, snippet: "Das Tunnel-Problem <b>" }] },
  { sessionId: "s2", cwd: "/home/alex/src/idlegame", project: "idlegame", last: Date.now(), pane: "w1:p2", sleeping: false, hits: [{ role: "claude", at: 2, snippet: "Tunnel läuft" }] },
] };
let withTip = false;
let ICON = { letter: "W", v: "vorhanden" };
let withAuth = false;
let withPanel = false;
let withSpinner = false;
let withHist = false;
let withBash = false;
let quickFeed: any[] | null = null;
let quickFeedExtra: any = {};
let quickTip: any = null;
let manyCmds = false;
let blockSend = false;
let tipNow: any = null;
let withCompact = false;
let withBrowserFeed = false;
let withDrop: false | "msg" | "nomsg" = false;
let withWelcome = false;
const TIP = { tag: "Heads up", line: "Die Grenze verschiebt Stufe 2 auf Tag 9.", explanation: "**Kürzere Abwesenheit**\n* Bisher 6 Stunden.\n* Jetzt 2 Stunden.", options: [{ key: "1", label: "Understood" }, { key: "2", label: "Chat in main session" }, { key: "0", label: "Dismiss" }] };
function ev2(w: any, file: any) {
  const ev = new w.Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "clipboardData", { value: { files: [file], items: [{ kind: "file", type: "image/png", getAsFile: () => file }], getData: () => "" } });
  return ev;
}
// Einrichtungsassistent: gefälschte Konten und Anmeldungen; SETUP.next[p] = was der nächste Abruf der Anmeldung liefert
let SETUP: any = null;
function setupReset(show = true) {
  SETUP = { show, done: !show, steps: ["claude", "codex", "gh"],
    accounts: [{ provider: "claude", installed: true, loggedIn: false, account: null }, { provider: "codex", installed: true, loggedIn: false, account: null }, { provider: "gh", installed: true, loggedIn: true, account: "alexdev" }],
    logins: { claude: null, codex: null, gh: null }, next: {} as any };
}
function setupApi(m: string, p: string, body: any) {
  if (!SETUP) return null;
  if (p === "/api/setup") return { show: SETUP.show, done: SETUP.done, steps: SETUP.steps, accounts: SETUP.accounts, logins: SETUP.logins, browser: SETUP.browser };
  if (p === "/api/setup/done") { SETUP.done = true; SETUP.show = false; return { ok: true }; }
  const mm = p.match(/^\/api\/setup\/login\/(\w+)(\/code)?$/);
  if (!mm) return null;
  const prov = mm[1];
  const base = { provider: prov, url: null, code: null, needsCode: prov === "claude", error: null, account: null, startedAt: Date.now() };
  if (m === "POST" && !mm[2]) SETUP.logins[prov] = { ...base, state: "starting" };
  else if (m === "POST" && mm[2]) SETUP.logins[prov] = { ...SETUP.logins[prov], state: "verifying" };
  else if (m === "DELETE") SETUP.logins[prov] = { ...SETUP.logins[prov], state: "cancelled" };
  else if (m === "GET" && SETUP.next[prov]) { SETUP.logins[prov] = { ...SETUP.logins[prov], ...SETUP.next[prov] }; delete SETUP.next[prov]; }
  return SETUP.logins[prov];
}
// Browser für die Agents: SETUP.browser ist die Ansicht des Servers, SETUP.next.browser der nächste Abruf
function browserApi(m: string, body: any) {
  if (!SETUP || !SETUP.browser) return null;
  if (m === "POST") SETUP.browser = { ...SETUP.browser, job: { on: !!body?.on, phase: body?.on ? "pull" : "stop", percent: null, error: null, startedAt: 1, endedAt: null } };
  else if (SETUP.next.browser) { SETUP.browser = { ...SETUP.browser, ...SETUP.next.browser }; delete SETUP.next.browser; }
  return SETUP.browser;
}
const tick = (ms = 60) => new Promise(r => setTimeout(r, ms));
let LANG = "de";
let noProjects = false;
async function boot(pre?: (w: any) => void, path = "/") {
  const w = new Window({ url: `http://127.0.0.1:${srv.port}${path}`, width: 390, height: 844, settings: { disableCSSFileLoading: true, enableIframePageLoading: true, enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true } as any });
  (w as any).WebSocket = FakeWS;
  (w as any).matchMedia = (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} });
  // Skripte selbst auswerten: happy-dom würde sie sonst synchron vom Testserver im selben Prozess laden
  const html = (await Bun.file(join(WEB, "index.html")).text()).replace(/<script[^>]*><\/script>/g, "").replace(/<link[^>]*>/g, "");
  FakeWS.last = null;
  w.document.write(html);
  // Die Tests prüfen die deutschen Texte; Englisch hat einen eigenen Test
  if (!(w as any).__lang) w.localStorage.setItem("herdr-lang", LANG);
  (w as any).eval(await Bun.file(join(WEB, "lang-en.js")).text());
  (w as any).eval(await Bun.file(join(WEB, "i18n.js")).text());
  (w as any).eval(await Bun.file(join(WEB, "api.js")).text());
  (w as any).__authLost = 0;
  (w as any).HerdrApi.authLost = () => { (w as any).__authLost++; };
  pre?.(w);
  (w as any).eval(await Bun.file(join(WEB, "app.js")).text());
  (w as any).eval(await Bun.file(join(WEB, "jobs.js")).text());
  (w as any).eval(await Bun.file(join(WEB, "talk.js")).text());
  (w as any).HERDR_SETUP_POLL = 20;
  (w as any).eval(await Bun.file(join(WEB, "setup.js")).text());
  for (let i = 0; i < 50 && !FakeWS.last; i++) await new Promise(r => setTimeout(r, 20));
  await new Promise(r => setTimeout(r, 20));
  FakeWS.last!.push({ type: "state", data: STATE });
  await new Promise(r => setTimeout(r, 20));
  return w;
}

test("Liste zeigt die Agents aus dem Zustand, wartender oben mit Erlauben", async () => {
  const w = await boot();
  const d = w.document;
  const cards = [...d.querySelectorAll("#listBody .card")];
  expect(cards.length).toBe(2);
  expect(cards[0].textContent).toContain("Firmware-Update");
  expect(d.querySelector("#listBody [data-approve]")).not.toBeNull();
  expect(d.querySelector("#tabBadge")!.textContent).toBe("1");
  await w.happyDOM.abort(); w.close();
});

test("Erlauben schickt answer mit Hash und Option 1, Ablehnen mit deny", async () => {
  const w = await boot();
  await new Promise(r => setTimeout(r, 800));
  calls.length = 0;
  (w.document.querySelector("[data-approve]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  (w.document.querySelector("[data-deny]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  const a = calls.filter(c => c.p === "/api/agents/w1:p1/answer");
  expect(a[0].body).toEqual({ hash: "abcdef0123456789", option: 1 });
  expect(a[1].body).toEqual({ hash: "abcdef0123456789", option: "esc" });
  await w.happyDOM.abort(); w.close();
});

test("Agent öffnen lädt den Feed, Senden schickt prompt", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  expect(d.querySelector(".feed")!.textContent).toContain("Antwort");
  expect(d.querySelector(".planbar")!.textContent).toContain("Plan 1/2");
  (d.getElementById("msg") as any).value = "Weiter so";
  calls.length = 0;
  (d.querySelector("[data-send]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.find(c => c.p === "/api/agents/w1:p2/prompt")!.body).toEqual({ text: "Weiter so" });
  await w.happyDOM.abort(); w.close();
});

test("Eingabefeld optimieren: Opus vorausgewählt, Modell gemerkt, Text ersetzt, Rückgängig", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const sel = d.querySelector("[data-optmodel]") as any;
  expect(sel.value).toBe("");
  // alle eingerichteten KIs mit ihren Modellen, nach KI gruppiert
  expect([...sel.querySelectorAll("optgroup")].map((g: any) => g.label)).toEqual(["Claude Code", "Codex", "Lokale KI (opencode)"]);
  sel.value = "claude|haiku"; sel.dispatchEvent(new w.Event("change", { bubbles: true }));
  const ta = d.getElementById("msg") as any;
  ta.value = "mach login [Bild 1]"; ta.dispatchEvent(new w.Event("input", { bubbles: true }));
  calls.length = 0;
  (d.querySelector("[data-optimize]") as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(calls.find(c => c.p === "/api/optimize")!.body).toEqual({ prompt: "mach login [Bild 1]", engine: "claude", model: "haiku", cwd: "/home/alex/src/idlegame" });
  expect((d.getElementById("msg") as any).value).toBe("Klarer: mach login [Bild 1]");
  expect(d.querySelector("[data-optmodel] option[selected]")!.getAttribute("value")).toBe("claude|haiku");
  expect(JSON.parse(w.localStorage.getItem("herdr:opt")!)).toEqual({ engine: "claude", model: "haiku" });
  (d.querySelector("[data-optimize-undo]") as any).click();
  expect((d.getElementById("msg") as any).value).toBe("mach login [Bild 1]");
  expect(d.querySelector("[data-optimize-undo]")).toBeNull();
  // Leeres Feld: kein Aufruf
  (d.getElementById("msg") as any).value = "";
  calls.length = 0;
  (d.querySelector("[data-optimize]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.some(c => c.p === "/api/optimize")).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("Verbindungsabbruch zeigt Hinweis, neue Verbindung räumt ihn weg", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.close();
  expect((d.getElementById("connbar") as any).hidden).toBe(false);
  expect(d.getElementById("connbar")!.textContent).toContain("Verbinde neu");
  await new Promise(r => setTimeout(r, 1100));
  FakeWS.last!.push({ type: "state", data: STATE });
  await new Promise(r => setTimeout(r, 20));
  expect((d.getElementById("connbar") as any).hidden).toBe(true);
  expect(d.querySelectorAll("#listBody .card").length).toBe(2);
  await w.happyDOM.abort(); w.close();
});

test("herdr nicht erreichbar zeigt eigenen Hinweis", async () => {
  const w = await boot();
  FakeWS.last!.push({ type: "state", data: { ...STATE, ok: false, error: "herdr nicht erreichbar" } });
  expect(w.document.getElementById("connbar")!.textContent).toContain("Keine Verbindung zu herdr");
  await w.happyDOM.abort(); w.close();
});

test("Neuer Dialog: Freigabe-Knöpfe sind kurz gesperrt, danach geht der angezeigte Hash raus", async () => {
  const w = await boot();
  const d = w.document;
  await new Promise(r => setTimeout(r, 800));
  const B = { ...DIALOG, hash: "bbbbbbbbbbbbbbbb", detail: "rm -rf x" };
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: [{ ...STATE.agents[0], dialog: B }, STATE.agents[1]] } });
  await new Promise(r => setTimeout(r, 20));
  calls.length = 0;
  (d.querySelector("[data-approve]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.filter(c => c.p.endsWith("/answer")).length).toBe(0);
  expect((d.querySelector("[data-approve]") as any).dataset.hash).toBe("bbbbbbbbbbbbbbbb");
  await new Promise(r => setTimeout(r, 800));
  (d.querySelector("[data-approve]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.find(c => c.p.endsWith("/answer"))!.body).toEqual({ hash: "bbbbbbbbbbbbbbbb", option: 1 });
  await w.happyDOM.abort(); w.close();
});

test("Warteschlange: Verwerfen schickt die ID des Eintrags", async () => {
  const w = await boot();
  const d = w.document;
  const st = { ...STATE, agents: [STATE.agents[0], { ...STATE.agents[1], queue: [{ id: "q-1", text: "Danach Tests" }] }] };
  FakeWS.last!.push({ type: "state", data: st });
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  calls.length = 0;
  (d.querySelector("[data-qdel]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.find(c => c.m === "DELETE")!.p).toBe("/api/agents/w1:p2/queue/q-1");
  await w.happyDOM.abort(); w.close();
});

test("Abgelaufene Anmeldung: nach zwei WebSocket-Abbrüchen wird geprüft und neu geladen", async () => {
  const w = await boot();
  authRedirect = true; FakeWS.refuse = true;
  try {
    FakeWS.last!.close();
    await new Promise(r => setTimeout(r, 1400));
    expect((w as any).__authLost).toBeGreaterThan(0);
  } finally { authRedirect = false; FakeWS.refuse = false; }
  await w.happyDOM.abort(); w.close();
});

test("Codeblöcke: Kasten mit Kopieren, einzelne !-Zeile mit Senden-Knopf, der genau die Zeile schickt", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const blocks = [...d.querySelectorAll(".feed pre.codeblock")];
  expect(blocks.length).toBe(2);
  expect(blocks[0].textContent).toContain("! codex login --device-auth");
  expect(d.querySelector(".feed")!.textContent).not.toContain("```");
  expect(blocks[1].querySelector("code")!.innerHTML).toContain("zeile &lt;zwei&gt;");
  expect(d.querySelectorAll(".feed [data-runline]").length).toBe(1);
  expect(d.querySelectorAll(".feed [data-copy]").length).toBe(2);
  expect([...d.querySelectorAll(".feed .msg-text code")].filter(c => !c.closest("pre")).map(c => c.textContent)).toEqual(["inline", "x-safari-https://a.b/c"]);
  calls.length = 0;
  (d.querySelector(".feed [data-runline]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.find(c => c.p === "/api/agents/w1:p2/prompt")!.body).toEqual({ text: "! codex login --device-auth", runline: true });
  // Danach steht am Knopf, dass und wann gesendet wurde; ein Tippen schickt nichts, erst das zweite
  const sent = d.querySelector(".feed [data-runline]") as any;
  expect(sent.dataset.sent).toBe("1");
  expect(sent.textContent).toMatch(/^✓ Gesendet \d\d:\d\d$/);
  calls.length = 0;
  sent.click(); await new Promise(r => setTimeout(r, 30));
  expect(calls.some(c => c.p === "/api/agents/w1:p2/prompt")).toBe(false);
  expect(sent.textContent).toBe("Nochmal senden?");
  sent.click(); await new Promise(r => setTimeout(r, 30));
  expect(calls.filter(c => c.p === "/api/agents/w1:p2/prompt").length).toBe(1);
  await w.happyDOM.abort(); w.close();
  // Ein anderes Gerät (frisches Fenster ohne lokalen Speicher) sieht es auch, weil der Server es mitliefert
  const w2 = await boot();
  (w2.document.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  expect((w2.document.querySelector(".feed [data-runline]") as any).textContent).toContain("✓ Gesendet");
  runsentMock = {};
  await w2.happyDOM.abort(); w2.close();
});

test("Links im Antworttext sind anklickbar und öffnen in neuem Tab", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const a = [...d.querySelectorAll(".feed .msg-text a")].filter(x => !x.closest("pre"));
  expect(a.map(x => x.getAttribute("href"))).toEqual(["https://auth.openai.com/codex/device?x=1&y=2", "https://a.b/c", "https://fett.example/x", "https://q.example/z"]);
  // Nichts darf offen bleiben: kein Code-Tag um den Rest, Fettschrift sauber
  expect(d.querySelector(".feed .msg-text code a")!.textContent).toBe("https://a.b/c");
  expect(d.querySelector(".feed .msg-text strong a")!.textContent).toBe("https://fett.example/x");
  expect(d.querySelector("#msg")!.closest("code, a, strong")).toBeNull();
  expect(a[0].getAttribute("target")).toBe("_blank");
  expect(a[0].getAttribute("rel")).toBe("noopener noreferrer");
  await w.happyDOM.abort(); w.close();
});

test("Tippen auf Inline-Code kopiert ihn", async () => {
  const w = await boot();
  const d = w.document;
  let copied = "";
  Object.defineProperty(w.navigator, "clipboard", { configurable: true, value: { writeText: async (v: string) => { copied = v; } } });
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const c = [...d.querySelectorAll(".feed .msg-text code")].find(x => !x.closest("pre") && x.textContent === "inline") as any;
  c.click();
  await new Promise(r => setTimeout(r, 20));
  expect(copied).toBe("inline");
  await w.happyDOM.abort(); w.close();
});

test("Karte zeigt den Projektnamen deutlich als eigene Zeile", async () => {
  const w = await boot();
  const d = w.document;
  const proj = [...d.querySelectorAll("#listBody .card .proj")].map(e => e.textContent);
  expect(proj).toEqual(["smarthome", "idlegame"]);
  await w.happyDOM.abort(); w.close();
});

test("Agents nach Projekt gruppieren: Umschalter, Projekt als Überschrift, Wahl bleibt gespeichert", async () => {
  const w = await boot();
  const d = w.document;
  const btn = d.querySelector('[data-group="project"]') as any;
  expect(btn).not.toBeNull();
  btn.click();
  await new Promise(r => setTimeout(r, 20));
  const heads = [...d.querySelectorAll("#listBody .proj-h .pname")].map(e => e.textContent);
  expect(heads.sort()).toEqual(["idlegame", "smarthome"]);
  expect(d.querySelectorAll("#listBody .card").length).toBe(2);
  // In der Gruppe steht das Projekt schon oben, nicht noch einmal auf der Karte
  expect(d.querySelectorAll("#listBody .card .proj").length).toBe(0);
  expect(w.localStorage.getItem("herdr:group")).toBe('"project"');
  (d.querySelector('[data-group="status"]') as any).click();
  await new Promise(r => setTimeout(r, 20));
  expect(d.querySelectorAll("#listBody .proj-h").length).toBe(0);
  w.localStorage.removeItem("herdr:group");
  await w.happyDOM.abort(); w.close();
});

test("Bild per Strg+V ins Eingabefeld: wird hochgeladen und als Pfad eingefügt", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const ta = d.getElementById("msg") as any;
  ta.value = "Schau mal";
  calls.length = 0;
  const file = new (w as any).File([new Uint8Array([137, 80, 78, 71])], "image.png", { type: "image/png" });
  const ev = new (w as any).Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "clipboardData", { value: { files: [file], items: [{ kind: "file", type: "image/png", getAsFile: () => file }], getData: () => "" } });
  ta.dispatchEvent(ev);
  await new Promise(r => setTimeout(r, 100));
  expect(ev.defaultPrevented).toBe(true);
  expect(calls.some(c => c.p === "/api/agents/w1:p2/image")).toBe(true);
  expect(ta.value).toBe("Schau mal [Bild 1] ");
  // Zweites Bild bekommt die nächste Nummer, beim Senden stehen die echten Pfade drin
  ta.dispatchEvent(ev2(w, file));
  await new Promise(r => setTimeout(r, 100));
  expect(ta.value).toBe("Schau mal [Bild 1] [Bild 2] ");
  // Direkt dahinter getippter Text darf nicht am Pfad kleben
  ta.value += "ist das ok?";
  calls.length = 0;
  (d.querySelector("[data-send]") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/agents/w1:p2/prompt")!.body).toEqual({ text: "Schau mal /home/alex/Bilder/herdr-app-x.png /home/alex/Bilder/herdr-app-x.png ist das ok?" });
  await w.happyDOM.abort(); w.close();
});

test("Text einfügen bleibt normales Einfügen", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  calls.length = 0;
  const ev = new (w as any).Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "clipboardData", { value: { files: [], items: [{ kind: "string", type: "text/plain" }], getData: () => "hallo" } });
  d.getElementById("msg")!.dispatchEvent(ev);
  await new Promise(r => setTimeout(r, 50));
  expect(ev.defaultPrevented).toBe(false);
  expect(calls.some(c => c.p.endsWith("/image"))).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("Markdown-Tabelle im Chat wird als Tabelle gezeigt, seitlich scrollbar, Text drumherum bleibt", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const t = d.querySelector(".feed .msg-text .tablewrap table")!;
  expect(t).not.toBeNull();
  expect([...t.querySelectorAll("th")].map(e => e.textContent)).toEqual(["Name", "Wert"]);
  const rows = [...t.querySelectorAll("tbody tr")].map(r => [...r.querySelectorAll("td")].map(c => c.textContent));
  expect(rows).toEqual([["eins", "fett"], ["zwei <b>", "2"]]);
  expect(t.querySelector("td strong")!.textContent).toBe("fett");
  expect((t.querySelectorAll("th")[1] as any).style.textAlign).toBe("center");
  const txt = t.closest(".msg-text")!.textContent!;
  expect(txt).toContain("Übersicht:");
  expect(txt).toContain("Ende.");
  expect(txt).not.toContain("|---");
  await w.happyDOM.abort(); w.close();
});

test("Angeheftete Agents stehen oben in eigenem Abschnitt", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, pinned: true } : a) } });
  await new Promise(r => setTimeout(r, 20));
  const first = d.querySelector("#listBody .section-h")!;
  expect(first.textContent).toContain("Angeheftet");
  const cards = [...d.querySelectorAll("#listBody .card")];
  expect(cards.length).toBe(2);
  expect(cards[0].getAttribute("data-card")).toBe("w1:p2");
  expect(cards[0].querySelector('.pintg[aria-pressed="true"]')).not.toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Agent-Menü: Anheften schickt pinned true an den Server", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  (d.querySelector("[data-agent-menu]") as any).click();
  const b = [...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Anheften") as any;
  expect(b).not.toBeUndefined();
  calls.length = 0;
  b.click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/agents/w1:p2/pin")).toEqual({ m: "PUT", p: "/api/agents/w1:p2/pin", body: { pinned: true } });
  await w.happyDOM.abort(); w.close();
});

test("Bildpfade in eigenen Nachrichten erscheinen als [Bild N], nicht als Pfad", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const u = [...d.querySelectorAll(".feed .msg-user")].map(e => e.textContent);
  expect(u).toContain("Schau [Bild 1] und [Bild 2] an");
  await w.happyDOM.abort(); w.close();
});

test("Backspace direkt hinter [Bild N] löscht den ganzen Platzhalter samt Bild", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const ta = d.getElementById("msg") as any;
  ta.value = "Schau [Bild 1] und [Bild 2]";
  ta.setSelectionRange(14, 14);
  const ev = new (w as any).KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true });
  ta.dispatchEvent(ev);
  expect(ev.defaultPrevented).toBe(true);
  expect(ta.value).toBe("Schau und [Bild 2]");
  expect(ta.selectionStart).toBe(6);
  // Normales Zeichen: Backspace bleibt normal
  ta.value = "abc"; ta.setSelectionRange(3, 3);
  const ev2 = new (w as any).KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true });
  ta.dispatchEvent(ev2);
  expect(ev2.defaultPrevented).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("[Bild N] im Verlauf ist anklickbar und öffnet das Bild groß", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const b = d.querySelector(".feed .msg-user .imgref") as any;
  expect(b.textContent).toBe("[Bild 1]");
  b.click();
  await new Promise(r => setTimeout(r, 20));
  const img = d.querySelector("#sheetHost .lightbox img") as any;
  expect(img.getAttribute("src")).toBe("/api/image?path=" + encodeURIComponent("/home/alex/bilder/herdr-app-2026-11-20T08-15-14-439Z.png"));
  (d.querySelector("#sheetHost .lightbox") as any).click();
  expect(d.querySelector("#sheetHost .lightbox")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Tipp 'Im Chat besprechen': Text landet im Eingabefeld, nichts wird abgeschickt, Tipp gilt als verstanden", async () => {
  withTip = true; tipNow = TIP;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const ta = d.getElementById("msg") as any;
    ta.value = "Meine Notiz";
    calls.length = 0;
    const b = [...d.querySelectorAll("[data-tipkey]")].find(x => x.textContent === "Im Chat besprechen") as any;
    b.click();
    await new Promise(r => setTimeout(r, 50));
    expect(ta.value).toBe("Meine Notiz\n\nZu diesem Hinweis:\n\n> Heads up · Die Grenze verschiebt Stufe 2 auf Tag 9.\n>\n> **Kürzere Abwesenheit**\n> * Bisher 6 Stunden.\n> * Jetzt 2 Stunden.\n\n");
    expect(calls.some(c => c.p.endsWith("/prompt"))).toBe(false);
    expect(calls.filter(c => c.p.endsWith("/tip")).map(c => c.body)).toEqual([{ key: "1" }]);
  } finally { withTip = false; }
});

test("Komprimierung erscheint als kurze Info, Zusammenfassung nur aufklappbar", async () => {
  withCompact = true;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const c = d.querySelector(".feed details.compact") as any;
    expect(c).not.toBeNull();
    expect(c.open).toBe(false);
    expect(c.querySelector("summary")!.textContent).toContain("Unterhaltung automatisch komprimiert");
    expect(c.querySelector(".msg-text strong")!.textContent).toBe("Ziel:");
    expect([...d.querySelectorAll(".feed .msg-user")].map(e => e.textContent)).toEqual(["Vorher", "Weiter"]);
  } finally { withCompact = false; }
});

test("Bild über den Foto-Knopf: Platzhalter sofort im Eingabefeld, Fokus dort, Cursor hinter Leerzeichen", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const ta = d.getElementById("msg") as any;
  ta.value = ""; (d.body as any).focus?.();
  const inp = d.getElementById("photoInput") as any;
  const file = new (w as any).File([new Uint8Array([137, 80, 78, 71])], "image.png", { type: "image/png" });
  Object.defineProperty(inp, "files", { value: [file], configurable: true });
  inp.dispatchEvent(new (w as any).Event("change", { bubbles: true }));
  // Noch vor dem Ende des Uploads: Platzhalter steht, Tastatur kann los
  expect(ta.value).toBe("[Bild 1] ");
  expect(d.activeElement).toBe(ta);
  expect(ta.selectionStart).toBe(ta.value.length);
  // Senden während des Uploads schickt keinen rohen Platzhalter
  calls.length = 0;
  ta.value += "schau";
  (d.querySelector("[data-send]") as any).click();
  await new Promise(r => setTimeout(r, 150));
  const sent = calls.find(c => c.p === "/api/agents/w1:p2/prompt");
  expect(sent ? sent.body.text : "").not.toContain("[Bild 1]");
  await w.happyDOM.abort(); w.close();
});

test("Foto-Knopf fokussiert das Eingabefeld schon beim Antippen (iOS-Tastatur)", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const ta = d.getElementById("msg") as any;
  let picked = false;
  (d.getElementById("photoInput") as any).click = () => { picked = true; expect(d.activeElement).toBe(ta); };
  (d.querySelector("[data-photo]") as any).click();
  expect(picked).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Chat eines fertigen Agents öffnen: zählt als gesehen, Agent wird 'bereit'", async () => {
  const a = STATE.agents[1] as any, old = a.status;
  a.status = "done";
  try {
    const w = await boot();
    const d = w.document;
    const counts = () => d.getElementById("counts")!.textContent!.replace(/\s+/g, "");
    expect(counts()).toContain("1fertig");
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect(counts()).toContain("0fertig");
    expect(counts()).toContain("1bereit");
    // Auf dem Server gespeichert, damit es auf allen Geräten gilt
    expect(calls.filter(c => c.p === "/api/seen").map(c => c.body)).toEqual([{ ids: ["w1:p2"] }]);
    await w.happyDOM.abort(); w.close();
  } finally { a.status = old; }
});

test("Tipp ohne Chat-Option (erste Stufe): 'Im Chat besprechen' gibt es trotzdem, füllt das Feld und blendet den Tipp aus", async () => {
  withTip = true;
  tipNow = { tag: "Heads up", line: "Gesehen gilt nur pro Gerät.", explanation: "", options: [{ key: "1", label: "Learn more" }, { key: "2", label: "Knew this already" }, { key: "3", label: "Dismiss" }] };
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const ta = d.getElementById("msg") as any;
    ta.value = "";
    calls.length = 0;
    const b = [...d.querySelectorAll(".tipcard button")].find(x => x.textContent === "Im Chat besprechen") as any;
    expect(b).toBeTruthy();
    b.click();
    await new Promise(r => setTimeout(r, 50));
    expect(ta.value).toBe("Zu diesem Hinweis:\n\n> Heads up · Gesehen gilt nur pro Gerät.\n\n");
    expect(d.activeElement).toBe(ta);
    expect(calls.some(c => c.p.endsWith("/prompt"))).toBe(false);
    expect(calls.filter(c => c.p.endsWith("/tip")).map(c => c.body)).toEqual([{ key: "3" }]);
  } finally { withTip = false; tipNow = null; }
});

test("Tipp mit Erklärung: kein Knopf 'Mehr erfahren', die Erklärung ist aufklappbar", async () => {
  withTip = true;
  tipNow = { tag: "Heads up", line: "Kurz.", explanation: "Lang erklärt.", options: [{ key: "1", label: "Learn more" }, { key: "2", label: "Knew this already" }, { key: "3", label: "Dismiss" }] };
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect([...d.querySelectorAll(".tipcard button")].map(b => b.textContent)).toEqual(["Wusste ich schon", "Im Chat besprechen"]);
    expect(d.querySelector(".tipcard details.tipx")).not.toBeNull();
  } finally { withTip = false; tipNow = null; }
});

test("Nach Projekt: zuletzt aktives Projekt oben, egal welcher Status", async () => {
  const [a1, a2] = STATE.agents as any[], o1 = a1.lastActive, o2 = a2.lastActive, s1 = a1.status;
  a1.status = "idle"; a1.lastActive = Date.now(); a2.lastActive = Date.now() - 3600_000;
  try {
    let w = await boot(), d = w.document;
    (d.querySelector('[data-group="project"]') as any).click();
    await new Promise(r => setTimeout(r, 20));
    expect([...d.querySelectorAll("#listBody .proj-h .pname")].map(e => e.textContent)).toEqual(["smarthome", "idlegame"]);
    w.localStorage.removeItem("herdr:group");
    await w.happyDOM.abort(); w.close();
    a1.lastActive = Date.now() - 7200_000;
    w = await boot(); d = w.document;
    (d.querySelector('[data-group="project"]') as any).click();
    await new Promise(r => setTimeout(r, 20));
    expect([...d.querySelectorAll("#listBody .proj-h .pname")].map(e => e.textContent)).toEqual(["idlegame", "smarthome"]);
    w.localStorage.removeItem("herdr:group");
    await w.happyDOM.abort(); w.close();
  } finally { a1.lastActive = o1; a2.lastActive = o2; a1.status = s1; }
});

test("Vom Server als gesehen gemeldeter Agent erscheint als 'bereit', ohne lokale Markierung", async () => {
  const a = STATE.agents[1] as any, old = a.status;
  a.status = "done"; a.seen = true;
  try {
    const w = await boot();
    const d = w.document;
    expect(d.getElementById("counts")!.textContent!.replace(/\s+/g, "")).toContain("0fertig");
    await w.happyDOM.abort(); w.close();
  } finally { a.status = old; delete a.seen; }
});

test("Ordner-Vertrauen erscheint als Karte mit deutschen Knöpfen, 'Ja' schickt Option 2", async () => {
  const a = STATE.agents[0] as any, old = a.dialog;
  a.dialog = { hash: "trust000000000000", kind: "trust", title: "", question: "Diesem Ordner vertrauen?", detail: "/home/alex/src/neu", options: ["No, exit", "Yes, I trust this folder"], descs: ["", ""], freeText: null, cursor: 1 };
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p1"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const card = d.querySelector(".feed .perm.trust") as any;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain("/home/alex/src/neu");
    const btns = [...card.querySelectorAll("button[data-opt]")] as any[];
    expect(btns.map(b => b.textContent)).toEqual(["Ja, vertrauen", "Nein, beenden"]);
    await new Promise(r => setTimeout(r, 750));
    calls.length = 0;
    btns[0].click();
    await new Promise(r => setTimeout(r, 50));
    expect(calls.find(c => c.p.endsWith("/answer"))!.body).toMatchObject({ hash: "trust000000000000", option: 2 });
    await w.happyDOM.abort(); w.close();
  } finally { a.dialog = old; }
});

test("Neu gestarteter Agent ohne Nachrichten steht nach Projekt oben (Startzeit zählt)", async () => {
  const [a1, a2] = STATE.agents as any[], o1 = a1.lastActive, o2 = a2.lastActive, s2 = a2.since;
  a1.lastActive = Date.now() - 60_000; a2.lastActive = null; a2.since = Date.now();
  try {
    const w = await boot(), d = w.document;
    (d.querySelector('[data-group="project"]') as any).click();
    await new Promise(r => setTimeout(r, 20));
    expect([...d.querySelectorAll("#listBody .proj-h .pname")].map(e => e.textContent)).toEqual(["idlegame", "smarthome"]);
    w.localStorage.removeItem("herdr:group");
    await w.happyDOM.abort(); w.close();
  } finally { a1.lastActive = o1; a2.lastActive = o2; a2.since = s2; }
});

test("MCP-Anmeldung: Karte mit Link, eingefügte Adresse geht an die Anmeldung, nicht in die Warteschlange", async () => {
  withAuth = true;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const card = d.querySelector(".feed .authcard") as any;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain("higgsfield");
    expect(card.querySelector("a").getAttribute("href")).toBe("https://example.ai/oauth?a=1&redirect_uri=http%3A%2F%2Flocalhost%3A5%2Fcallback");
    const ta = d.getElementById("msg") as any;
    ta.value = "http://localhost:5/callback?code=1";
    calls.length = 0;
    (d.querySelector("[data-send]") as any).click();
    await new Promise(r => setTimeout(r, 50));
    expect(calls.filter(c => c.p.endsWith("/auth")).map(c => c.body)).toEqual([{ text: "http://localhost:5/callback?code=1" }]);
    expect(calls.some(c => c.p.endsWith("/prompt"))).toBe(false);
    await w.happyDOM.abort(); w.close();
  } finally { withAuth = false; }
});

test("Offenes Terminal-Menü (/mcp) erscheint im Chat, Knöpfe schicken Pfeil, Enter, Esc", async () => {
  withPanel = true;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const card = d.querySelector(".feed .panelcard") as any;
    expect(card).not.toBeNull();
    expect(card.querySelector("pre").textContent).toBe("Manage MCP servers\n❯ 1. higgsfield");
    calls.length = 0;
    for (const k of ["down", "enter", "esc"]) (card.querySelector('[data-pkey="' + k + '"]') as any).click();
    for (let i = 0; i < 100 && calls.filter(c => c.p === "/api/panes/w1:p2/keys").length < 3; i++) await new Promise(r => setTimeout(r, 20));
    expect(calls.filter(c => c.p === "/api/panes/w1:p2/keys").map(c => c.body.keys)).toEqual([["down"], ["enter"], ["esc"]]);
    await w.happyDOM.abort(); w.close();
  } finally { withPanel = false; }
});

const key = (w: any, el: any, k: string, o: any = {}) => { const ev = new w.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o }); el.dispatchEvent(ev); return ev; };

test("Enter schickt ab, Shift+Enter macht eine neue Zeile", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const ta = d.getElementById("msg") as any;
  ta.value = "Hallo";
  calls.length = 0;
  const se = key(w, ta, "Enter", { shiftKey: true });
  expect(se.defaultPrevented).toBe(false);
  await new Promise(r => setTimeout(r, 30));
  expect(calls.some(c => c.p.endsWith("/prompt"))).toBe(false);
  const ev = key(w, ta, "Enter");
  expect(ev.defaultPrevented).toBe(true);
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p.endsWith("/prompt"))!.body).toEqual({ text: "Hallo" });
  await w.happyDOM.abort(); w.close();
});

test("Pfeiltasten im leeren Feld holen frühere eigene Nachrichten, eigener Text wird nie überschrieben", async () => {
  withHist = true;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const ta = d.getElementById("msg") as any;
    ta.value = "";
    expect(key(w, ta, "ArrowUp").defaultPrevented).toBe(true);
    expect(ta.value).toBe("dritte");
    key(w, ta, "ArrowUp"); expect(ta.value).toBe("zweite\nmit Zeile");
    key(w, ta, "ArrowUp"); expect(ta.value).toBe("erste");
    key(w, ta, "ArrowUp"); expect(ta.value).toBe("erste");
    key(w, ta, "ArrowDown"); expect(ta.value).toBe("zweite\nmit Zeile");
    key(w, ta, "ArrowDown"); key(w, ta, "ArrowDown"); expect(ta.value).toBe("");
    // Eigener Text: Pfeil bleibt normale Cursorbewegung
    ta.value = "mein Text";
    expect(key(w, ta, "ArrowUp").defaultPrevented).toBe(false);
    expect(ta.value).toBe("mein Text");
    // Geholte Nachricht bearbeitet: dann auch nicht mehr blättern
    ta.value = ""; key(w, ta, "ArrowUp"); ta.value += " geändert";
    expect(key(w, ta, "ArrowUp").defaultPrevented).toBe(false);
    expect(ta.value).toBe("dritte geändert");
    await w.happyDOM.abort(); w.close();
  } finally { withHist = false; }
});

test("Offenes Terminal-Menü: Pfeile, Enter und Esc der Tastatur gehen ans Menü, solange das Feld leer ist", async () => {
  withPanel = true;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const ta = d.getElementById("msg") as any;
    ta.value = "";
    calls.length = 0;
    for (const k of ["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Enter", "Escape"]) expect(key(w, ta, k).defaultPrevented).toBe(true);
    await new Promise(r => setTimeout(r, 50));
    expect(calls.filter(c => c.p === "/api/panes/w1:p2/keys").map(c => c.body.keys)).toEqual([["down"], ["up"], ["right"], ["left"], ["enter"], ["esc"]]);
    expect(calls.some(c => c.p.endsWith("/prompt"))).toBe(false);
    expect(ta.value).toBe("");
    await w.happyDOM.abort(); w.close();
  } finally { withPanel = false; }
});

test("Autovervollständigung bei '/': Vorschläge, Pfeile wählen, Tab/Enter übernimmt, Esc schließt", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const ta = d.getElementById("msg") as any;
  const typeIn = async (v: string) => { ta.value = v; ta.dispatchEvent(new (w as any).Event("input", { bubbles: true })); await new Promise(r => setTimeout(r, 60)); };
  const names = () => [...d.querySelectorAll(".slash [data-slash]")].map((e: any) => e.dataset.slash);
  await typeIn("/c");
  expect(names()).toEqual(["clear", "compact", "commit-commands:commit", "mcp"]);
  await typeIn("/com");
  expect(names()).toEqual(["compact", "commit-commands:commit"]);
  key(w, ta, "ArrowDown");
  expect((d.querySelector(".slash .on") as any).dataset.slash).toBe("commit-commands:commit");
  calls.length = 0;
  expect(key(w, ta, "Enter").defaultPrevented).toBe(true);
  expect(ta.value).toBe("/commit-commands:commit ");
  expect(calls.some(c => c.p.endsWith("/prompt"))).toBe(false);
  expect(d.querySelector(".slash")).toBeNull();
  // Teil mitten im Namen passt auch, Klick übernimmt
  await typeIn("/mc");
  (d.querySelector('.slash [data-slash="mcp"]') as any).click();
  expect(ta.value).toBe("/mcp ");
  // Esc schließt, normaler Text zeigt nichts
  await typeIn("/cl");
  key(w, ta, "Escape");
  expect(d.querySelector(".slash")).toBeNull();
  await typeIn("hallo /c");
  expect(d.querySelector(".slash")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Autovervollständigung: vollständig getippter Befehl bleibt sichtbar, Enter schickt ihn dann direkt ab", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const ta = d.getElementById("msg") as any;
  ta.value = "/mcp"; ta.dispatchEvent(new (w as any).Event("input", { bubbles: true }));
  await new Promise(r => setTimeout(r, 60));
  expect([...d.querySelectorAll(".slash [data-slash]")].map((e: any) => e.dataset.slash)).toEqual(["mcp"]);
  calls.length = 0;
  key(w, ta, "Enter");
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p.endsWith("/prompt"))!.body).toEqual({ text: "/mcp" });
  expect(d.querySelector(".slash")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Autovervollständigung: nur '/' zeigt alle Befehle", async () => {
  manyCmds = true;
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const ta = d.getElementById("msg") as any;
  ta.value = "/"; ta.dispatchEvent(new (w as any).Event("input", { bubbles: true }));
  await new Promise(r => setTimeout(r, 60));
  expect([...d.querySelectorAll(".slash [data-slash]")].length).toBe(20);
  manyCmds = false;
  await w.happyDOM.abort(); w.close();
});

test("Senden, während im Terminal etwas blockt: Hinweis erscheint lange genug, Text bleibt im Feld", async () => {
  blockSend = true;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const ta = d.getElementById("msg") as any;
    ta.value = "Wichtige Nachricht";
    key(w, ta, "Enter");
    await new Promise(r => setTimeout(r, 2600));
    const t = d.getElementById("toast") as any;
    expect(t.textContent).toContain("Menü offen");
    expect(t.classList.contains("show")).toBe(true);
    expect(ta.value).toBe("Wichtige Nachricht");
    await w.happyDOM.abort(); w.close();
  } finally { blockSend = false; }
});

test("Arbeitender Agent: Dauer läuft sichtbar mit, Tokens stehen dabei, letzte Gruppe heißt 'Arbeitet gerade'", async () => {
  withSpinner = true;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const t = d.querySelector(".feed .thinking") as any;
    expect(t.textContent).toContain("10 Min 47 s");
    expect(t.textContent).toContain("11,2k Tokens");
    expect(t.textContent).toContain("denkt nach");
    const sums = [...d.querySelectorAll(".feed details.work summary b")].map((x: any) => x.textContent);
    expect(sums).toEqual(["Hat gearbeitet", "Arbeitet gerade"]);
    // Eingereihte Nachricht: sichtbar, als wartend markiert, nach der Statuszeile
    const pend = d.querySelector(".feed .msg-user.pending") as any;
    expect(pend.textContent).toContain("Und das <hier> bitte auch");
    expect(pend.textContent).toContain("wartet");
    expect(d.querySelector(".feed")!.innerHTML.indexOf("pending")).toBeGreaterThan(d.querySelector(".feed")!.innerHTML.indexOf("thinking"));
    await new Promise(r => setTimeout(r, 2100));
    expect((d.querySelector(".feed .thinking") as any).textContent).not.toContain("10 Min 47 s");
    await w.happyDOM.abort(); w.close();
  } finally { withSpinner = false; }
});

test("Verbrauch: Kosten-Chip im Agent, Tipp zeigt Input, Output und Kosten je Modell", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const chip = d.querySelector("[data-usage]") as any;
  expect(chip.textContent).toContain("80,23 $");
  chip.click();
  const sh = d.querySelector("#sheetHost .sheet") as any;
  const t = sh.textContent;
  expect(t).toContain("80,23 $");
  expect(t).toContain("241,7 Mio");   // Input gesamt
  expect(t).toContain("239,6 Mio");   // davon aus dem Cache
  expect(t).toContain("818k");        // Output
  expect(t).toContain("Opus 5.5");
  expect(t).toContain("Haiku 5.5");
  expect(t).toContain("30");          // Subagent-Antworten
  await w.happyDOM.abort(); w.close();
});

test("Frage mit Teilfragen: Fortschritt und Reiter statt roher Reiterzeile, Frage vollständig", async () => {
  const a = STATE.agents[0] as any, old = a.dialog;
  a.dialog = { hash: "multi000000000000", kind: "question", title: "Conda-Envs", question: "In Miniconda gibt es zwei Umgebungen. Brauchst du die noch?", detail: "", options: ["Können weg", "Als venv nachbauen", "Type something.", "Chat about this"], descs: ["Miniconda weg.", "Neu bauen.", "", ""], freeText: 3,
    tabs: [{ label: "Codex", done: true }, { label: "Conda-Envs", done: false }, { label: "ComfyUI", done: false }], step: 1 };
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p1"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const card = d.querySelector(".feed .perm.ask-q") as any;
    expect(card.querySelector(".q").textContent).toContain("In Miniconda gibt es zwei Umgebungen. Brauchst du die noch?");
    expect(card.querySelector(".qstep").textContent).toContain("Frage 2 von 3");
    const tabs = [...card.querySelectorAll(".qtabs span")].map((x: any) => x.className + ":" + x.textContent);
    expect(tabs).toEqual(["done:✓ Codex", "cur:Conda-Envs", ":ComfyUI"]);
    expect(card.textContent).not.toContain("Submit");
    await w.happyDOM.abort(); w.close();
  } finally { a.dialog = old; }
});

// Browser-Tab (Selkies unter /browser/)
const withBrowser = (on: boolean, browserAt = Date.now()) => ({ ...STATE, browser: on, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, browserAt } : a) });

test("Browser-Tab erscheint nur, wenn der Server ihn anbietet", async () => {
  const w = await boot();
  const d = w.document;
  const tab = () => d.querySelector('.tabbar [data-tab="browser"]') as any;
  expect(tab().hidden).toBe(true);
  FakeWS.last!.push({ type: "state", data: withBrowser(true) });
  await new Promise(r => setTimeout(r, 20));
  expect(tab().hidden).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("Browser-Tab bettet /browser/ ein, Verlassen entfernt den Rahmen", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: withBrowser(true) });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('.tabbar [data-tab="browser"]') as any).click();
  await new Promise(r => setTimeout(r, 20));
  const f = d.querySelector("#browserFrame iframe") as any;
  expect(f).not.toBeNull();
  expect(f.getAttribute("src")).toBe("/browser/");
  expect((d.getElementById("app") as any).dataset.tab).toBe("browser");
  expect(w.location.hash).toBe("#browser");
  // Neuer Zustand zeichnet neu, der Rahmen bleibt derselbe (Stream läuft weiter)
  FakeWS.last!.push({ type: "state", data: withBrowser(true) });
  await new Promise(r => setTimeout(r, 20));
  expect(d.querySelector("#browserFrame iframe")).toBe(f);
  expect(d.getElementById("browserHead")!.textContent).toContain("idlegame");
  (d.querySelector('.tabbar [data-tab="agents"]') as any).click();
  await new Promise(r => setTimeout(r, 20));
  expect(d.querySelector("#browserFrame iframe")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Agent im Browser: Kennzeichen auf der Karte, Tippen öffnet den Browser", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: withBrowser(true) });
  await new Promise(r => setTimeout(r, 20));
  const card = d.querySelector('[data-card="w1:p2"]')!;
  expect(card.querySelector(".bmark")).not.toBeNull();
  expect(d.querySelector('[data-card="w1:p1"] .bmark')).toBeNull();
  (card.querySelector(".bmark") as any).click();
  await new Promise(r => setTimeout(r, 20));
  expect((d.getElementById("app") as any).dataset.tab).toBe("browser");
  // Länger als 3 Minuten her: kein Kennzeichen mehr
  FakeWS.last!.push({ type: "state", data: withBrowser(true, Date.now() - 4 * 60 * 1000) });
  await new Promise(r => setTimeout(r, 20));
  expect(d.querySelector('[data-card="w1:p2"] .bmark')).toBeNull();
  expect(d.getElementById("browserHead")!.textContent).toContain("kein Agent");
  await w.happyDOM.abort(); w.close();
});

test("Browser-Schritte im Chat: eigene Zeile mit Live-Knopf", async () => {
  withBrowserFeed = true;
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: withBrowser(true) });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const bt = d.querySelector(".feed .btool")!;
  expect(bt.textContent).toContain("Öffnet");
  expect(bt.textContent).toContain("https://example.org");
  const bts = d.querySelectorAll(".feed .btool");
  expect(bts.length).toBe(2);
  expect(bts[1].textContent).toContain("Klickt");
  expect(bts[1].textContent).toContain("Anmelden");
  expect(d.querySelector(".thinking [data-open-browser]")).not.toBeNull();
  (bt.querySelector("[data-open-browser]") as any).click();
  await new Promise(r => setTimeout(r, 20));
  expect((d.getElementById("app") as any).dataset.tab).toBe("browser");
  withBrowserFeed = false;
  await w.happyDOM.abort(); w.close();
});

test("Server schaltet den Browser ab: Tab wird verlassen", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: withBrowser(true) });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('.tabbar [data-tab="browser"]') as any).click();
  await new Promise(r => setTimeout(r, 20));
  FakeWS.last!.push({ type: "state", data: withBrowser(false) });
  await new Promise(r => setTimeout(r, 20));
  expect((d.getElementById("app") as any).dataset.tab).toBe("agents");
  expect(d.querySelector("#browserFrame iframe")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Desktop: Browser steht beschriftet neben Agents und Projekten und ist dort ausgewählt", async () => {
  const w = await boot();
  const d = w.document;
  const seg = () => d.querySelector('#listSeg [data-tab="browser"]') as any;
  expect(seg().hidden).toBe(true);
  FakeWS.last!.push({ type: "state", data: withBrowser(true) });
  await new Promise(r => setTimeout(r, 20));
  expect(seg().hidden).toBe(false);
  expect(seg().textContent).toBe("Browser");
  seg().click();
  await new Promise(r => setTimeout(r, 20));
  expect(seg().getAttribute("aria-pressed")).toBe("true");
  expect((d.querySelector('#listSeg [data-tab="agents"]') as any).getAttribute("aria-pressed")).toBe("false");
  expect(d.querySelector("#browserFrame iframe")).not.toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Freigabe mit Countdown: Uhr läuft lokal herunter, in Karte und Liste", async () => {
  const a = STATE.agents[0] as any, old = a.dialog;
  a.dialog = { hash: "cd00000000000000", kind: "permission", title: "", question: "Do you want to proceed?", detail: "npm run deploy", options: ["Yes", "No"], descs: ["", ""], freeText: null, autoBlock: 38, deny: 2 };
  try {
    const w = await boot();
    const d = w.document;
    expect(d.querySelector('.card[data-card="w1:p1"] .autoblock')!.textContent).toContain("0:38");
    (d.querySelector('[data-agent="w1:p1"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const cd = d.querySelector(".feed .perm .autoblock") as any;
    expect(cd.textContent).toContain("automatisch abgelehnt");
    expect(cd.textContent).toContain("0:38");
    await new Promise(r => setTimeout(r, 2100));
    expect((d.querySelector(".feed .perm .autoblock") as any).textContent).not.toContain("0:38");
    await w.happyDOM.abort(); w.close();
  } finally { a.dialog = old; }
});

test("Mehrfachauswahl: Kästchen, Absenden-Knopf, Umschalten bei gleichem Hash wird neu gezeichnet", async () => {
  const a = STATE.agents[0] as any, old = a.dialog;
  const dlg = { hash: "msel000000000000", kind: "question", title: "Farben", question: "Welche Farben magst du?", detail: "", options: ["Rot", "Gruen", "Blau", "Type something", "Chat about this"], descs: ["Warm", "Frisch", "Ruhig", "", ""], freeText: 4,
    multi: true, checked: [false, true, false, false, false], submitAt: 4, cursor: 1, tabs: [{ label: "Farben", done: true }], step: 0 };
  a.dialog = dlg;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p1"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const card = () => d.querySelector(".feed .perm.ask-q") as any;
    const on = () => [...card().querySelectorAll("button[data-opt].on")].map((x: any) => x.dataset.opt);
    expect(on()).toEqual(["2"]);
    expect(card().textContent).not.toContain("Type something");
    const sub = card().querySelector('button[data-opt="submit"]');
    expect(sub.textContent).toContain("Auswahl absenden");
    FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map((x: any) => x.id === "w1:p1" ? { ...x, dialog: { ...dlg, checked: [true, true, false, false, false] } } : x) } });
    await new Promise(r => setTimeout(r, 800));
    expect(on()).toEqual(["1", "2"]);
    calls.length = 0;
    card().querySelector('button[data-opt="submit"]').click();
    await new Promise(r => setTimeout(r, 50));
    expect(calls.find(c => c.p.endsWith("/answer"))?.body).toEqual({ hash: "msel000000000000", option: "submit" });
    await w.happyDOM.abort(); w.close();
  } finally { a.dialog = old; }
});

test("Verworfene Nachricht (cache-tax): Karte mit Trotzdem senden und Nicht senden", async () => {
  withDrop = "msg";
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, status: "done" } : a) } });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const card = d.querySelector(".dropcard")!;
  expect(card.textContent).toContain("Cache ist kalt");
  expect(card.textContent).toContain("Hallo nochmal");
  expect(card.querySelector("[data-dropsend]")!.textContent).toContain("1,03 $");
  (card.querySelector("[data-dropsend]") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p.endsWith("/dropped"))).toEqual({ m: "POST", p: "/api/agents/w1:p2/dropped", body: { id: "d1", send: true } });
  expect(d.querySelector(".dropcard")).toBeNull();
  withDrop = false;
  await w.happyDOM.abort(); w.close();
});

test("Verworfene Nachricht: Nicht senden holt den Text ins Eingabefeld zurück", async () => {
  withDrop = "msg";
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, status: "done" } : a) } });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  calls.length = 0;
  (d.querySelector(".dropcard [data-dropno]") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p.endsWith("/dropped"))!.body).toEqual({ id: "d1", send: false });
  expect((d.getElementById("msg") as any).value).toContain("Hallo nochmal");
  withDrop = false;
  await w.happyDOM.abort(); w.close();
});

test("Verworfene Nachricht ohne bekannten Text: nur Hinweis und Ausblenden", async () => {
  withDrop = "nomsg";
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, status: "done" } : a) } });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const card = d.querySelector(".dropcard")!;
  expect(card.querySelector("[data-dropsend]")).toBeNull();
  expect(card.textContent).toContain("nochmal");
  expect(card.querySelector("[data-dropno]")!.textContent).toContain("Ausblenden");
  withDrop = false;
  await w.happyDOM.abort(); w.close();
});

test("Browser-Tab: Knopf Tastatur fokussiert das Eingabefeld von Selkies, zweiter Tipp schließt", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: withBrowser(true) });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('.tabbar [data-tab="browser"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  const fd = (d.querySelector("#browserFrame iframe") as any).contentDocument;
  const inp = fd.createElement("input");
  inp.id = "keyboard-input-assist"; inp.setAttribute("aria-hidden", "true");
  fd.body.appendChild(inp);
  const btn = () => d.querySelector("#browserHead [data-browser-kbd]") as any;
  expect(btn().textContent).toContain("Tastatur");
  btn().click();
  expect(fd.activeElement).toBe(inp);
  expect(inp.hasAttribute("aria-hidden")).toBe(false);
  expect(btn().getAttribute("aria-pressed")).toBe("true");
  btn().click();
  expect(fd.activeElement).not.toBe(inp);
  expect(btn().getAttribute("aria-pressed")).toBe("false");
  await w.happyDOM.abort(); w.close();
});

test("Sprachnachricht: Mikrofon nimmt auf, zweites Tippen schickt an /api/transcribe und setzt den Text ins Feld", async () => {
  const w = await boot();
  const d = w.document;
  const tracks: any[] = [];
  (w as any).navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => { const t = { stopped: false, stop() { this.stopped = true; } }; tracks.push(t); return [t]; } }) };
  class FakeMR {
    static isTypeSupported(t: string) { return t === "audio/mp4"; }
    mimeType = "audio/mp4"; state = "inactive"; ondataavailable: any; onstop: any;
    start() { this.state = "recording"; }
    stop() { this.state = "inactive"; this.ondataavailable?.({ data: new (w as any).Blob(["abc"], { type: "audio/mp4" }) }); setTimeout(() => this.onstop?.(), 0); }
  }
  (w as any).MediaRecorder = FakeMR;
  FakeWS.last!.push({ type: "state", data: { ...STATE, voice: true } });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  (d.getElementById("msg") as any).value = "Vorher";
  calls.length = 0;
  (d.querySelector("[data-mic]") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(d.querySelector("[data-mic]")!.classList.contains("rec")).toBe(true);
  expect((d.getElementById("msg") as any).placeholder).toContain("Aufnahme");
  await new Promise(r => setTimeout(r, 800));
  (d.querySelector("[data-mic]") as any).click();
  await new Promise(r => setTimeout(r, 150));
  expect(calls.some(c => c.p === "/api/transcribe" && c.m === "POST")).toBe(true);
  expect((d.getElementById("msg") as any).value).toBe("Vorher Hallo aus Groq");
  expect(d.querySelector("[data-mic]")!.classList.contains("rec")).toBe(false);
  expect(tracks.every(t => t.stopped)).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Sprachnachricht: Senden während der Aufnahme beendet sie, wartet auf den Text und schickt alles zusammen", async () => {
  const w = await boot();
  const d = w.document;
  (w as any).navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) };
  class FakeMR {
    static isTypeSupported(t: string) { return t === "audio/mp4"; }
    mimeType = "audio/mp4"; ondataavailable: any; onstop: any;
    start() {}
    stop() { this.ondataavailable?.({ data: new (w as any).Blob(["abc"], { type: "audio/mp4" }) }); setTimeout(() => this.onstop?.(), 0); }
  }
  (w as any).MediaRecorder = FakeMR;
  FakeWS.last!.push({ type: "state", data: { ...STATE, voice: true } });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  (d.getElementById("msg") as any).value = "Vorher";
  (d.querySelector("[data-mic]") as any).click();
  await new Promise(r => setTimeout(r, 800));
  calls.length = 0;
  (d.querySelector("[data-send]") as any).click();
  await new Promise(r => setTimeout(r, 200));
  const order = calls.filter(c => c.p === "/api/transcribe" || c.p === "/api/agents/w1:p2/prompt").map(c => c.p);
  expect(order).toEqual(["/api/transcribe", "/api/agents/w1:p2/prompt"]);
  expect(calls.find(c => c.p === "/api/agents/w1:p2/prompt")!.body).toEqual({ text: "Vorher Hallo aus Groq" });
  expect((d.getElementById("msg") as any).value).toBe("");
  expect(d.querySelector("[data-mic]")!.classList.contains("rec")).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("iPhone-App vom Home-Bildschirm: Agent öffnen ändert die Adresse nicht (iOS würde sonst die Mikrofon-Erlaubnis zurücknehmen)", async () => {
  const w = await boot(w => {
    Object.defineProperty(w.navigator, "userAgent", { value: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", configurable: true });
    Object.defineProperty(w.navigator, "standalone", { value: true, configurable: true });
  });
  const d = w.document;
  const before = w.location.href;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(w.location.href).toBe(before);
  await w.happyDOM.abort(); w.close();
});

test("Im normalen Browser steht der offene Agent weiter in der Adresse", async () => {
  const w = await boot();
  (w.document.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(w.location.hash).toBe("#agent-w1-p2");
  await w.happyDOM.abort(); w.close();
});

const SEC: { local: boolean; state: any } = { local: false, state: { configured: true, totp: false, passkeys: [] } };
async function openSettings() {
  const w = await boot();
  (w.document.querySelector('[data-tab="settings"]') as any).click();
  await new Promise(r => setTimeout(r, 150));
  return w;
}

test("Einstellungen bleiben stehen, wenn ein Agent arbeitet: kein Neuaufbau, Eingabe und Scrollstand bleiben", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p1"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  (d.querySelector('[data-tab="settings"]') as any).click();
  await new Promise(r => setTimeout(r, 150));
  const field = d.getElementById("vModel") as any;
  field.value = "halb getippt";
  const sc = d.querySelector("#p-main .scroll") as any; sc.scrollTop = 300;
  const busy = { ...STATE, agents: STATE.agents.map((a: any) => ({ ...a, status: "working" })) };
  FakeWS.last!.push({ type: "state", data: busy });
  // Neue Chat-Nachricht des offenen Agents (der Auslöser beim Springen)
  FakeWS.last!.push({ type: "feed", pane: "w1:p1" });
  await new Promise(r => setTimeout(r, 150));
  expect(d.getElementById("vModel")).toBe(field);
  expect((d.getElementById("vModel") as any).value).toBe("halb getippt");
  expect((d.querySelector("#p-main .scroll") as any).scrollTop).toBe(300);
  await w.happyDOM.abort(); w.close();
});

test("Einstellungen Spracheingabe: zeigt Anbieter, Modell und nur den Anfang des Schlüssels, Speichern schickt neuen Schlüssel", async () => {
  const w = await openSettings();
  const d = w.document;
  expect((d.getElementById("vBase") as any).value).toBe("https://api.groq.com/openai/v1");
  expect((d.getElementById("vModel") as any).value).toBe("whisper-large-v3-turbo");
  expect((d.getElementById("vKey") as any).value).toBe("");
  expect((d.getElementById("vKey") as any).placeholder).toContain("gsk_…1234");
  expect(d.getElementById("voiceGroup")!.textContent).toContain("aus dem Dienst");
  // Vorlage OpenAI füllt Adresse und Modell
  (d.querySelector('[data-vpreset="openai"]') as any).click();
  expect((d.getElementById("vBase") as any).value).toBe("https://api.openai.com/v1");
  (d.getElementById("vKey") as any).value = "sk-neu-9999";
  calls.length = 0;
  (d.querySelector("[data-vsave]") as any).click();
  await new Promise(r => setTimeout(r, 80));
  const put = calls.find(c => c.p === "/api/settings/voice" && c.m === "PUT")!;
  expect(put.body).toEqual({ baseUrl: "https://api.openai.com/v1", model: "whisper-1", language: "de", key: "sk-neu-9999" });
  expect((d.getElementById("vKey") as any).value).toBe("");
  expect(d.getElementById("voiceGroup")!.textContent).toContain("aus der App");
  calls.length = 0;
  (d.querySelector("[data-vtest]") as any).click();
  await new Promise(r => setTimeout(r, 80));
  expect(calls.some(c => c.p === "/api/settings/voice/test")).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Einstellungen Browser: Status, Version übernehmen, Neustart erst nach zweitem Tippen", async () => {
  (STATE as any).browser = true;
  const w = await openSettings();
  (STATE as any).browser = false;
  const d = w.document;
  const g = d.getElementById("browserSetGroup")!;
  expect(g.textContent).toContain("Chrome/158.0.1");
  expect(g.textContent).toContain("verbunden");
  expect((d.getElementById("bVer") as any).value).toBe("0.0.84");
  (d.querySelector("[data-blatest]") as any).click();
  expect((d.getElementById("bVer") as any).value).toBe("0.0.86");
  calls.length = 0;
  (d.querySelector("[data-bsave]") as any).click();
  await new Promise(r => setTimeout(r, 80));
  expect(calls.find(c => c.p === "/api/settings/browser/mcp")!.body).toEqual({ version: "0.0.86", cdp: "http://127.0.0.1:9222" });
  calls.length = 0;
  (d.querySelector("[data-brestart]") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.some(c => c.p === "/api/settings/browser/restart")).toBe(false);
  expect(d.querySelector("[data-brestart]")!.textContent).toContain("Wirklich");
  (d.querySelector("[data-brestart]") as any).click();
  await new Promise(r => setTimeout(r, 80));
  expect(calls.some(c => c.p === "/api/settings/browser/restart")).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Agent arbeitet und der Chat wird neu gezeichnet: das Eingabefeld bleibt dasselbe Element und behält den Fokus (iOS-Tastatur bleibt offen)", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 120));
  const ta = d.getElementById("msg") as any;
  ta.focus(); ta.value = "Ich tippe gerade"; ta.dispatchEvent(new w.Event("input", { bubbles: true }));
  let blurs = 0; ta.addEventListener("blur", () => blurs++);
  // Neuer Zustand während der Arbeit: Kontext und Plan ändern sich, Chat wird neu gezeichnet
  const next = { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, ctx: 72, plan: [["A", "done"], ["B", "done"]] } : a) };
  FakeWS.last!.push({ type: "state", data: next });
  await new Promise(r => setTimeout(r, 60));
  expect(d.querySelector(".planbar")!.textContent).toContain("Plan 2/2");
  expect(d.getElementById("msg") === ta).toBe(true);
  expect(d.activeElement === ta).toBe(true);
  expect(ta.value).toBe("Ich tippe gerade");
  expect(blurs).toBe(0);
  // Wechsel zu einem anderen Agent baut das Feld dagegen neu
  (d.querySelector('[data-agent="w1:p1"]') as any).click();
  await new Promise(r => setTimeout(r, 120));
  expect(d.getElementById("msg") === ta).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("Neue Sitzung ohne Nachricht: aufgeräumte Startkarte statt Terminaltext, Modell aus dem Startbildschirm", async () => {
  withWelcome = true;
  try {
    const w = await boot();
    const d = w.document;
    const W = { version: "2.1.330", model: "Haiku 5.5", modelId: "claude-haiku-5-5", effort: "low", plan: "Claude Ultra", cwd: "~/src/neu" };
    const next = { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, status: "idle", title: "", project: "neu", cwd: "/home/alex/src/neu", hasHistory: false, welcome: W, model: "claude-haiku-5-5", effort: "low", plan: [], subs: 0, usage: null } : a) };
    FakeWS.last!.push({ type: "state", data: next });
    await new Promise(r => setTimeout(r, 30));
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 150));
    const card = d.querySelector(".welcomecard")!;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain("neu");
    expect(card.textContent).toContain("Haiku 5.5");
    expect(card.textContent).toContain("Claude Code 2.1.330");
    expect(card.textContent).toContain("erste Nachricht");
    expect(d.querySelector(".screenfeed")).toBeNull();
    expect(d.querySelector(".feed")!.textContent).not.toContain("reflect");
    expect(d.querySelector(".dhead b")!.textContent).toBe("neu");
    await w.happyDOM.abort(); w.close();
  } finally { withWelcome = false; }
});

test("Tipp mit 'Verstanden': kein zusätzliches 'Ausblenden', das macht dasselbe", async () => {
  withTip = true;
  tipNow = TIP;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect([...d.querySelectorAll(".tipcard button")].map(b => b.textContent)).toEqual(["Verstanden", "Im Chat besprechen"]);
  } finally { withTip = false; tipNow = null; }
});

// Touch-Ereignis mit Fingern an Bildschirmpunkten (happy-dom kennt TouchEvent nicht vollständig)
function touch(w: any, el: any, type: string, pts: [number, number][]) {
  const ev = new w.Event(type, { bubbles: true, cancelable: true });
  const list = pts.map(([x, y], i) => ({ identifier: i, clientX: x, clientY: y }));
  Object.defineProperty(ev, "touches", { value: type === "touchend" ? [] : list });
  Object.defineProperty(ev, "changedTouches", { value: list });
  el.dispatchEvent(ev);
  return ev;
}
async function openBrowserTouch() {
  const w = await boot(w => { w.matchMedia = (q: string) => ({ matches: q.includes("coarse"), media: q, addEventListener() {}, removeEventListener() {} }); });
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: withBrowser(true) });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('.tabbar [data-tab="browser"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  // happy-dom lädt den Rahmen asynchron: warten, bis sein Dokument da ist
  for (let i = 0; i < 100 && !(d.querySelector("#browserFrame iframe") as any)?.contentDocument; i++) await new Promise(r => setTimeout(r, 20));
  return w;
}

test("Browser am Handy: feste Desktop-Größe, Wischen verschiebt nur den Ausschnitt, nichts geht an den Browser", async () => {
  const w = await openBrowserTouch();
  const d = w.document;
  const f = d.querySelector("#browserFrame iframe") as any;
  expect(f.style.width).toBe("1280px");
  expect(f.style.height).toBe("800px");
  const ov = d.querySelector("#browserFrame .btouch") as any;
  expect(ov).not.toBeNull();
  const fd = f.contentDocument; const seen: string[] = [];
  for (const t of ["mousedown", "mouseup", "click"]) fd.addEventListener(t, () => seen.push(t));
  const before = f.style.transform;
  touch(w, ov, "touchstart", [[200, 300]]);
  const mv = touch(w, ov, "touchmove", [[120, 240]]);
  touch(w, ov, "touchend", [[120, 240]]);
  expect(mv.defaultPrevented).toBe(true);
  expect(f.style.transform).not.toBe(before);
  expect(f.style.transform).toContain("translate(-80px, -60px)");
  expect(seen).toEqual([]);
  await w.happyDOM.abort(); w.close();
});

test("Browser am Handy: kurzer Tipp klickt an der passenden Stelle im Browser", async () => {
  const w = await openBrowserTouch();
  const d = w.document;
  const f = d.querySelector("#browserFrame iframe") as any;
  const ov = d.querySelector("#browserFrame .btouch") as any;
  const fd = f.contentDocument; const seen: any[] = [];
  for (const t of ["mousedown", "mouseup"]) fd.addEventListener(t, (e: any) => seen.push([t, e.clientX, e.clientY]));
  // erst 100/50 verschieben, dann bei (30, 40) tippen: Punkt im Browser (130, 90) bei Zoom 1
  touch(w, ov, "touchstart", [[200, 300]]); touch(w, ov, "touchmove", [[100, 250]]); touch(w, ov, "touchend", [[100, 250]]);
  const r = ov.getBoundingClientRect();
  touch(w, ov, "touchstart", [[r.left + 30, r.top + 40]]); touch(w, ov, "touchend", [[r.left + 30, r.top + 40]]);
  expect(seen).toEqual([["mousedown", 130, 90], ["mouseup", 130, 90]]);
  await w.happyDOM.abort(); w.close();
});

test("Browser am Handy: zwei Finger zoomen die Ansicht, der Knopf wechselt zwischen ganzer Seite und 1:1", async () => {
  const w = await openBrowserTouch();
  const d = w.document;
  const f = d.querySelector("#browserFrame iframe") as any;
  const ov = d.querySelector("#browserFrame .btouch") as any;
  touch(w, ov, "touchstart", [[100, 100], [200, 100]]);
  touch(w, ov, "touchmove", [[50, 100], [250, 100]]);
  touch(w, ov, "touchend", [[50, 100], [250, 100]]);
  expect(f.style.transform).toContain("scale(2)");
  const zb = d.querySelector("[data-browser-zoom]") as any;
  zb.click();
  expect(f.style.transform).not.toContain("scale(2)");
  expect(f.style.transform).not.toContain("scale(1)");
  zb.click();
  expect(f.style.transform).toContain("scale(1)");
  await w.happyDOM.abort(); w.close();
});

test("Browser am Handy: zwei Finger gemeinsam wischen scrollt die Seite im Browser, die Ansicht bleibt", async () => {
  const w = await openBrowserTouch();
  const d = w.document;
  const f = d.querySelector("#browserFrame iframe") as any;
  const ov = d.querySelector("#browserFrame .btouch") as any;
  const fd = f.contentDocument; const wheels: any[] = [], moves: any[] = [];
  fd.addEventListener("wheel", (e: any) => wheels.push([e.deltaX, e.deltaY, e.deltaMode]));
  fd.addEventListener("mousemove", (e: any) => moves.push([e.clientX, e.clientY]));
  const before = f.style.transform;
  // beide Finger 250 px nach oben: Seite scrollt nach unten, ganze Radschritte zu je 120 px (Selkies rät sonst die Schrittgröße)
  touch(w, ov, "touchstart", [[100, 300], [200, 300]]);
  for (let i = 1; i <= 5; i++) touch(w, ov, "touchmove", [[100, 300 - i * 50], [200, 300 - i * 50]]);
  touch(w, ov, "touchend", [[100, 50], [200, 50]]);
  expect(f.style.transform).toBe(before);
  expect(wheels).toEqual([[0, 1, 2], [0, 1, 2]]);
  // Zeiger steht vorher unter den Fingern (Mitte), damit das richtige Element scrollt
  expect(moves[0]).toEqual([150, 300]);
  await w.happyDOM.abort(); w.close();
});

const SLEEPER = { sessionId: "s9", cwd: "/home/alex/src/alt", project: "alt", title: "Alte Sitzung", ws: "w1", model: "claude-opus-5-5", effort: "high", mode: "auto", sleptAt: Date.now() - 3600_000, lastActive: Date.now() - 20 * 3600_000, auto: true };

test("Schlafende Agents stehen gestrichelt in der normalen Liste, nach letzter Nachricht sortiert; Tippen weckt und öffnet", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, sleeping: [SLEEPER, { ...SLEEPER, sessionId: "s8", title: "Ganz neu", lastActive: Date.now() + 1000 }] } });
  await new Promise(r => setTimeout(r, 20));
  expect([...d.querySelectorAll("#listBody .section-h")].some(x => x.textContent!.includes("Schlafend"))).toBe(false);
  const cards = [...d.querySelectorAll("#listBody .card")];
  const wk = (c: any) => c.querySelector("[data-wake]")?.getAttribute("data-wake");
  const iOld = cards.findIndex(c => wk(c) === "s9"), iNew = cards.findIndex(c => wk(c) === "s8");
  expect(iNew).toBeGreaterThanOrEqual(0);
  expect(iNew).toBeLessThan(iOld);
  const card = cards[iOld];
  expect(card.classList.contains("sleeping")).toBe(true);
  expect(card.textContent).toContain("Schläft");
  // Nach Projekt gruppiert: auch dort, in der eigenen Projektgruppe
  (d.querySelector('[data-group="project"]') as any).click();
  expect([...d.querySelectorAll("#listBody .proj-h .pname")].map(x => x.textContent)).toContain("alt");
  expect(d.querySelector('#listBody [data-wake="s9"]')).not.toBeNull();
  (d.querySelector('[data-group="status"]') as any).click();
  // Statusfilter zeigt nur laufende
  (d.querySelector('[data-filter="working"]') as any).click();
  expect(d.querySelector("[data-wake]")).toBeNull();
  (d.querySelector('[data-filter="working"]') as any).click();
  calls.length = 0;
  (d.querySelector('#listBody .cardhit[data-wake="s9"]')!.closest(".card")!.querySelector(".title") as any).click();
  await new Promise(r => setTimeout(r, 100));
  expect(calls.find(c => c.p === "/api/sleeping/s9/wake")?.m).toBe("POST");
  expect(d.querySelector("#app")!.getAttribute("data-mview")).toBe("main");
  await w.happyDOM.abort(); w.close();
});

test("Nadel auf der Karte heftet an und ab, ohne den Chat zu öffnen; bei Schlafenden über die Sitzung", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, sleeping: [SLEEPER] } });
  await new Promise(r => setTimeout(r, 20));
  calls.length = 0;
  (d.querySelector('[data-pin-agent="w1:p2"] svg') as any).dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  // Sofort umgeschaltet (der Testserver liefert danach wieder den alten Zustand)
  expect(d.querySelector('[data-pin-agent="w1:p2"]')!.getAttribute("aria-pressed")).toBe("true");
  expect(d.querySelector("#listBody .section-h")!.textContent).toContain("Angeheftet");
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/agents/w1:p2/pin")).toEqual({ m: "PUT", p: "/api/agents/w1:p2/pin", body: { pinned: true } });
  expect(w.location.hash).not.toBe("#agent-w1-p2");   // Chat nicht geöffnet
  FakeWS.last!.push({ type: "state", data: { ...STATE, sleeping: [SLEEPER] } });
  await new Promise(r => setTimeout(r, 20));
  calls.length = 0;
  (d.querySelector('[data-pin-session="s9"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/sessions/s9/pin")?.body).toEqual({ pinned: true });
  expect(calls.some(c => c.p.endsWith("/wake"))).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("Schlafende: Entfernen fragt nach und schickt DELETE, ohne aufzuwecken", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, sleeping: [SLEEPER] } });
  await new Promise(r => setTimeout(r, 20));
  calls.length = 0;
  (d.querySelector('[data-forget="s9"]') as any).click();
  const b = [...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Entfernen") as any;
  b.click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/sleeping/s9")?.m).toBe("DELETE");
  expect(calls.some(c => c.p.endsWith("/wake"))).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("Agent-Menü: Schlafen legen schickt sleep; Einstellungen speichern die Stundenzahl", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, status: "done", kind: "claude" } : a) } });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  (d.querySelector("[data-agent-menu]") as any).click();
  const b = [...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Schlafen legen") as any;
  expect(b).not.toBeUndefined();
  calls.length = 0;
  b.click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/agents/w1:p2/sleep")?.m).toBe("POST");
  (d.querySelector('[data-tab="settings"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  calls.length = 0;
  (d.querySelector('[data-sleep-hours="6"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/settings" && c.m === "PUT")?.body.sleepHours).toBe(6);
  expect(d.querySelector('[data-sleep-hours="6"]')!.getAttribute("aria-pressed")).toBe("true");
  await w.happyDOM.abort(); w.close();
});

test("Zusammenfassung oben in der Liste: Kennzahlen, Antippen öffnet, Zusammenfassen und Gelesen gehen an den Server", async () => {
  const w = await boot();
  const d = w.document;
  await new Promise(r => setTimeout(r, 50));
  const b = d.querySelector(".brief")!;
  expect(b.querySelector(".bs")!.textContent).toBe("2 Agents · 1 Commit · 2 Dateien · 1,50 $");
  expect(b.querySelectorAll(".bitem").length).toBe(2);
  expect(b.querySelector(".bitem .bx")!.textContent).toBe("Fertig, alles grün.");
  expect(b.querySelector('.bitem[data-wake="s9"]')).not.toBeNull();
  calls.length = 0;
  (d.querySelector("[data-brief-sum]") as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(calls.some(c => c.p === "/api/brief/summarize" && c.m === "POST")).toBe(true);
  expect(d.querySelector(".bitem .bx.ai")!.textContent).toBe("Login fertig, nichts offen.");
  (d.querySelector("[data-brief-toggle]") as any).click();
  expect(d.querySelector(".bitems")).toBeNull();
  (d.querySelector("[data-brief-toggle]") as any).click();
  (d.querySelector("[data-brief-seen]") as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(calls.some(c => c.p === "/api/brief/seen" && c.m === "POST")).toBe(true);
  (d.querySelector('.bitem[data-brief-open="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(d.querySelector(".feed")).not.toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Git im Tab Änderungen: Branch, PR mit Checks, Diff auf Antippen, Push mit Rückfrage, Commit als Auftrag", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  (d.querySelector('[data-view="changes"]') as any).click();
  await new Promise(r => setTimeout(r, 80));
  const g = d.querySelector(".gitcard")!;
  expect(g.querySelector(".branch")!.textContent).toBe("feat/login");
  expect(g.textContent).toContain("2 zum Pushen");
  expect(g.querySelector(".prrow")!.getAttribute("href")).toBe("https://github.com/a/b/pull/12");
  expect(g.querySelector(".checks")!.textContent).toBe("✗ 1✓ 1");
  expect(g.querySelectorAll(".gfile").length).toBe(2);
  expect(g.querySelector("[data-git-pr]")).toBeNull();
  expect(g.querySelectorAll(".gcommit b").length).toBe(1);
  (d.querySelector('[data-gfile="src/a.ts"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(lastQuery).toBe("?path=src%2Fa.ts");
  expect(d.querySelectorAll(".gdiff tr.hk").length).toBe(1);
  expect(d.querySelectorAll(".gdiff td.m:not(.ln)").length).toBe(1);
  expect(d.querySelectorAll(".gdiff td.p:not(.ln)").length).toBe(1);
  calls.length = 0;
  (d.querySelector("[data-git-push]") as any).click();
  expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Pushen?");
  ([...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Push") as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(calls.some(c => c.p === "/api/agents/w1:p2/git/push" && c.m === "POST")).toBe(true);
  (d.querySelector("[data-git-commit]") as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(calls.find(c => c.p === "/api/agents/w1:p2/prompt")!.body.text).toContain("committe");
  expect(d.querySelector(".feed")).not.toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Vorschau: Knopf an Karte und im Chat, öffnet den Dev-Server im Rahmen, Schließen löscht das Cookie", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, previews: [{ port: 5173, host: "127.0.0.1", name: "node", cwd: "/home/alex/src/idlegame" }] } });
  await new Promise(r => setTimeout(r, 20));
  const mark = d.querySelector('[data-card="w1:p2"] .pmark') as any;
  expect(mark.textContent).toBe("Vorschau :5173");
  expect(d.querySelector('[data-card="w1:p1"] .pmark')).toBeNull();
  mark.click();
  expect(d.querySelector(".pview iframe")!.getAttribute("src")).toBe("/preview/5173/");
  // Antippen der Marke öffnet nicht zusätzlich den Chat
  expect(d.querySelector(".feed")).toBeNull();
  calls.length = 0;
  (d.querySelector("[data-pv-close]") as any).click();
  await new Promise(r => setTimeout(r, 40));
  expect(d.querySelector(".pview")).toBeNull();
  expect(calls.some(c => c.p === "/api/preview" && c.m === "DELETE")).toBe(true);
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(d.querySelector('.cfgrow [data-preview="5173"]')).not.toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Vorschau auf eigenem Host: iframe meldet sich per Einmal-Link an, Tab öffnet den Vorschau-Host", async () => {
  pvPing = true;
  const w = await boot();
  const d = w.document;
  const PO = "http://localhost:" + srv.port;
  FakeWS.last!.push({ type: "state", data: { ...STATE, previewOrigin: PO, previews: [{ port: 5173, host: "127.0.0.1", name: "node", cwd: "/home/alex/src/idlegame" }] } });
  await new Promise(r => setTimeout(r, 20));
  calls.length = 0;
  (d.querySelector('[data-card="w1:p2"] .pmark') as any).click();
  await new Promise(r => setTimeout(r, 80));
  expect(calls.find(c => c.p === "/api/preview/ticket")!.body).toEqual({ port: 5173 });
  expect(d.querySelector(".pview iframe")!.getAttribute("src")).toBe(PO + "/__herdr/auth?t=tk&to=%2Fpreview%2F5173%2F");
  expect(d.querySelector(".pview a.iconbtn")!.getAttribute("href")).toBe(PO + "/preview/5173/");
  // Neu laden holt einen frischen Link (das Ticket gilt nur einmal)
  calls.length = 0;
  (d.querySelector("[data-pv-reload]") as any).click();
  await new Promise(r => setTimeout(r, 80));
  expect(calls.some(c => c.p === "/api/preview/ticket")).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Vorschau auf eigenem Host ohne Access-Anmeldung dort: Hinweis und Anmelden im neuen Tab statt leerem Rahmen", async () => {
  pvPing = false;
  const w = await boot();
  const d = w.document;
  const PO = "http://localhost:" + srv.port;
  const opened: any[] = [];
  (w as any).open = () => { const fake: any = { location: { href: "" }, close() {} }; opened.push(fake); return fake; };
  FakeWS.last!.push({ type: "state", data: { ...STATE, previewOrigin: PO, previews: [{ port: 5173, host: "127.0.0.1", name: "node", cwd: "/home/alex/src/idlegame" }] } });
  await new Promise(r => setTimeout(r, 20));
  calls.length = 0;
  (d.querySelector('[data-card="w1:p2"] .pmark') as any).click();
  await new Promise(r => setTimeout(r, 80));
  expect(calls.some(c => c.p === "/api/preview/ticket")).toBe(false);
  expect(d.querySelector(".pview iframe")).toBeNull();
  const btn = d.querySelector("[data-pv-signin]") as any;
  expect(btn).not.toBeNull();
  btn.click();
  await new Promise(r => setTimeout(r, 80));
  expect(opened.length).toBe(1);
  expect(opened[0].location.href).toBe(PO + "/__herdr/auth?t=tk&to=%2Fpreview%2F5173%2F");
  // Zurück in der App: mit Anmeldung lädt der Rahmen
  pvPing = true;
  w.dispatchEvent(new w.Event("focus"));
  await new Promise(r => setTimeout(r, 120));
  expect(d.querySelector(".pview iframe")!.getAttribute("src")).toContain("/__herdr/auth?t=tk");
  await w.happyDOM.abort(); w.close();
  pvPing = true;
});

test("Suche in allen Verläufen: Knopf ab 3 Zeichen, Enter sucht, Treffer markiert, beendete Sitzung wird fortgesetzt", async () => {
  const w = await boot();
  const d = w.document;
  const q = d.getElementById("q") as any;
  q.value = "tu"; q.dispatchEvent(new w.Event("input", { bubbles: true }));
  expect(d.querySelector("[data-tsearch]")).toBeNull();
  q.value = "tunnel"; q.dispatchEvent(new w.Event("input", { bubbles: true }));
  expect(d.querySelector("[data-tsearch]")!.textContent).toContain("„tunnel“ in allen Verläufen suchen");
  q.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await new Promise(r => setTimeout(r, 60));
  expect(lastQuery).toBe("?q=tunnel");
  const hits = [...d.querySelectorAll(".tshit")];
  expect(hits.length).toBe(2);
  expect(hits[0].querySelector("mark")!.textContent).toBe("Tunnel");
  // Snippet wird escaped
  expect(hits[0].querySelector(".tsx")!.innerHTML).toContain("&lt;b&gt;");
  expect(hits[1].textContent).toContain("läuft");
  calls.length = 0;
  (hits[0] as any).click();
  expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Sitzung fortsetzen?");
  ([...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Fortsetzen") as any).click();
  await new Promise(r => setTimeout(r, 80));
  expect(calls.find(c => c.p === "/api/sessions/s7/resume")!.body).toEqual({ cwd: "/home/alex/src/web", kind: "claude" });
  await w.happyDOM.abort(); w.close();
});

test("Vorlesen: Knopf an der Antwort liest bereinigten Text, Schalter liest automatisch, wenn der Agent fertig ist", async () => {
  const spoken: string[] = [];
  const w = await boot(w => {
    w.SpeechSynthesisUtterance = class { text: string; constructor(t: string) { this.text = t; } };
    w.speechSynthesis = { speak(u: any) { spoken.push(u.text); }, cancel() {}, getVoices: () => [] };
  });
  const d = w.document;
  (d.querySelector('[data-agent="w1:p1"]') as any).click();
  await new Promise(r => setTimeout(r, 80));
  const btns = [...d.querySelectorAll(".feed [data-speak]")];
  // Nur die letzte Antwort der Runde hat einen Knopf
  expect(btns.length).toBe(1);
  (btns[0] as any).click();
  expect(spoken.join(" ")).toContain("Übersicht:");
  expect(spoken.join(" ")).not.toContain("|");
  expect(d.querySelector(".feed [data-speak]")!.classList.contains("on")).toBe(true);
  spoken.length = 0;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  (d.querySelector("[data-autoread]") as any).click();
  expect(d.querySelector("[data-autoread]")!.getAttribute("aria-pressed")).toBe("true");
  expect(spoken[0]).toContain("Vorlesen an");
  spoken.length = 0;
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, status: "done" } : a) } });
  await new Promise(r => setTimeout(r, 80));
  expect(spoken.join(" ")).toContain("idlegame.");
  expect(spoken.join(" ")).toContain("Übersicht:");
  await w.happyDOM.abort(); w.close();
});

test("Kosten unter Aktivität: Zeitraum, Summe mit Vergleich, Balken je Tag antippbar, Projekte, Sitzungen öffnen", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('.tabbar [data-tab="activity"]') as any).click();
  await new Promise(r => setTimeout(r, 30));
  (d.querySelector('[data-actview="costs"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(lastQuery).toBe("?days=30");
  expect(d.querySelector(".chero b")!.textContent).toBe("121 $");
  expect(d.querySelector(".chero span")!.textContent).toContain("+21 % zum Zeitraum davor");
  expect(d.querySelectorAll(".cbar").length).toBe(30);
  // Ohne Auswahl steht der letzte Tag unter dem Diagramm
  expect(d.querySelector(".cday span")!.textContent).toBe("20,00 $");
  (d.querySelectorAll(".cbar")[28] as any).click();
  expect(d.querySelector(".cday span")!.textContent).toBe("40,00 $");
  expect(d.querySelector(".cday small")!.textContent).toBe("idlegame 30,00 $ · web 10,00 $");
  expect(d.querySelectorAll(".cbar.sel").length).toBe(1);
  // Zehn Projekte, der Rest zusammengefasst
  const rows = [...d.querySelectorAll(".crow:not(.plain) .cn")].map(x => x.textContent);
  expect(rows.length).toBe(11);
  expect(rows[10]).toBe("Weitere (2)");
  expect(d.querySelectorAll(".crow.plain").length).toBe(2);
  (d.querySelector('[data-cdays="90"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(lastQuery).toBe("?days=90");
  expect(d.querySelector(".cbars.dense")).not.toBeNull();
  calls.length = 0;
  (d.querySelector('[data-cost-session="s7"]') as any).click();
  expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Sitzung fortsetzen?");
  (d.querySelector("#sheetHost [data-act='1']") as any).click();
  (d.querySelector('[data-cost-session="s2"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(d.querySelector(".feed")).not.toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Kosten auch in der rechten Spalte und über den Verbrauch eines Agents erreichbar", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('#sideSeg [data-sideview="costs"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect((d.getElementById("sideTl") as any).hidden).toBe(true);
  expect(d.querySelector("#sideCosts .chero b")!.textContent).toBe("121 $");
  expect(d.querySelector('#sideSeg [data-sideview="costs"]')!.getAttribute("aria-pressed")).toBe("true");
  (d.querySelector('#sideSeg [data-sideview="tl"]') as any).click();
  expect((d.getElementById("sideCosts") as any).hidden).toBe(true);
  (d.querySelector('.card[data-card="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  (d.querySelector("[data-usage]") as any).click();
  (d.querySelector("#sheetHost [data-open-costs]") as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(d.querySelector("#sheetHost .sheet")).toBeNull();
  expect(d.querySelector("#p-main .chero b")!.textContent).toBe("121 $");
  await w.happyDOM.abort(); w.close();
});

test("Dateien anhängen: kein Bild wird [Datei N], beim Senden der Pfad, im Verlauf der Name zum Herunterladen", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const ta = d.getElementById("msg") as any;
  ta.value = "Lies";
  calls.length = 0;
  const inp = d.getElementById("photoInput") as any;
  expect(inp.hasAttribute("accept")).toBe(false);
  expect(inp.multiple).toBe(true);
  const pdf = new (w as any).File([new Uint8Array([37, 80, 68, 70])], "Rechnung März.pdf", { type: "application/pdf" });
  const png = new (w as any).File([new Uint8Array([137, 80, 78, 71])], "a.png", { type: "image/png" });
  Object.defineProperty(inp, "files", { value: [pdf, png], configurable: true });
  inp.dispatchEvent(new (w as any).Event("change", { bubbles: true }));
  await new Promise(r => setTimeout(r, 150));
  expect(ta.value).toBe("Lies [Datei 1] [Bild 2] ");
  expect([...new Set(calls.map(c => c.p).filter(p => /\/(file|image)$/.test(p)))]).toEqual(["/api/agents/w1:p2/file", "/api/agents/w1:p2/image"]);
  // Backspace hinter [Datei 1] löscht den Platzhalter als Ganzes
  ta.value = "Lies [Datei 1] und";
  ta.setSelectionRange(14, 14);
  ta.dispatchEvent(new (w as any).KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }));
  expect(ta.value).toBe("Lies und");
  ta.value = "Lies [Datei 1] [Bild 2] bitte";
  calls.length = 0;
  (d.querySelector("[data-send]") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/agents/w1:p2/prompt")!.body.text).toBe("Lies [Datei 1] /home/alex/Bilder/herdr-app-x.png bitte");
  await w.happyDOM.abort(); w.close();
});

test("Aufträge: eigener Tab mit Karte, Editor baut den Zeitplan, Speichern schickt alles", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('.tabbar [data-tab="jobs"]') as any).click();
  await new Promise(r => setTimeout(r, 80));
  const card = d.querySelector(".jcard")!;
  expect(card.textContent).toContain("Morgen-Briefing");
  expect(card.textContent).toContain("werktags 07:00");
  expect(card.textContent).toContain("3 neue Mails");
  calls.length = 0;
  (d.querySelector("[data-job-run]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.some(c => c.m === "POST" && c.p === "/api/jobs/j1/run")).toBe(true);
  // Neuer Auftrag: wöchentlich Mo und Mi um 06:30, Haiku, Mail
  (d.querySelector("[data-job-new]") as any).click();
  await new Promise(r => setTimeout(r, 60));
  (d.getElementById("jName") as any).value = "Wochenputz";
  (d.getElementById("jPrompt") as any).value = "Räum auf";
  (d.querySelector('[data-jkind="weekly"]') as any).click();
  (d.getElementById("jTime") as any).value = "06:30";
  (d.querySelector('[data-jday="3"]') as any).click();
  // Agent je Auftrag wählbar, vorgewählt die Hintergrund-KI (Claude); Modelle aus dem Katalog als Liste
  expect([...d.querySelectorAll("[data-jengine]")].map((x: any) => x.dataset.jengine)).toEqual(["claude", "codex", "opencode"]);
  expect(d.querySelector('[data-jengine][aria-pressed="true"]')!.getAttribute("data-jengine")).toBe("claude");
  (d.querySelector('[data-pick="job"][data-k="model"][data-val="haiku"]') as any).click();
  (d.getElementById("jEmail") as any).value = "ich@example.org";
  // Gruppe: Standard steht mit Namen da, die andere Gruppe ist wählbar
  const sel = d.getElementById("jTgChat") as any;
  expect(sel.options[0].textContent).toBe("Standard (Allgemein)");
  expect([...sel.options].map((o: any) => o.value)).toEqual(["", "-2"]);
  sel.value = "-2";
  calls.length = 0;
  (d.querySelector("[data-jsave]") as any).click();
  await new Promise(r => setTimeout(r, 40));
  const post = calls.find(c => c.m === "POST" && c.p === "/api/jobs")!;
  expect(post.body).toMatchObject({ name: "Wochenputz", prompt: "Räum auf", cwd: "/home/alex/src/idlegame", cron: "30 6 * * 1,3", engine: "claude", model: "haiku", effort: "medium", email: "ich@example.org", telegram: true, tgChat: "-2" });
  await w.happyDOM.abort(); w.close();
});

test("Bearbeiten erkennt den Zeitplan wieder", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('.tabbar [data-tab="jobs"]') as any).click();
  await new Promise(r => setTimeout(r, 80));
  (d.querySelector('[data-job-edit="j1"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(d.querySelector('[data-jkind="weekdays"]')!.getAttribute("aria-pressed")).toBe("true");
  expect((d.getElementById("jTime") as any).value).toBe("07:00");
  calls.length = 0;
  (d.querySelector("[data-jsave]") as any).click();
  await new Promise(r => setTimeout(r, 40));
  expect(calls.find(c => c.m === "PUT" && c.p === "/api/jobs/j1")!.body.cron).toBe("0 7 * * 1-5");
  await w.happyDOM.abort(); w.close();
});

test("Kopieren öffnet den Editor als neuen Auftrag mit allen Feldern", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('.tabbar [data-tab="jobs"]') as any).click();
  await new Promise(r => setTimeout(r, 80));
  (d.querySelector('[data-job-copy="j1"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(d.querySelector(".jedit h2")!.textContent).toBe("Auftrag kopieren");
  expect((d.getElementById("jName") as any).value).toBe("Morgen-Briefing (Kopie)");
  expect(d.querySelector("[data-jdel]")).toBeNull();
  calls.length = 0;
  (d.querySelector("[data-jsave]") as any).click();
  await new Promise(r => setTimeout(r, 40));
  expect(calls.some(c => c.m === "PUT")).toBe(false);
  expect(calls.find(c => c.m === "POST" && c.p === "/api/jobs")!.body).toMatchObject({ name: "Morgen-Briefing (Kopie)", prompt: "Mails sichten", cwd: "/home/alex/src/idlegame", cron: "0 7 * * 1-5", model: "sonnet", effort: "medium", telegram: true, enabled: true });
  await w.happyDOM.abort(); w.close();
});

test("Aufgabe mit KI verbessern: Opus vorausgewählt, Modell wählbar, Rückgängig", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('.tabbar [data-tab="jobs"]') as any).click();
  await new Promise(r => setTimeout(r, 80));
  (d.querySelector('[data-job-edit="j1"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect((d.getElementById("jOptModel") as any).value).toBe("");
  (d.getElementById("jPrompt") as any).value = "such radios";
  (d.getElementById("jName") as any).value = "Radios";
  const sel = d.getElementById("jOptModel") as any;
  sel.value = "claude|sonnet"; sel.dispatchEvent(new w.Event("change", { bubbles: true }));
  calls.length = 0;
  (d.querySelector("[data-jopt]") as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(calls.find(c => c.p === "/api/jobs/optimize")!.body).toMatchObject({ prompt: "such radios", name: "Radios", optEngine: "claude", optModel: "sonnet", cwd: "/home/alex/src/idlegame", telegram: true });
  expect((d.getElementById("jPrompt") as any).value).toBe("Besser: such radios");
  expect((d.getElementById("jName") as any).value).toBe("Radios");
  expect((d.getElementById("jOptModel") as any).querySelector("option[selected]").value).toBe("claude|sonnet");
  (d.querySelector("[data-jopt-undo]") as any).click();
  expect((d.getElementById("jPrompt") as any).value).toBe("such radios");
  expect(d.querySelector("[data-jopt-undo]")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Löschen auf der Karte fragt einmal nach", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('.tabbar [data-tab="jobs"]') as any).click();
  await new Promise(r => setTimeout(r, 80));
  calls.length = 0;
  const b = d.querySelector('[data-job-del="j1"]') as any;
  b.click();
  await new Promise(r => setTimeout(r, 30));
  expect(b.textContent).toBe("Wirklich löschen?");
  expect(calls.some(c => c.m === "DELETE")).toBe(false);
  b.click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.some(c => c.m === "DELETE" && c.p === "/api/jobs/j1")).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Geteilter Inhalt: Agent wählen, dann stehen Text und Anhänge im Eingabefeld und gehen als Pfade raus", async () => {
  const w = await boot(undefined, "/?share=abc");
  const d = w.document;
  await new Promise(r => setTimeout(r, 120));
  const picks = [...d.querySelectorAll("[data-share-to]")];
  expect(picks.length).toBe(2);
  (d.querySelector('[data-share-to="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 120));
  const ta = d.getElementById("msg") as any;
  expect(ta.value).toBe("Schau dir das an\nhttps://example.org/x [Bild 1] [Datei 2] ");
  calls.length = 0;
  (d.querySelector("[data-send]") as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(calls.find(c => c.p === "/api/agents/w1:p2/prompt")!.body.text).toBe("Schau dir das an\nhttps://example.org/x /home/alex/bilder/herdr-app-1.png /home/alex/.config/herdr-app/uploads/2026-11-26T10-00-00-000Z/plan.pdf");
  await w.happyDOM.abort(); w.close();
});

test("Gespräch: Kopfhörer-Knopf im Chat öffnet die Ansicht, ohne Mikrofon mit klarer Meldung, Beenden schließt", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  (d.querySelector("[data-talk]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(d.querySelector(".talk")).not.toBeNull();
  expect(d.querySelector(".talk .t")!.textContent).toContain("idlegame");
  expect(d.querySelector(".talk .tstatus")!.textContent).toContain("Mikrofon");
  (d.querySelector(".talk [data-talk-close]") as any).click();
  expect(d.querySelector(".talk")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Gespräch: Sätze werden beim Streamen sauber getrennt, Aufnahme wird 16-kHz-WAV", async () => {
  const w = await boot();
  const { takeSentences, wav } = (w as any).HerdrTalk._test;
  expect(takeSentences("Hallo! Wie geht", false)).toEqual([["Hallo!"], " Wie geht"]);
  expect(takeSentences("Version 3.5 ist da", false)).toEqual([[], "Version 3.5 ist da"]);
  expect(takeSentences("Rest ohne Punkt", true)).toEqual([["Rest ohne Punkt"], ""]);
  const b = wav([new (w as any).Float32Array(48000)], 48000);
  expect(b.size).toBe(44 + 16000 * 2);
  await w.happyDOM.abort(); w.close();
});

test("Einstellungen: Stimme, Telegram und Anhänge", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('.tabbar [data-tab="settings"]') as any).click();
  await new Promise(r => setTimeout(r, 80));
  expect(d.getElementById("ttsGroup")!.textContent).toContain("Browser-Stimme");
  expect(d.getElementById("storeGroup")!.textContent).toContain("3 Dateien (4,5 MB), 12 Bilder (21,0 MB)");
  calls.length = 0;
  // KI und Modell fürs Gespräch: alle KIs wählbar, gespeichert mit KI und Modell
  const tp = d.getElementById("tPick") as any;
  tp.value = "codex|gpt-6-luna"; tp.dispatchEvent(new w.Event("change", { bubbles: true }));
  await new Promise(r => setTimeout(r, 30));
  expect(calls.find(c => c.m === "PUT" && c.p === "/api/settings/tts")!.body).toMatchObject({ talkEngine: "codex", talkModels: { codex: "gpt-6-luna" }, voice: "marin" });
  (d.getElementById("gToken") as any).value = "123:abc";
  (d.querySelector("[data-gsave]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.find(c => c.m === "PUT" && c.p === "/api/settings/telegram")!.body).toEqual({ token: "123:abc" });
  // Gruppen: Standard markiert, andere als Standard setzen, testen, hinzufügen, entfernen mit Rückfrage
  const tg = d.getElementById("tgGroup")!;
  expect(tg.textContent).toContain("Allgemein");
  expect(tg.querySelector(".tgdef")!.closest(".row")!.textContent).toContain("Allgemein");
  (tg.querySelector('[data-gdef="-2"]') as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.filter(c => c.m === "PUT" && c.p === "/api/settings/telegram").at(-1)!.body).toEqual({ chat: "-2" });
  (d.querySelector('#tgGroup [data-gtest="-1"]') as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.find(c => c.p === "/api/settings/telegram/test")!.body).toEqual({ chat: "-1" });
  (d.getElementById("gNew") as any).value = "-3";
  (d.querySelector("#tgGroup [data-gadd]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.find(c => c.m === "POST" && c.p === "/api/settings/telegram/groups")!.body).toEqual({ id: "-3" });
  expect(d.getElementById("tgGroup")!.textContent).toContain("Neue Gruppe");
  const delBtn = d.querySelector('#tgGroup [data-gdel="-2"]') as any;
  delBtn.click(); await new Promise(r => setTimeout(r, 30));
  expect(calls.some(c => c.m === "DELETE")).toBe(false);
  delBtn.click(); await new Promise(r => setTimeout(r, 30));
  expect(calls.find(c => c.m === "DELETE")!.p).toBe("/api/settings/telegram/groups/-2");
  (d.querySelector('[data-store-days="7"]') as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.find(c => c.m === "PUT" && c.p === "/api/settings/storage")!.body).toEqual({ days: 7 });
  await w.happyDOM.abort(); w.close();
});

// ---------- Reinreden im Gespräch ----------
const FRAME = 2048 / 48000 * 1000;
// Folge von Lautstärken je Block: [rms, Wiedergabe läuft]
function feedVad(v: any, seq: [number, boolean][]) {
  const out: string[] = [];
  seq.forEach(([r, p], i) => { const e = v.push(r, p); if (e) out.push(i + ":" + e); });
  return out;
}
const blocks = (ms: number, f: (i: number) => [number, boolean]) => Array.from({ length: Math.round(ms / FRAME) }, (_, i) => f(i));
// Stimme mit Silbenpausen: jeder vierte Block deutlich leiser
const voice = (lvl: number, playing: boolean, echo = 0) => (i: number): [number, boolean] => [Math.hypot(i % 4 === 3 ? lvl * 0.3 : lvl, echo), playing];

test("Erkennung: Reinreden in die laufende Wiedergabe kommt durch, trotz Silbenpausen und Rest-Echo", async () => {
  const w = await boot();
  const { makeVad } = (w as any).HerdrTalk._test;
  const v = makeVad(FRAME);
  const seq = [
    ...blocks(1000, () => [0.003, false]),                  // Raum still
    ...blocks(2000, i => [0.01 + 0.02 * Math.abs(Math.sin(i / 3)), true]),  // Begrüßung, Rest-Echo
    ...blocks(1000, voice(0.08, true, 0.02)),               // Nutzer redet rein
  ];
  const ev = feedVad(v, seq);
  expect(ev.length).toBe(1);
  const [at, kind] = ev[0].split(":");
  expect(kind).toBe("start");
  // Innerhalb von 400 ms nach Beginn des Reinredens
  expect((Number(at) - Math.round(3000 / FRAME)) * FRAME).toBeLessThan(400);
  await w.happyDOM.abort(); w.close();
});

test("Erkennung: das Echo der eigenen Stimme löst nicht aus und schraubt die Schwelle danach nicht hoch", async () => {
  const w = await boot();
  const { makeVad } = (w as any).HerdrTalk._test;
  const v = makeVad(FRAME);
  // Lautes Sprach-Echo mit Silbenrhythmus, mehrere Sätze mit kurzen Lücken dazwischen
  const echo = blocks(6000, i => [i % 30 < 2 ? 0.004 : 0.03 + 0.09 * Math.abs(Math.sin(i / 2.5)), i % 30 >= 2]);
  expect(feedVad(v, [...blocks(500, () => [0.003, false]), ...echo])).toEqual([]);
  // Nach der Wiedergabe gilt wieder die leise Schwelle: normales Sprechen startet schnell
  const after = feedVad(v, [...blocks(1500, () => [0.003, false]), ...blocks(400, voice(0.05, false))]);
  expect(after[0]).toMatch(/:start$/);
  expect(v.threshold(false)).toBeLessThan(0.02);
  await w.happyDOM.abort(); w.close();
});

test("Erkennung: Ende nach 750 ms Stille, zu kurze Geräusche werden verworfen", async () => {
  const w = await boot();
  const { makeVad } = (w as any).HerdrTalk._test;
  const v = makeVad(FRAME);
  const ev = feedVad(v, [...blocks(500, () => [0.003, false]), ...blocks(1500, voice(0.06, false)), ...blocks(1000, () => [0.003, false])]);
  expect(ev.map(e => e.split(":")[1])).toEqual(["start", "end"]);
  const v2 = makeVad(FRAME);
  const ev2 = feedVad(v2, [...blocks(500, () => [0.003, false]), ...blocks(200, () => [0.08, false]), ...blocks(1000, () => [0.003, false])]);
  expect(ev2.map(e => e.split(":")[1])).toEqual(["start", "short"]);
  await w.happyDOM.abort(); w.close();
});

test("Echo-Abschrift: was nur die eigene Stimme war, wird erkannt", async () => {
  const w = await boot();
  const { isEcho } = (w as any).HerdrTalk._test;
  expect(isEcho("der Agent baut gerade den Login", "Hallo! Der Agent baut gerade den Login und testet ihn.")).toBe(true);
  expect(isEcho("Stopp, sag mir lieber was zu den Tests", "Hallo! Der Agent baut gerade den Login.")).toBe(false);
  expect(isEcho("ja", "")).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("Gespräch: Reinreden in die Begrüßung stoppt die Wiedergabe und hört zu", async () => {
  let proc: any = null, paused = 0;
  const w = await boot(win => {
    // Mikrofon, Audio-Kontext und Lautsprecher als Attrappen
    win.AudioContext = class { sampleRate = 48000; state = "running"; destination = {}; resume() { return Promise.resolve(); } close() { return Promise.resolve(); }
      createMediaStreamSource() { return { connect() {} }; }
      createScriptProcessor() { proc = { connect() {}, onaudioprocess: null }; return proc; }
      createGain() { return { gain: { value: 1 }, connect() {} }; } };
    Object.defineProperty(win.navigator, "mediaDevices", { value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) }, configurable: true });
    win.Audio = class { src = ""; onplaying: any; onended: any; onerror: any; setAttribute() {} play() { setTimeout(() => this.onplaying && this.onplaying(), 1); return Promise.resolve(); } pause() { paused++; } };
    win.URL.createObjectURL = () => "blob:x"; win.URL.revokeObjectURL = () => {};
  });
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  (d.querySelector("[data-talk]") as any).click();
  // Begrüßung kommt an und wird vorgelesen
  for (let i = 0; i < 40 && d.querySelector(".talk")!.getAttribute("data-state") !== "speaking"; i++) await new Promise(r => setTimeout(r, 20));
  expect(d.querySelector(".talk")!.getAttribute("data-state")).toBe("speaking");
  expect(proc && proc.onaudioprocess).toBeTruthy();
  await new Promise(r => setTimeout(r, 20));
  const frame = (lvl: number) => ({ inputBuffer: { getChannelData: () => new (w as any).Float32Array(2048).fill(lvl) } });
  // Rest-Echo der Begrüßung, dann redet der Nutzer rein (mit Silbenpausen)
  for (let i = 0; i < 25; i++) proc.onaudioprocess(frame(0.015 + (i % 3) * 0.005));
  expect(d.querySelector(".talk")!.getAttribute("data-state")).toBe("speaking");
  for (let i = 0; i < 12; i++) proc.onaudioprocess(frame(i % 4 === 3 ? 0.02 : 0.09));
  expect(d.querySelector(".talk")!.getAttribute("data-state")).toBe("hearing");
  expect(paused).toBeGreaterThan(0);
  expect(d.querySelector(".tline.ai.cut")).not.toBeNull();
  (d.querySelector(".talk [data-talk-close]") as any).click();
  await w.happyDOM.abort(); w.close();
});

test("!-Befehle stehen im Chat an ihrer Stelle: rechts, mit Uhrzeit, Ausgabe aufklappbar, laufende ohne Ausgabe", async () => {
  withBash = true;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const order = [...d.querySelectorAll(".feed .msg-text, .feed .msg-bash")].map(e => e.className.split(" ")[0]);
    expect(order).toEqual(["msg-text", "msg-bash", "msg-bash", "msg-text"]);
    const [b1, b2] = [...d.querySelectorAll(".feed .msg-bash")];
    expect(b1.querySelector(".bash-cmd code")!.textContent).toBe("! ping -c 1 gw");
    expect(b1.querySelector(".bash-cmd small")!.textContent).toMatch(/^\d\d:\d\d$/);
    expect(b1.querySelector("details.bash-out")!.hasAttribute("open")).toBe(true);
    expect(b1.querySelector("pre")!.textContent).toBe("PING gw\n1 received");
    expect(b1.querySelector("pre.err")!.innerHTML).toBe("warn &lt;x&gt;");
    expect(b1.querySelector("summary")!.textContent).toBe("Ausgabe, 3 Zeilen");
    expect(b2.querySelector(".bash-run")!.textContent).toBe("läuft …");
    await w.happyDOM.abort(); w.close();
  } finally { withBash = false; }
});

test("Ja/Nein-Frage am Ende der Antwort bekommt Knöpfe, die als Nachricht senden", async () => {
  const ag = STATE.agents[1] as any, was = ag.status;
  ag.status = "idle";
  try {
    const open = async (feed: any[]) => {
      quickFeed = feed;
      const w = await boot();
      (w.document.querySelector('[data-agent="w1:p2"]') as any).click();
      await new Promise(r => setTimeout(r, 100));
      return w;
    };
    let w = await open([{ t: "user", v: "mach" }, { t: "text", v: "Fertig, Tests grün.\n\nNoch nicht committet. **Soll ich committen und pushen?**" }]);
    const btns = [...w.document.querySelectorAll(".feed .quick button")] as any[];
    expect(btns.map(b => b.textContent)).toEqual(["Ja", "Nein"]);
    calls.length = 0;
    btns[0].click();
    await new Promise(r => setTimeout(r, 50));
    expect(calls.find(c => c.p.endsWith("/prompt"))!.body).toEqual({ text: "Ja (zu: „Soll ich committen und pushen?“)" });
    expect(btns[1].disabled).toBe(true);
    await w.happyDOM.abort(); w.close();
    // antworten-Block aus der Antwort: eigene Knöpfe mit eigenem Text, auch ohne Fragezeichen
    w = await open([{ t: "text", v: "Wenn du willst, räume ich auf:\n1. A\n2. B", opts: [{ label: "Beides", text: "Ja, räum A und B auf." }, { label: "Nur 1", text: "Nur A." }, { label: "Nein", text: "Nein, lass es." }] }]);
    const ob = [...w.document.querySelectorAll(".feed .quick button")] as any[];
    expect(ob.map(b => b.textContent)).toEqual(["Beides", "Nur 1", "Nein"]);
    calls.length = 0;
    ob[1].click();
    await new Promise(r => setTimeout(r, 50));
    expect(calls.find(c => c.p.endsWith("/prompt"))!.body).toEqual({ text: "Nur A." });
    await w.happyDOM.abort(); w.close();
    // keine Ja/Nein-Frage, Frage mitten im Text, oder schon beantwortet: keine Knöpfe
    for (const f of [
      [{ t: "text", v: "Welche Farbe hättest du gern?" }],
      [{ t: "text", v: "Soll ich das machen?\n\nIch mache es einfach." }],
      [{ t: "text", v: "Soll ich?" }, { t: "user", v: "Ja" }],
    ]) {
      w = await open(f);
      expect(w.document.querySelector(".feed .quick")).toBeNull();
      await w.happyDOM.abort(); w.close();
    }
  } finally { ag.status = was; quickFeed = null; }
});

test("Nicht eingerichtete Bausteine sind ausgeblendet: Agents, Telegram, Browser, Suche, Mail", async () => {
  const st = STATE as any, was = st.features, wb = st.browser;
  st.features = { kinds: ["claude", "opencode"], localModel: "Qwen 3.5 9B", telegram: false, mail: false, search: false, gh: false };
  st.browser = false;
  try {
    let w = await boot();
    let d = w.document;
    (d.querySelector("[data-new]") as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect([...d.querySelectorAll("#kindChips [data-kind]")].map((b: any) => b.dataset.kind)).toEqual(["claude", "opencode", "shell"]);
    (d.querySelector('#kindChips [data-kind="opencode"]') as any).click();
    expect(d.getElementById("kindHint")!.textContent).toContain("Qwen 3.5 9B");
    await w.happyDOM.abort(); w.close();
    w = await boot(); d = w.document;
    (d.querySelector('.tabbar [data-tab="settings"]') as any).click();
    await new Promise(r => setTimeout(r, 80));
    expect(d.getElementById("tgGroup")).toBeNull();
    expect(d.getElementById("browserSetGroup")).toBeNull();
    expect(d.getElementById("voiceGroup")).not.toBeNull();
    await w.happyDOM.abort(); w.close();
    w = await boot(); d = w.document;
    const q = d.getElementById("q") as any;
    q.value = "login"; q.dispatchEvent(new w.Event("input", { bubbles: true }));
    await new Promise(r => setTimeout(r, 50));
    expect(d.querySelector("[data-tsearch]")).toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { st.features = was; st.browser = wb; }
});

test("Neuer Agent mit Codex: Modell und Effort aus der Liste von Codex, beim Start als model/effort", async () => {
  const st = STATE as any, was = st.features;
  st.features = { kinds: ["codex", "claude"], localModel: "", telegram: false, mail: false, search: false, gh: false };
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector("[data-new]") as any).click();
    await new Promise(r => setTimeout(r, 150));
    // Codex ist die erste Art: Claude-Felder aus, Felder der Engine an, Vorgabe aus config.toml vorgewählt, als Liste wie bei Claude
    const P = '#engCfg [data-pick="new"][data-eng="codex"]';
    expect((d.getElementById("draftCfg") as any).hidden).toBe(true);
    expect((d.getElementById("engCfg") as any).hidden).toBe(false);
    expect([...d.querySelectorAll(P + '[data-k="model"]')].map((b: any) => b.dataset.val)).toEqual(["", "gpt-6.2-sol", "gpt-6-luna"]);
    expect(d.querySelector(P + '[data-k="model"][aria-pressed="true"]')!.getAttribute("data-val")).toBe("");
    expect(d.getElementById("engCfg")!.textContent).toContain("Schnell und günstig");
    expect(d.querySelector(P + '[data-k="effort"][aria-pressed="true"]')!.getAttribute("data-val")).toBe("medium");
    // Anderes Modell: Effort-Stufen wechseln mit, "ultra" gibt es nur dort; bisheriger Effort bleibt, wenn es ihn gibt
    (d.querySelector(P + '[data-k="model"][data-val="gpt-6.2-sol"]') as any).click();
    expect([...d.querySelectorAll(P + '[data-k="effort"]')].map((b: any) => b.dataset.val)).toContain("ultra");
    expect(d.querySelector(P + '[data-k="effort"][aria-pressed="true"]')!.getAttribute("data-val")).toBe("medium");
    (d.querySelector(P + '[data-k="effort"][data-val="xhigh"]') as any).click();
    expect(d.querySelector(P + '[data-k="effort"][aria-pressed="true"]')!.getAttribute("data-val")).toBe("xhigh");
    // Wechsel auf Claude zeigt dessen Felder, zurück auf Codex wieder die eigenen samt Wahl
    (d.querySelector('#kindChips [data-kind="claude"]') as any).click();
    expect((d.getElementById("draftCfg") as any).hidden).toBe(false);
    expect((d.getElementById("engCfg") as any).hidden).toBe(true);
    (d.querySelector('#kindChips [data-kind="codex"]') as any).click();
    expect(d.querySelector(P + '[data-k="effort"][aria-pressed="true"]')!.getAttribute("data-val")).toBe("xhigh");
    calls.length = 0;
    (d.querySelector("[data-start]") as any).click();
    await new Promise(r => setTimeout(r, 100));
    const post = calls.find(c => c.m === "POST" && c.p === "/api/agents")!;
    expect(post.body).toMatchObject({ agent: "codex", model: "gpt-6.2-sol", effort: "xhigh" });
    expect(post.body.mode).toBeUndefined();
    await w.happyDOM.abort(); w.close();
  } finally { st.features = was; }
});

test("Laufender Codex-Agent: Modell und Effort im Kopf, Wechsel schickt beides zusammen", async () => {
  const st = STATE as any, ag = st.agents[1], was = { ...ag };
  Object.assign(ag, { kind: "codex", model: "gpt-6-luna", effort: "medium", status: "idle", mode: null });
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 150));
    // Anzeigename aus der Liste von Codex statt des Kürzels
    const head = [...d.querySelectorAll(".cfgrow .cfg")].map((b: any) => b.textContent).join("|");
    expect(head).toContain("GPT-6-Luna");
    expect(head).toContain("Effortmittel");
    (d.querySelector(".cfgrow [data-cfg]") as any).click();
    await new Promise(r => setTimeout(r, 100));
    const models = [...d.querySelectorAll('#sheetHost [data-pick="cfg"][data-k="model"]')].map((b: any) => b.dataset.val);
    expect(models).toEqual(["gpt-6.2-sol", "gpt-6-luna"]);
    expect(d.querySelector('#sheetHost [data-pick="cfg"][data-k="model"][aria-pressed="true"]')!.getAttribute("data-val")).toBe("gpt-6-luna");
    // Effort-Stufen des aktuellen Modells, "ultra" gibt es bei Luna nicht
    expect([...d.querySelectorAll('#sheetHost [data-pick="cfg"][data-k="effort"]')].map((b: any) => b.dataset.val)).toEqual(["low", "medium", "high"]);
    calls.length = 0;
    (d.querySelector('#sheetHost [data-pick="cfg"][data-k="model"][data-val="gpt-6.2-sol"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const post = calls.find(c => c.m === "POST" && c.p === "/api/agents/w1:p2/config")!;
    expect(post.body).toEqual({ model: "gpt-6.2-sol", effort: "medium" });
    // Effort allein: Modell geht mit, sonst nähme "codex resume" die Vorgabe
    (d.querySelector(".cfgrow [data-cfg]") as any).click();
    await new Promise(r => setTimeout(r, 100));
    calls.length = 0;
    (d.querySelector('#sheetHost [data-pick="cfg"][data-k="effort"][data-val="high"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect(calls.find(c => c.m === "POST" && c.p === "/api/agents/w1:p2/config")!.body).toEqual({ model: "gpt-6-luna", effort: "high" });
    await w.happyDOM.abort(); w.close();
  } finally { for (const k of Object.keys(ag)) delete ag[k]; Object.assign(ag, was); }
});

test("Ohne Claude: Aufträge-Tab und Optimieren ausgeblendet", async () => {
  const st = STATE as any, was = st.features;
  st.features = { kinds: ["codex", "opencode"], localModel: "", telegram: true, mail: false, search: true, gh: true };
  try {
    const w = await boot();
    const d = w.document;
    await new Promise(r => setTimeout(r, 50));
    expect([...d.querySelectorAll('[data-tab="jobs"]')].every((b: any) => b.hidden)).toBe(true);
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect(d.querySelector("[data-optimize]")).toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { st.features = was; }
});

test("Abo-Zeilen: Claude und ChatGPT untereinander, ChatGPT allein auch", async () => {
  const st = STATE as any, wu = st.usage;
  const later = Date.now() + 3 * 3600_000;
  st.usage = { at: 0, five: { pct: 40, resetsAt: later }, week: { pct: 20, resetsAt: later } };
  st.usageCodex = { at: 0, five: { pct: 7, resetsAt: later }, week: { pct: 85, resetsAt: later } };
  try {
    let w = await boot(); let d = w.document;
    await new Promise(r => setTimeout(r, 50));
    const lines = [...d.querySelectorAll("#quota .qline")].map((x: any) => x.textContent);
    expect(lines.length).toBe(2);
    expect(lines[0]).toContain("Claude"); expect(lines[1]).toContain("ChatGPT"); expect(lines[1]).toContain("85 %");
    expect(d.querySelectorAll("#quota .qline")[1].querySelector(".mini.hot")).not.toBeNull();
    await w.happyDOM.abort(); w.close();
    st.usage = null;
    w = await boot(); d = w.document;
    await new Promise(r => setTimeout(r, 50));
    expect((d.getElementById("quota") as any).hidden).toBe(false);
    expect([...d.querySelectorAll("#quota .qline")].map((x: any) => x.textContent.slice(0, 7))).toEqual(["ChatGPT"]);
    await w.happyDOM.abort(); w.close();
  } finally { st.usage = wu; delete st.usageCodex; }
});

test("Ohne Claude, aber mit Codex als Hintergrund-KI: Aufträge und Optimieren wieder da", async () => {
  const st = STATE as any, was = st.features;
  st.features = { kinds: ["codex", "opencode"], localModel: "", telegram: true, mail: false, search: true, gh: true };
  st.ai = { provider: "codex", jobs: true };
  try {
    const w = await boot();
    const d = w.document;
    await new Promise(r => setTimeout(r, 50));
    expect([...d.querySelectorAll('[data-tab="jobs"]')].some((b: any) => !b.hidden)).toBe(true);
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect(d.querySelector("[data-optimize]")).not.toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { st.features = was; delete st.ai; }
});

test("Einstellungen Funktionen: an- und abschalten, nicht Installiertes grau", async () => {
  const w = await openSettings();
  const d = w.document;
  const g = d.getElementById("featGroup")!;
  const sw = (k: string) => g.querySelector('[data-feat="' + k + '"]') as any;
  expect(sw("kind:codex").disabled).toBe(true);
  expect(g.textContent).toContain("nicht installiert, einrichten mit install.sh");
  expect(sw("browser").disabled).toBe(true);
  expect(sw("usage").disabled).toBe(true);
  expect(sw("telegram").getAttribute("aria-checked")).toBe("true");
  calls.length = 0;
  sw("kind:opencode").click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/settings/features" && c.m === "PUT")!.body).toEqual({ kinds: ["claude", "opencode"] });
  expect(d.getElementById("fModel")).not.toBeNull();
  calls.length = 0;
  sw("answers").click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/settings/features" && c.m === "PUT")!.body).toEqual({ answers: true });
  expect(sw("answers").getAttribute("aria-checked")).toBe("true");
  calls.length = 0;
  sw("kind:codex").click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.some(c => c.p === "/api/settings/features" && c.m === "PUT")).toBe(false);
  await w.happyDOM.abort(); w.close();
  FEAT.features.kinds = ["claude"]; FEAT.answers = { state: "aus", agents: { claude: "aus", opencode: "aus" } };
});

test("Update: Punkt am Tab, Commits und Knopf, gesperrt mit Grund", async () => {
  let w = await openSettings();
  let d = w.document;
  expect(d.querySelector('.tabbar [data-tab="settings"]')!.classList.contains("upd")).toBe(true);
  const g = d.getElementById("updGroup")!;
  expect(g.textContent).toContain("Neuer Stand verfügbar");
  expect(g.textContent).toContain("Installiert: aaaaaaa");
  expect([...g.querySelectorAll(".updlist li")].map(x => x.textContent)).toEqual(["bbbbbbb Neue Funktion", "ccccccc Fehler behoben"]);
  expect(g.textContent).toContain("Tests auf GitHub bestanden");
  calls.length = 0;
  (g.querySelector("[data-upd-apply]") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.some(c => c.p === "/api/update/apply" && c.m === "POST")).toBe(true);
  await w.happyDOM.abort(); w.close();
  const was = UPD;
  UPD = { ...UPD, ci: "fail", blocker: "Die Tests auf GitHub sind für diesen Stand fehlgeschlagen" };
  try {
    w = await openSettings(); d = w.document;
    expect(d.querySelector('.tabbar [data-tab="settings"]')!.classList.contains("upd")).toBe(false);
    expect((d.querySelector("[data-upd-apply]") as any).disabled).toBe(true);
    expect(d.getElementById("updGroup")!.textContent).toContain("fehlgeschlagen");
    await w.happyDOM.abort(); w.close();
  } finally { UPD = was; }
});

test("Zitieren: ganze Antwort oder markierter Teil landet als Zitat im Eingabefeld", async () => {
  const long = "Erster Absatz.\n" + "x".repeat(700);
  quickFeed = [{ t: "text", v: "Soll ich A oder B machen?\nZweite Zeile." }, { t: "user", v: "weiter" }, { t: "text", v: long }];
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const qb = [...d.querySelectorAll(".feed [data-quote]")] as any[];
    expect(qb.length).toBe(2);
    const ta = d.getElementById("msg") as any;
    ta.value = "";
    qb[0].click();
    expect(ta.value).toBe("> Soll ich A oder B machen?\n> Zweite Zeile.\n\n");
    ta.value += "Nimm B.";
    qb[1].click();
    expect(ta.value.startsWith("> Soll ich A oder B machen?\n> Zweite Zeile.\n\nNimm B.\n\n> Erster Absatz.\n> xxx")).toBe(true);
    expect(ta.value.endsWith(" …\n\n") || ta.value.endsWith("…\n\n")).toBe(true);
    expect(ta.value.length).toBeLessThan(700);
    await w.happyDOM.abort(); w.close();
  } finally { quickFeed = null; }
});

test("Fehler melden: Formular, Vorschau mit dem gesendeten Text, dann melden", async () => {
  const w = await openSettings();
  const d = w.document;
  (d.querySelector("[data-report]") as any).click();
  (d.getElementById("rpTitle") as any).value = "Titel";
  (d.getElementById("rpText") as any).value = "Es geht etwas nicht";
  calls.length = 0;
  (d.querySelector("[data-report-preview]") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/report/preview")!.body).toEqual({ title: "Titel", text: "Es geht etwas nicht", diag: true });
  expect(d.querySelector(".rp-body")!.textContent).toContain("Diagnose");
  expect(d.querySelector("[data-report-send]")!.textContent).toBe("Jetzt melden");
  (d.querySelector("[data-report-send]") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.some(c => c.p === "/api/report" && c.m === "POST")).toBe(true);
  expect(d.querySelector(".report")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Eigene Tipps (Codex, opencode): Karte, Wusste ich schon merkt auf dem Server, Besprechen zitiert", async () => {
  quickFeed = [{ t: "user", v: "Hallo" }, { t: "text", v: "OK" }];
  quickTip = { tag: "opencode-Tipp", line: "`/undo` nimmt zurück.", explanation: "Mehr dazu.", id: "oc-undo", own: true, options: [{ key: "known", label: "Knew this already" }, { key: "later", label: "Dismiss" }] };
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect(d.querySelector(".tipcard .tiph")!.textContent).toContain("opencode-Tipp");
    calls.length = 0;
    (d.querySelector('.tipcard [data-tipkey="known"]') as any).click();
    await new Promise(r => setTimeout(r, 50));
    expect(calls.find(c => c.p.endsWith("/tip"))!.body).toEqual({ key: "known", own: true, id: "oc-undo" });
    await new Promise(r => setTimeout(r, 800));
    calls.length = 0;
    (d.querySelector(".tipcard [data-tipchat]") as any).click();
    await new Promise(r => setTimeout(r, 50));
    expect((d.getElementById("msg") as any).value).toContain("> opencode-Tipp · `/undo` nimmt zurück.");
    expect(calls.find(c => c.p.endsWith("/tip"))!.body).toEqual({ key: "known", own: true, id: "oc-undo" });
    await w.happyDOM.abort(); w.close();
  } finally { quickFeed = null; quickTip = null; }
});

test("Anmeldung: ohne eigene Anmeldung kein Abschnitt; mit ihr Warnung, QR-Code und Bestätigung", async () => {
  SEC.local = false;
  let w = await openSettings();
  await new Promise(r => setTimeout(r, 150));
  expect((w.document.getElementById("secWrap") as any).hidden).toBe(true);
  SEC.local = true; SEC.state = { configured: true, totp: false, passkeys: [] };
  w = await openSettings();
  await new Promise(r => setTimeout(r, 150));
  const d = w.document;
  expect((d.getElementById("secWrap") as any).hidden).toBe(false);
  expect(d.getElementById("secGroup")!.textContent).toContain("Nur mit dem Passwort geschützt");
  (d.querySelector("[data-sec-totp]") as any).click();
  await new Promise(r => setTimeout(r, 100));
  expect(d.getElementById("qr")).toBeTruthy();
  expect(d.querySelector(".secret")!.textContent).toBe("JBSW Y3DP EHPK 3PXP");
  (d.getElementById("sCode") as any).value = "123456";
  calls.length = 0;
  (d.querySelector("[data-sec-totp-ok]") as any).click();
  await new Promise(r => setTimeout(r, 100));
  expect(calls.find(c => c.p === "/api/auth/totp/confirm")!.body).toEqual({ code: "123456" });
  expect(d.getElementById("secGroup")!.textContent).toContain("Eingerichtet");
  expect(d.getElementById("secGroup")!.textContent).not.toContain("Nur mit dem Passwort");
  SEC.local = false;
});

test("Sichern: Import prüft erst und fragt nach dem Passwort für Geheimnisse, Export mit Passwort", async () => {
  const w = await openSettings();
  const d = w.document;
  calls.length = 0;
  // Datei wählen: verschlüsselte Geheimnisse, also zuerst ohne Passwort geprüft
  (d.querySelector("[data-bk-pick]") as any).click();
  const inp = d.getElementById("bkFile") as any;
  Object.defineProperty(inp, "files", { value: [new w.File([JSON.stringify({ format: "herdr-export", version: 1, files: {}, secrets: { data: "x" } })], "herdr-export.json")] });
  inp.onchange();
  await new Promise(r => setTimeout(r, 150));
  expect(d.getElementById("bkGroup")!.textContent).toContain("Geheimnisse werden übersprungen");
  expect(d.getElementById("bkInPw")).toBeTruthy();
  (d.getElementById("bkInPw") as any).value = "dateipasswort1";
  (d.querySelector("[data-bk-check]") as any).click();
  await new Promise(r => setTimeout(r, 150));
  expect(d.getElementById("bkGroup")!.textContent).toContain("2 Aufträge, mit Geheimnissen");
  (d.querySelector("[data-bk-import]") as any).click();
  await new Promise(r => setTimeout(r, 100));
  expect(calls.find(c => c.p === "/api/backup/import")!.body.password).toBe("dateipasswort1");
  // Export zuletzt: der Download-Link würde die Testseite verlassen
  (d.querySelector("[data-bk-sec]") as any).click();
  (d.getElementById("bkPw") as any).value = "dateipasswort1";
  (d.querySelector("[data-bk-export]") as any).click();
  await new Promise(r => setTimeout(r, 100));
  expect(calls.find(c => c.p === "/api/backup/export")!.body).toEqual({ secrets: true, password: "dateipasswort1" });
});

test("Englisch ist Standard: Oberfläche übersetzt, Chat-Inhalte bleiben, Umschalter auf Deutsch", async () => {
  LANG = "en";
  try {
    const w = await boot();
    const d = w.document;
    await new Promise(r => setTimeout(r, 150));
    // happy-dom meldet DOM-Änderungen nicht immer an den MutationObserver; im Browser geprüft. Darum einmal selbst anstoßen.
    (w as any).I18N.apply();
    expect(d.documentElement.lang).toBe("en");
    expect(d.body.textContent).toContain("waiting");
    expect((w as any).I18N.tr("vor 10 Min")).toBe("10 min ago");
    expect((w as any).I18N.tr("Wartet auf dich")).toBe("Waiting for you");
    expect((w as any).I18N.tr("Ergebnisse aus raus")).not.toContain("off");
    (d.querySelector('[data-agent="w1:p1"]') as any).click();
    await new Promise(r => setTimeout(r, 150));
    // Eigene Nachricht "Hallo" bleibt deutsch, auch wenn sie ein bekanntes Wort wäre
    expect([...d.querySelectorAll(".msg-user")].some((e: any) => e.textContent.includes("Hallo"))).toBe(true);
    (d.querySelector('[data-tab="settings"]') as any).click();
    await new Promise(r => setTimeout(r, 200));
    (w as any).I18N.apply();
    const set = d.getElementById("p-main")!.textContent!;
    expect(set).toContain("Language");
    expect(set).toContain("App language");
    expect(set).not.toContain("Einstellungen");
    expect(d.querySelector('[data-lang="en"]')!.getAttribute("aria-pressed")).toBe("true");
    let reloaded = false;
    (w as any).location.reload = () => { reloaded = true; };
    calls.length = 0;
    (d.querySelector('[data-lang="de"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect(w.localStorage.getItem("herdr-lang")).toBe("de");
    expect(reloaded).toBe(true);
  } finally { LANG = "de"; }
});

test.skipIf(!process.env.I18N_SCAN)("Sammeln: deutsche Reste in der englischen Oberfläche", async () => {
  LANG = "en";
  const found = new Set<string>();
  const SKIP = ".msg-text,.msg-user,.term,.screenfeed,.codeblock,.dwrap,.tablewrap,.prt,.rp-body,.secret,.title,.space-h,.nm,pre,code,textarea,input,script,style,[data-noi18n]";
  const scan = (d: any) => {
    const rec = (n: any) => { if (n.nodeType === 3) { const t = n.data.trim(); if (t && !(n.parentElement && n.parentElement.closest(SKIP))) found.add(t); } for (let c = n.firstChild; c; c = c.nextSibling) rec(c); };
    rec(d.body);
    d.querySelectorAll("[title],[placeholder],[aria-label]").forEach((e: any) => { for (const a of ["title", "placeholder", "aria-label"]) { const v = e.getAttribute(a); if (v && !e.closest(".msg-text,.msg-user")) found.add(v); } });
  };
  const wait = (ms = 200) => new Promise(r => setTimeout(r, ms));
  try {
    for (const view of ["agent", "settings", "jobs", "activity", "projects"]) {
      SEC.local = true;
      const w = await boot(); const d = w.document; await wait();
      if (view === "agent") (d.querySelector('[data-agent="w1:p1"]') as any).click();
      else (d.querySelector('[data-tab="' + view + '"]') as any)?.click();
      await wait(400); scan(d);
      if (view === "agent") { (d.querySelector('[data-view="changes"]') as any)?.click(); await wait(); scan(d); }
      if (view === "jobs") { (d.querySelector("[data-job-new]") as any)?.click(); await wait(); scan(d); }
    }
  } finally { LANG = "de"; SEC.local = false; }
  await Bun.write(process.env.I18N_SCAN!, JSON.stringify([...found], null, 0));
});



test("Name der App: vom Server oben links und im Titel, in den Einstellungen änderbar", async () => {
  const w = await boot(); const d = w.document;
  await new Promise(r => setTimeout(r, 100));
  expect(d.getElementById("appName")!.textContent).toBe("Werkbank");
  expect(d.title).toBe("Werkbank");
  (d.querySelector('[data-tab="settings"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  const inp = d.getElementById("sName") as any;
  expect(inp.value).toBe("Werkbank");
  inp.value = "  Meine Agents ";
  calls.length = 0;
  (d.querySelector("[data-name-save]") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/settings" && c.m === "PUT")?.body.name).toBe("  Meine Agents ");
  expect(d.getElementById("appName")!.textContent).toBe("Meine Agents");
  expect(w.localStorage.getItem("herdr-name")).toBe("Meine Agents");
  await w.happyDOM.abort(); w.close();
});

test("Idee vorschlagen: eigener Dialog, ohne Diagnose vorausgewählt, schickt kind idea", async () => {
  const w = await openSettings();
  const d = w.document;
  const b = d.querySelector('[data-report="idea"]') as any;
  expect(b).not.toBeNull();
  b.click();
  expect(d.querySelector(".report h2")!.textContent).toBe("Idee vorschlagen");
  expect((d.querySelector("#rpDiag") as any).checked).toBe(false);
  (d.querySelector("#rpTitle") as any).value = "Dunkles Design";
  (d.querySelector("#rpText") as any).value = "Bitte ein dunkles Design";
  calls.length = 0;
  (d.querySelector("[data-report-preview]") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/report/preview")!.body).toEqual({ title: "Dunkles Design", text: "Bitte ein dunkles Design", diag: false, kind: "idea" });
  expect(d.querySelector("[data-report-send]")!.textContent).toBe("Jetzt vorschlagen");
  await w.happyDOM.abort(); w.close();
});

test("Neuer Agent ohne Projekte: Namensfeld für das neue Projekt ist sofort sichtbar", async () => {
  noProjects = true;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector("[data-new]") as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect((d.querySelector("#np") as any).value).toBe("__new__");
    expect(d.querySelector("#newProjectBox")!.classList.contains("on")).toBe(true);
    await w.happyDOM.abort(); w.close();
  } finally { noProjects = false; }
  const w2 = await boot();
  (w2.document.querySelector("[data-new]") as any).click();
  await new Promise(r => setTimeout(r, 100));
  expect(w2.document.querySelector("#newProjectBox")!.classList.contains("on")).toBe(false);
  await w2.happyDOM.abort(); w2.close();
});

test("Shell: Agent hier starten fragt nach der Art, Codex geht an /agent; nur ein Agent eingerichtet: direkt mit Namen", async () => {
  const w = await boot();
  const d = w.document;
  // Shells stehen in der Ansicht Projekte, im Projekt selbst
  (d.querySelector('#listSeg [data-tab="projects"]') as any).click();
  (d.querySelector('[data-project="/home/alex/src/ideen"]') as any).click();
  const b = d.querySelector('[data-agent-here="w1:p5"]') as any;
  expect(b.textContent).toBe("Agent hier starten");
  b.click();
  const opts = [...d.querySelectorAll("#sheetHost [data-act]")].map(x => x.textContent);
  expect(opts).toEqual(["Claude Code", "Codex", "Lokale KI", "Abbrechen"]);
  calls.length = 0;
  ([...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Codex") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/shells/w1:p5/agent")!.body.agent).toBe("codex");
  FakeWS.last!.push({ type: "state", data: { ...STATE, features: { kinds: ["codex"], localModel: "", telegram: true, mail: true, search: true, gh: true } } });
  await new Promise(r => setTimeout(r, 50));
  const b2 = d.querySelector('[data-agent-here="w1:p5"]') as any;
  expect(b2.textContent).toBe("Codex hier starten");
  calls.length = 0;
  b2.click();
  await new Promise(r => setTimeout(r, 50));
  // Modell und Effort aus dem Katalog (Vorgabe von Codex), nie Claudes Modell
  expect(calls.find(c => c.p === "/api/shells/w1:p5/agent")!.body).toEqual({ agent: "codex" });
  await w.happyDOM.abort(); w.close();
});

test("Auftrag mit Codex oder opencode: Agent wählbar, Modelle und Effort aus deren Katalog, Speichern schickt engine", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('.tabbar [data-tab="jobs"]') as any).click();
  await new Promise(r => setTimeout(r, 80));
  (d.querySelector("[data-job-new]") as any).click();
  await new Promise(r => setTimeout(r, 80));
  (d.getElementById("jName") as any).value = "Codex-Lauf";
  (d.getElementById("jPrompt") as any).value = "Prüf was";
  (d.querySelector('[data-jengine="codex"]') as any).click();
  const P = '[data-pick="job"][data-eng="codex"]';
  expect([...d.querySelectorAll(P + '[data-k="model"]')].map((b: any) => b.dataset.val)).toEqual(["", "gpt-6.2-sol", "gpt-6-luna"]);
  expect(d.querySelector(P + '[data-k="model"][aria-pressed="true"]')!.getAttribute("data-val")).toBe("");
  // Effort bei "Standardmodell": das Modell bleibt offen (Vorgabe beim Lauf), nur der Effort wird festgelegt
  (d.querySelector(P + '[data-k="effort"][data-val="high"]') as any).click();
  expect(d.querySelector(P + '[data-k="model"][aria-pressed="true"]')!.getAttribute("data-val")).toBe("");
  expect((d.getElementById("jName") as any).value).toBe("Codex-Lauf");
  calls.length = 0;
  (d.querySelector("[data-jsave]") as any).click();
  await new Promise(r => setTimeout(r, 40));
  expect(calls.find(c => c.m === "POST" && c.p === "/api/jobs")!.body).toMatchObject({ name: "Codex-Lauf", engine: "codex", model: "", effort: "high" });
  // opencode: Modelle des Anbieters, kein Effort
  (d.querySelector("[data-job-new]") as any).click();
  await new Promise(r => setTimeout(r, 80));
  (d.getElementById("jName") as any).value = "Lokal";
  (d.getElementById("jPrompt") as any).value = "x";
  (d.querySelector('[data-jengine="opencode"]') as any).click();
  expect(d.querySelector('[data-pick="job"][data-k="effort"]')).toBeNull();
  (d.querySelector('[data-pick="job"][data-eng="opencode"][data-val="ollama/llama"]') as any).click();
  calls.length = 0;
  (d.querySelector("[data-jsave]") as any).click();
  await new Promise(r => setTimeout(r, 40));
  expect(calls.find(c => c.m === "POST" && c.p === "/api/jobs")!.body).toMatchObject({ engine: "opencode", model: "ollama/llama", effort: "" });
  await w.happyDOM.abort(); w.close();
});

test("Laufender opencode-Agent: Modell im Kopf mit Namen aus dem Katalog, Wechsel schickt das Modell", async () => {
  const st = STATE as any, ag = st.agents[1], was = { ...ag };
  Object.assign(ag, { kind: "opencode", model: "litellm/qwen", effort: null, status: "idle", mode: null, sessionId: ag.sessionId || "ses_1" });
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 150));
    const head = [...d.querySelectorAll(".cfgrow .cfg")].map((b: any) => b.textContent).join("|");
    expect(head).toContain("Qwen lokal");
    expect(head).not.toContain("Effort");
    (d.querySelector(".cfgrow [data-cfg]") as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect([...d.querySelectorAll('#sheetHost [data-pick="cfg"][data-k="model"]')].map((b: any) => b.dataset.val)).toEqual(["litellm/qwen", "ollama/llama"]);
    calls.length = 0;
    (d.querySelector('#sheetHost [data-pick="cfg"][data-val="ollama/llama"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect(calls.find(c => c.m === "POST" && c.p === "/api/agents/w1:p2/config")!.body).toEqual({ model: "ollama/llama" });
    await w.happyDOM.abort(); w.close();
  } finally { for (const k of Object.keys(ag)) delete ag[k]; Object.assign(ag, was); }
});

test("Hintergrund-KI Codex: Verbessern startet mit Codex, jede andere KI wählbar; Gespräch ebenso", async () => {
  const st = STATE as any, was = st.ai;
  st.ai = { provider: "codex", jobs: true };
  try {
    // ohne gemerkte Wahl aus anderen Tests
    const w = await boot(x => x.localStorage.removeItem("herdr:opt")); const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 150));
    const sel = d.querySelector("[data-optmodel]") as any;
    // happy-dom liest select.value bei optgroup falsch, daher die markierte Option
    expect(sel.querySelector("option[selected]").value).toBe("");
    expect([...sel.options].map((o: any) => o.value)).toContain("opencode|ollama/llama");
    sel.value = "opencode|ollama/llama"; sel.dispatchEvent(new w.Event("change", { bubbles: true }));
    const ta = d.getElementById("msg") as any;
    ta.value = "mach was"; ta.dispatchEvent(new w.Event("input", { bubbles: true }));
    calls.length = 0;
    (d.querySelector("[data-optimize]") as any).click();
    await new Promise(r => setTimeout(r, 60));
    expect(calls.find(c => c.p === "/api/optimize")!.body).toMatchObject({ engine: "opencode", model: "ollama/llama" });
    (d.querySelector('.tabbar [data-tab="settings"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect(d.getElementById("ttsGroup")!.textContent).toContain("KI und Modell im Gespräch");
    expect((d.getElementById("tPick") as any).querySelector("option[selected]").value.startsWith("codex|")).toBe(true);
    await w.happyDOM.abort(); w.close();
  } finally { st.ai = was; }
});

test("Docker: Update zeigt das Image, Agents neu starten mit Bestätigung, Codex mit Container als Sandbox", async () => {
  const was = UPD, wasF = JSON.parse(JSON.stringify(FEAT));
  UPD = { ...UPD, docker: "image", ctl: true };
  FEAT.features.kinds = ["claude", "codex"]; (FEAT.avail as any).codex = true; (FEAT as any).docker = "image";
  try {
    const w = await openSettings(); const d = w.document;
    const g = d.getElementById("updGroup")!;
    expect(g.textContent).toContain("Installiert: aaaaaaa (Image)");
    const b = g.querySelector("[data-agents-restart]") as any;
    expect(b).toBeTruthy();
    calls.length = 0;
    b.click(); await new Promise(r => setTimeout(r, 30));
    expect(calls.some(c => c.p === "/api/agents/restart-all")).toBe(false);
    expect(b.textContent).toContain("Wirklich");
    b.click(); await new Promise(r => setTimeout(r, 60));
    expect(calls.some(c => c.p === "/api/agents/restart-all" && c.m === "POST")).toBe(true);
    const codex = d.querySelector('[data-feat="kind:codex"]')!.closest(".row")!;
    expect(codex.textContent).toContain("Sandbox: Container");
    await w.happyDOM.abort(); w.close();
  } finally { UPD = was; Object.assign(FEAT, wasF); }
});

test("Docker: ohne Steuerdienst kein Neustart der Agents, Entwicklungsmodus ohne Update-Knopf", async () => {
  const was = UPD;
  try {
    UPD = { ...UPD, docker: "image", ctl: false };
    let w = await openSettings(); let g = w.document.getElementById("updGroup")!;
    expect(g.querySelector("[data-agents-restart]")).toBeNull();
    expect(g.textContent).toContain("Steuerdienst läuft nicht");
    await w.happyDOM.abort(); w.close();
    UPD = { ...UPD, docker: "dev", ctl: true, available: false, behind: 0 };
    w = await openSettings(); g = w.document.getElementById("updGroup")!;
    expect(g.querySelector("[data-upd-apply]")).toBeNull();
    expect(g.textContent).toContain("Entwicklungsmodus");
    await w.happyDOM.abort(); w.close();
  } finally { UPD = was; }
});

test("Docker: Browser-Neustart nur mit Steuerdienst", async () => {
  const was = { ...BSTAT };
  (BSTAT as any).canRestart = false;
  (STATE as any).browser = true;
  try {
    const w = await openSettings();
    (STATE as any).browser = false;
    await new Promise(r => setTimeout(r, 100));
    expect(w.document.getElementById("browserSetGroup")!.textContent).toContain("Chrome/158.0.1");
    expect(w.document.querySelector("[data-brestart]")).toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { delete (BSTAT as any).canRestart; Object.assign(BSTAT, was); }
});

test("Einrichtungsassistent beim ersten Besuch: Claude mit Code, Codex mit Einmalcode, GitHub schon angemeldet, fertig", async () => {
  setupReset(true);
  try {
    const w = await boot();
    const d = w.document;
    await tick(100);
    const wiz = () => d.querySelector(".setupwiz") as any;
    expect(wiz()).not.toBeNull();
    expect(wiz().getAttribute("role")).toBe("dialog");
    expect(wiz().textContent).toContain("Willkommen");
    // Schrittleiste: Willkommen, drei Konten, Abschluss; Übersicht nennt den Stand
    expect(wiz().querySelectorAll("[data-step-item]").length).toBe(5);
    expect(wiz().textContent).toContain("alexdev");
    (wiz().querySelector("[data-setup-next]") as any).click();
    await tick();
    expect(wiz().querySelector("h2")!.textContent).toContain("Claude");

    // Claude: Anmeldung starten, Seite öffnen, Code einfügen
    calls.length = 0;
    SETUP.next.claude = { state: "waiting", url: "https://claude.ai/oauth/authorize?x=1" };
    (wiz().querySelector("[data-login-start]") as any).click();
    await tick(120);
    expect(calls.some(c => c.m === "POST" && c.p === "/api/setup/login/claude")).toBe(true);
    const open = wiz().querySelector("a[data-login-open]") as any;
    expect(open.getAttribute("href")).toBe("https://claude.ai/oauth/authorize?x=1");
    expect(open.getAttribute("target")).toBe("_blank");
    expect(open.getAttribute("rel")).toContain("noopener");
    const inp = wiz().querySelector("input[data-login-code]") as any;
    inp.value = "abc#def";
    (wiz().querySelector("[data-login-submit]") as any).click();
    await tick();
    expect(calls.find(c => c.p === "/api/setup/login/claude/code")!.body).toEqual({ code: "abc#def" });
    expect(wiz().textContent).toContain("Code wird geprüft");
    SETUP.next.claude = { state: "done", account: "alex@example.com" };
    SETUP.accounts[0] = { provider: "claude", installed: true, loggedIn: true, account: "alex@example.com" };
    await tick(120);
    expect(wiz().textContent).toContain("Angemeldet als");
    expect(wiz().textContent).toContain("alex@example.com");
    (wiz().querySelector("[data-setup-next]") as any).click();
    await tick();

    // Codex: Einmalcode groß, Seite öffnen; dann überspringen
    expect(wiz().querySelector("h2")!.textContent).toContain("Codex");
    SETUP.next.codex = { state: "waiting", url: "https://auth.openai.com/codex/device", code: "HPIL-UOYJZ" };
    (wiz().querySelector("[data-login-start]") as any).click();
    await tick(120);
    expect(wiz().querySelector("[data-login-codebox]")!.textContent).toContain("HPIL-UOYJZ");
    expect(wiz().querySelector("a[data-login-open]")!.getAttribute("href")).toBe("https://auth.openai.com/codex/device");
    expect(wiz().textContent).toContain("Warte auf deine Bestätigung");
    calls.length = 0;
    (wiz().querySelector("[data-setup-skip]") as any).click();
    await tick();
    // Überspringen bricht die laufende Anmeldung ab
    expect(calls.some(c => c.m === "DELETE" && c.p === "/api/setup/login/codex")).toBe(true);

    // GitHub ist schon angemeldet: kein Start-Knopf, direkt weiter
    expect(wiz().querySelector("h2")!.textContent).toContain("GitHub");
    expect(wiz().querySelector("[data-login-start]")).toBeNull();
    expect(wiz().textContent).toContain("alexdev");
    (wiz().querySelector("[data-setup-next]") as any).click();
    await tick();

    // Abschluss: Übersicht, dann zur App; der Server merkt sich „fertig“
    expect(wiz().textContent).toContain("Einrichtung abgeschlossen");
    expect(wiz().textContent).toContain("Übersprungen");
    calls.length = 0;
    (wiz().querySelector("[data-setup-finish]") as any).click();
    await tick();
    expect(calls.some(c => c.m === "POST" && c.p === "/api/setup/done")).toBe(true);
    expect(wiz()).toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { SETUP = null; }
});

test("Einrichtungsassistent: Fehler mit Meldung und neuem Versuch; Später schließt und merkt sich das", async () => {
  setupReset(true);
  try {
    const w = await boot();
    const d = w.document;
    await tick(100);
    const wiz = () => d.querySelector(".setupwiz") as any;
    (wiz().querySelector("[data-setup-next]") as any).click();
    await tick();
    SETUP.next.claude = { state: "failed", error: "OAuth error: Invalid code" };
    (wiz().querySelector("[data-login-start]") as any).click();
    await tick(120);
    expect(wiz().querySelector("[role=alert]")!.textContent).toContain("OAuth error: Invalid code");
    calls.length = 0;
    (wiz().querySelector("[data-login-start]") as any).click();
    await tick();
    expect(calls.some(c => c.m === "POST" && c.p === "/api/setup/login/claude")).toBe(true);
    calls.length = 0;
    (wiz().querySelector("[data-setup-later]") as any).click();
    await tick();
    expect(calls.some(c => c.p === "/api/setup/done")).toBe(true);
    expect(calls.some(c => c.m === "DELETE" && c.p === "/api/setup/login/claude")).toBe(true);
    expect(wiz()).toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { SETUP = null; }
});

test("Einrichtungsassistent erscheint nicht, wenn alles eingerichtet ist; in den Einstellungen wieder zu öffnen", async () => {
  setupReset(false);
  try {
    const w = await boot();
    const d = w.document;
    await tick(100);
    expect(d.querySelector(".setupwiz")).toBeNull();
    (d.querySelector('[data-tab="settings"]') as any).click();
    await tick(200);
    const btn = d.querySelector("[data-setup-open]") as any;
    expect(btn).not.toBeNull();
    btn.click();
    await tick(100);
    expect(d.querySelector(".setupwiz")).not.toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { SETUP = null; }
});

test("Einrichtungsassistent: Browser für die Agents einrichten, Fortschritt, dann im Browser anmelden", async () => {
  setupReset(true);
  SETUP.browser = { docker: true, available: true, reason: null, on: false, running: false, job: null, ctl: true };
  try {
    const w = await boot();
    const d = w.document;
    await tick(100);
    const wiz = () => d.querySelector(".setupwiz") as any;
    // Willkommen, drei Konten, Browser, Abschluss
    expect(wiz().querySelectorAll("[data-step-item]").length).toBe(6);
    expect(wiz().textContent).toContain("Optional");
    (wiz().querySelector("[data-setup-next]") as any).click(); await tick();
    (wiz().querySelector("[data-setup-skip]") as any).click(); await tick();
    (wiz().querySelector("[data-setup-skip]") as any).click(); await tick();
    (wiz().querySelector("[data-setup-next]") as any).click(); await tick();
    expect(wiz().querySelector("h2")!.textContent).toContain("Browser für die Agents");
    expect(wiz().querySelector("[data-setup-skip]")).not.toBeNull();
    calls.length = 0;
    (wiz().querySelector("[data-browser-on]") as any).click();
    await tick();
    expect(calls.find(c => c.m === "POST" && c.p === "/api/browser/power")!.body).toEqual({ on: true });
    expect(wiz().textContent).toContain("Chrome wird heruntergeladen");
    // Während des Downloads darf man weitergehen
    expect(wiz().querySelector("[data-setup-next]")).not.toBeNull();
    SETUP.next.browser = { job: { on: true, phase: "pull", percent: 42, error: null } };
    await tick(120);
    expect(wiz().querySelector('[role="progressbar"]')!.getAttribute("aria-valuenow")).toBe("42");
    SETUP.next.browser = { on: true, running: true, job: { on: true, phase: "done", percent: null, error: null } };
    await tick(120);
    expect(wiz().textContent).toContain("Der Browser läuft");
    expect(wiz().querySelector("[data-setup-browser]")).not.toBeNull();
    (wiz().querySelector("[data-setup-next]") as any).click(); await tick();
    expect(wiz().textContent).toContain("Eingeschaltet");
    calls.length = 0;
    (wiz().querySelector(".sw-tile[data-setup-browser]") as any).click();
    await tick();
    expect(calls.some(c => c.m === "POST" && c.p === "/api/setup/done")).toBe(true);
    expect(wiz()).toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { SETUP = null; }
});

test("Einrichtungsassistent: Browser-Fehler mit neuem Versuch; ohne x86_64 nur ein Hinweis; ohne Docker kein Schritt", async () => {
  setupReset(true);
  SETUP.browser = { docker: true, available: true, reason: null, on: false, running: false, job: { on: true, phase: "failed", percent: null, error: "Chrome ließ sich nicht herunterladen" }, ctl: true };
  try {
    let w = await boot();
    let d = w.document;
    await tick(100);
    const wiz = () => d.querySelector(".setupwiz") as any;
    for (let i = 0; i < 4; i++) { ((wiz().querySelector("[data-setup-next]") || wiz().querySelector("[data-setup-skip]")) as any).click(); await tick(); }
    expect(wiz().querySelector("[role=alert]")!.textContent).toContain("Chrome ließ sich nicht herunterladen");
    expect(wiz().querySelector("[data-browser-on]")!.textContent).toContain("Erneut versuchen");
    await w.happyDOM.abort(); w.close();

    setupReset(true);
    SETUP.browser = { docker: true, available: false, reason: "Chrome gibt es für Linux nur auf x86_64", on: false, running: false, job: null, ctl: true };
    w = await boot(); d = w.document; await tick(100);
    for (let i = 0; i < 4; i++) { ((wiz().querySelector("[data-setup-next]") || wiz().querySelector("[data-setup-skip]")) as any).click(); await tick(); }
    expect(wiz().textContent).toContain("nur auf x86_64");
    expect(wiz().querySelector("[data-browser-on]")).toBeNull();
    expect(wiz().querySelector("[data-setup-next]")).not.toBeNull();
    await w.happyDOM.abort(); w.close();

    setupReset(true);
    SETUP.browser = { docker: false, available: false, reason: "Nur mit der Docker-Installation", on: false, running: false, job: null, ctl: false };
    w = await boot(); d = w.document; await tick(100);
    expect(wiz().querySelectorAll("[data-step-item]").length).toBe(5);
    await w.happyDOM.abort(); w.close();
  } finally { SETUP = null; }
});

test("Einstellungen im Docker-Betrieb: Schalter Browser lädt und startet Chrome über die App", async () => {
  const keep = JSON.parse(JSON.stringify(FEAT));
  Object.assign(FEAT, { docker: "image", browserX64: true, browserJob: null });
  FEAT.features.browser = false; FEAT.avail.browser = true;
  setupReset(false);
  SETUP.browser = { docker: true, available: true, reason: null, on: false, running: false, job: null, ctl: true };
  try {
    const w = await openSettings();
    const d = w.document;
    const sw = () => d.getElementById("featGroup")!.querySelector('[data-feat="browser"]') as any;
    expect(d.getElementById("featGroup")!.textContent).toContain("rund 4,5 GB");
    expect(sw().disabled).toBe(false);
    calls.length = 0;
    sw().click();
    await tick(100);
    expect(calls.find(c => c.m === "POST" && c.p === "/api/browser/power")!.body).toEqual({ on: true });
    expect(calls.some(c => c.m === "PUT" && c.p === "/api/settings/features")).toBe(false);
    await w.happyDOM.abort(); w.close();
  } finally {
    SETUP = null;
    for (const k of Object.keys(FEAT)) delete (FEAT as any)[k];
    Object.assign(FEAT, keep);
  }
});

// ---------- Härtung: Werte vom Server nie roh ins HTML ----------
test("esc maskiert auch einfache Anführungszeichen", async () => {
  const w = await boot();
  expect((w as any).HerdrUI.esc(`a'b"<c>&`)).toBe("a&#39;b&quot;&lt;c&gt;&amp;");
  await w.happyDOM.abort(); w.close();
});

test("Backup prüfen: Zahlen aus der Datei werden nie als HTML eingesetzt", async () => {
  bkCheckOverride = { files: { length: '<img id="xss1" src=x>' }, secret: false, hasSecrets: false, created: "2026-12-03T10:00:00.000Z", jobs: '<img id="xss2" src=x>' };
  try {
    const w = await openSettings();
    const d = w.document;
    (d.querySelector("[data-bk-pick]") as any).click();
    const inp = d.getElementById("bkFile") as any;
    Object.defineProperty(inp, "files", { value: [new w.File([JSON.stringify({ format: "herdr-export", version: 1, files: {} })], "x.json")] });
    inp.onchange();
    await tick(150);
    expect(d.getElementById("xss1")).toBeNull();
    expect(d.getElementById("xss2")).toBeNull();
    expect(d.getElementById("bkGroup")!.textContent).toContain("0 Dateien");
    await w.happyDOM.abort(); w.close();
  } finally { bkCheckOverride = null; }
});

test("QR-Code der Authenticator-App: SVG mit Skript oder Ereignis-Attribut wird verworfen", async () => {
  SEC.local = true; SEC.state = { configured: true, totp: false, passkeys: [] };
  totpSvg = '<svg id="qr" onload="alert(1)"></svg>';
  try {
    const w = await openSettings();
    await tick(150);
    const d = w.document;
    (d.querySelector("[data-sec-totp]") as any).click();
    await tick(100);
    expect(d.getElementById("qr")).toBeNull();
    expect(d.querySelector(".secret")!.textContent).toBe("JBSW Y3DP EHPK 3PXP");
    await w.happyDOM.abort(); w.close();
  } finally { SEC.local = false; totpSvg = '<svg id="qr"></svg>'; }
});

test("PR-Link nur mit http(s)-Adresse", async () => {
  const keep = GIT.pr.url;
  GIT.pr.url = "javascript:alert(1)";
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(100);
    (d.querySelector('[data-view="changes"]') as any).click();
    await tick(150);
    const row = d.querySelector(".prrow")!;
    expect(row.tagName).toBe("DIV");
    expect(row.getAttribute("href")).toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { GIT.pr.url = keep; }
});

test("WebSocket: Neuversuch und Rückkehr in die App öffnen nur eine Verbindung", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.count = 0;
  FakeWS.last!.close();
  // Rückkehr in die App vor dem geplanten Neuversuch
  d.dispatchEvent(new w.Event("visibilitychange"));
  await tick(30);
  expect(FakeWS.count).toBe(1);
  const cur = FakeWS.last!;
  await tick(1200);
  expect(FakeWS.count).toBe(1);
  expect(FakeWS.last).toBe(cur);
  await w.happyDOM.abort(); w.close();
});

test("Neu verbunden: offener Chat und Zeitleiste werden nachgeladen", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(100);
  calls.length = 0;
  FakeWS.last!.close();
  await tick(1150);
  expect(calls.some(c => c.p === "/api/agents/w1:p2/feed")).toBe(true);
  expect(calls.some(c => c.p === "/api/activity")).toBe(true);
  await w.happyDOM.abort(); w.close();
});

// ---------- Senden ----------
test("Senden: Doppeltipp schickt einmal, Weitergetipptes bleibt, Fehler bringt den Text zurück", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(100);
  const ta = d.getElementById("msg") as any;
  promptDelay = 150;
  try {
    ta.value = "Eins";
    calls.length = 0;
    (d.querySelector("[data-send]") as any).click();
    (d.querySelector("[data-send]") as any).click();
    await tick(20);
    // Feld ist sofort leer, Tippen während der Anfrage
    expect(ta.value).toBe("");
    ta.value = "Zwei";
    await tick(250);
    expect(calls.filter(c => c.p === "/api/agents/w1:p2/prompt").length).toBe(1);
    expect(ta.value).toBe("Zwei");
  } finally { promptDelay = 0; }
  blockSend = true;
  try {
    ta.value = "Drei";
    (d.querySelector("[data-send]") as any).click();
    await tick(150);
    expect(ta.value).toBe("Drei");
  } finally { blockSend = false; }
  await w.happyDOM.abort(); w.close();
});

test("Senden während eines Uploads geht an den Agent, der beim Tippen offen war", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(100);
  const ta = d.getElementById("msg") as any;
  ta.value = "";
  uploadDelay = 200;
  try {
    const inp = d.getElementById("photoInput") as any;
    const file = new (w as any).File([new Uint8Array([1, 2, 3])], "plan.pdf", { type: "application/pdf" });
    Object.defineProperty(inp, "files", { value: [file], configurable: true });
    inp.dispatchEvent(new (w as any).Event("change", { bubbles: true }));
    ta.value += "für B"; ta.dispatchEvent(new w.Event("input", { bubbles: true }));
    calls.length = 0;
    (d.querySelector("[data-send]") as any).click();
    await tick(30);
    // Wechsel zum anderen Agent, dort steht schon ein Entwurf
    (d.querySelector('#listBody [data-agent="w1:p1"]') as any).click();
    await tick(60);
    const ta2 = d.getElementById("msg") as any;
    ta2.value = "Entwurf A"; ta2.dispatchEvent(new w.Event("input", { bubbles: true }));
    await tick(300);
    const sent = calls.filter(c => c.p.endsWith("/prompt"));
    expect(sent.length).toBe(1);
    expect(sent[0].p).toBe("/api/agents/w1:p2/prompt");
    expect(sent[0].body.text).toContain("für B");
    expect(sent[0].body.text).toContain("Rechnung_März.pdf");
    expect((d.getElementById("msg") as any).value).toBe("Entwurf A");
  } finally { uploadDelay = 0; }
  await w.happyDOM.abort(); w.close();
});

test("Kommentieren am Diff hängt an den Entwurf an", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(100);
  const ta = d.getElementById("msg") as any;
  ta.value = "Vorher"; ta.dispatchEvent(new w.Event("input", { bubbles: true }));
  (d.querySelector('[data-view="changes"]') as any).click();
  await tick(150);
  const b = d.querySelector("[data-comment]") as any;
  b.click();
  await tick(30);
  const v = (d.getElementById("msg") as any).value;
  expect(v.startsWith("Vorher\n\nZu ")).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Terminal: mehrfaches Umschalten startet keine weiteren Abfrageschleifen", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(100);
  for (let i = 0; i < 4; i++) { (d.querySelector('[data-view="term"]') as any).click(); await tick(2); }
  calls.length = 0;
  await tick(2100);
  const n = calls.filter(c => c.p === "/api/panes/w1:p2/screen").length;
  expect(n).toBeGreaterThan(0);
  expect(n).toBeLessThanOrEqual(3);
  await w.happyDOM.abort(); w.close();
});

test("Live-Update im Chat: aufgeklappte Schritte bleiben offen, Fokus bleibt auf dem Knopf", async () => {
  quickFeed = [{ t: "user", v: "a" }, { t: "tool", k: "Bash", a: "x", s: "ok" }, { t: "tool", k: "Bash", a: "y", s: "ok" }, { t: "text", v: "Zwischenstand" }, { t: "user", v: "b" }];
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(150);
    const det = d.querySelector("details.work") as any;
    expect(det.open).toBe(false);
    (det.querySelector("summary") as any).click();
    det.open = true;
    const q = d.querySelector("[data-quote]") as any;
    q.focus();
    quickFeed = [...quickFeed, { t: "text", v: "Neu" }];
    FakeWS.last!.push({ type: "feed", pane: "w1:p2" });
    await tick(150);
    expect(d.querySelector(".feed")!.textContent).toContain("Neu");
    expect((d.querySelector("details.work") as any).open).toBe(true);
    expect((d.activeElement as any).dataset.quote).toBe(q.dataset.quote);
    await w.happyDOM.abort(); w.close();
  } finally { quickFeed = null; }
});

test("Einstellungen: Neuzeichnen anderer Gruppen lässt ungespeicherte Eingaben und Fokus stehen", async () => {
  const w = await openSettings();
  const d = w.document;
  await tick(150);
  const k = d.getElementById("tKey") as any;
  k.focus(); k.value = "sk-ungespeichert";
  const m = d.getElementById("vModel") as any;
  m.value = "mein-modell";
  // Speicherdauer ändern zeichnet alle Gruppen neu
  (d.querySelector('[data-store-days="7"]') as any).click();
  await tick(100);
  expect((d.getElementById("tKey") as any).value).toBe("sk-ungespeichert");
  expect((d.getElementById("vModel") as any).value).toBe("mein-modell");
  expect(d.activeElement && (d.activeElement as any).id).toBe("tKey");
  // Speichern der Gruppe zeigt wieder den Stand vom Server
  (d.querySelector("[data-tsave]") as any).click();
  await tick(100);
  expect((d.getElementById("tKey") as any).value).toBe("");
  expect((d.getElementById("vModel") as any).value).toBe("mein-modell");
  await w.happyDOM.abort(); w.close();
});

test("Listenkarten: keine Knöpfe im Knopf, Nadel und Freigabe sind echte Knöpfe, Fokus bleibt beim Neuzeichnen", async () => {
  const w = await boot();
  const d = w.document;
  expect(d.querySelectorAll("#listBody button button, #listBody button [role=button]").length).toBe(0);
  expect(d.querySelector("#listBody [data-pin-agent]")!.tagName).toBe("BUTTON");
  expect(d.querySelector("#listBody [data-approve]")!.tagName).toBe("BUTTON");
  const pin = d.querySelector('#listBody [data-pin-agent="w1:p2"]') as any;
  pin.focus();
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => ({ ...a, lastActive: Date.now() })) } });
  await tick(30);
  expect((d.activeElement as any).getAttribute("data-pin-agent")).toBe("w1:p2");
  expect(d.activeElement).not.toBe(pin);
  await w.happyDOM.abort(); w.close();
});

// ---------- Dialoge ----------
const keyDown = (w: any, el: any, k: string, shift = false) => el.dispatchEvent(new w.KeyboardEvent("keydown", { key: k, shiftKey: shift, bubbles: true, cancelable: true }));
test("Sheets bleiben modal, auch nachdem die Speicherbereinigung lief (Beobachter darf nicht verschwinden)", async () => {
  const w = await boot();
  const d = w.document;
  for (let i = 0; i < 3; i++) { Bun.gc(true); await tick(10); }
  (d.querySelector(".fab") as any).click();
  for (let i = 0; i < 100 && !d.querySelector('#sheetHost [role="dialog"][aria-modal="true"]'); i++) await tick(20);
  expect(d.querySelector('#sheetHost [role="dialog"]')!.getAttribute("aria-modal")).toBe("true");
  expect(d.querySelector(".panes")!.hasAttribute("inert")).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Sheets: Fokus hinein, Hintergrund inert, Escape schließt und gibt den Fokus zurück", async () => {
  const w = await boot();
  const d = w.document;
  const fab = d.querySelector(".fab") as any;
  fab.focus();
  fab.click();
  // Das Sheet lädt vorher /api/projects: unter Last (ganze Suite) bis zu 8 s warten statt fester 80 ms
  for (let i = 0; i < 400 && !(d.querySelector('#sheetHost [role="dialog"]') && d.getElementById("sheetHost")!.contains(d.activeElement)); i++) await tick(20);
  const dlg = d.querySelector('#sheetHost [role="dialog"]') as any;
  // Zur Fehlersuche (wackelt nur auf CI): was steckt im Sheet-Host, wo ist der Fokus
  if (dlg?.getAttribute("aria-modal") !== "true") console.log("SHEET-DIAG", d.getElementById("sheetHost")!.innerHTML.slice(0, 300), "FOCUS", d.activeElement?.outerHTML?.slice(0, 120));
  expect(dlg.getAttribute("aria-modal")).toBe("true");
  expect(d.getElementById("sheetHost")!.contains(d.activeElement)).toBe(true);
  expect(d.querySelector(".panes")!.hasAttribute("inert")).toBe(true);
  expect(d.querySelector(".tabbar")!.hasAttribute("inert")).toBe(true);
  expect(d.getElementById("toast")!.hasAttribute("inert")).toBe(false);
  // Tab aus dem letzten Element springt zum ersten
  const f = [...dlg.querySelectorAll("button:not([disabled]), select, textarea, input")] as any[];
  f[f.length - 1].focus();
  keyDown(w, f[f.length - 1], "Tab");
  expect(dlg.contains(d.activeElement)).toBe(true);
  keyDown(w, d.activeElement, "Escape");
  for (let i = 0; i < 100 && d.getElementById("sheetHost")!.innerHTML !== ""; i++) await tick(20);
  expect(d.getElementById("sheetHost")!.innerHTML).toBe("");
  expect(d.querySelector(".panes")!.hasAttribute("inert")).toBe(false);
  expect(d.activeElement).toBe(fab);
  await w.happyDOM.abort(); w.close();
}, 15_000);

test("Lightbox hat einen echten Schließen-Knopf", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(100);
  (d.querySelector("[data-img]") as any).click();
  const b = d.querySelector(".lightbox button.lbx") as any;
  expect(b).not.toBeNull();
  expect(b.getAttribute("aria-label")).toBe("Schließen");
  b.click();
  await tick(10);
  expect(d.querySelector(".lightbox")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Einrichtungsassistent: App dahinter inert, Escape heißt später, Fokus bleibt bei Abfragen", async () => {
  setupReset(true);
  try {
    const w = await boot();
    const d = w.document;
    await tick(100);
    const wiz = () => d.querySelector(".setupwiz") as any;
    expect(d.querySelector(".panes")!.hasAttribute("inert")).toBe(true);
    // Shift+Tab von der Überschrift bleibt im Assistenten
    keyDown(w, d.activeElement, "Tab", true);
    expect(wiz().contains(d.activeElement)).toBe(true);
    (wiz().querySelector("[data-setup-next]") as any).click();
    await tick();
    (wiz().querySelector("[data-setup-skip]") as any).click();
    await tick();
    SETUP.next.codex = { state: "waiting", url: "https://auth.openai.com/codex/device", code: "HPIL-UOYJZ" };
    (wiz().querySelector("[data-login-start]") as any).click();
    await tick(80);
    const cp = wiz().querySelector("[data-login-copy]") as any;
    cp.focus();
    const live = wiz().querySelector(".sw-stage");
    SETUP.next.codex = { state: "waiting", url: "https://auth.openai.com/codex/device", code: "ABCD-EFGH" };
    await tick(120);
    expect(wiz().querySelector("[data-login-codebox]")!.textContent).toContain("ABCD-EFGH");
    expect((d.activeElement as any).hasAttribute("data-login-copy")).toBe(true);
    expect(wiz().querySelector(".sw-stage")).toBe(live);
    calls.length = 0;
    keyDown(w, d.activeElement, "Escape");
    await tick(30);
    expect(wiz()).toBeNull();
    expect(calls.some(c => c.p === "/api/setup/done")).toBe(true);
    expect(d.querySelector(".panes")!.hasAttribute("inert")).toBe(false);
    await w.happyDOM.abort(); w.close();
  } finally { SETUP = null; }
});

test("Auftrags-Editor: Tippen auf Zeitplan springt nicht nach oben, Speichern nur einmal", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('.tabbar [data-tab="jobs"]') as any).click();
  await tick(100);
  (d.querySelector("[data-job-new]") as any).click();
  await tick(150);
  const sheet = d.querySelector("#sheetHost .sheet.jedit") as any;
  sheet.scrollTop = 200;
  (d.querySelector('[data-jkind="weekly"]') as any).click();
  await tick(20);
  expect(d.querySelector("#sheetHost .sheet.jedit")).toBe(sheet);
  expect(sheet.scrollTop).toBe(200);
  expect(d.querySelector("[data-jday]")).not.toBeNull();
  (d.getElementById("jName") as any).value = "Test";
  (d.getElementById("jPrompt") as any).value = "Tu was";
  calls.length = 0;
  (d.querySelector("[data-jsave]") as any).click();
  (d.querySelector("[data-jsave]") as any).click();
  await tick(100);
  expect(calls.filter(c => c.m === "POST" && c.p === "/api/jobs").length).toBe(1);
  await w.happyDOM.abort(); w.close();
});

test("Englisch: Inhalte bleiben unberührt, App-Texte darin werden übersetzt, Zahlen nach Sprache", async () => {
  LANG = "en";
  try {
    const w = await boot();
    const d = w.document, I = (w as any).I18N;
    const box = d.createElement("div");
    box.innerHTML = '<div class="msg-text">Speichern und Abbrechen</div>' +
      '<div class="codewrap"><pre class="codeblock"><code>Kopieren</code></pre><div class="cbtns" data-i18n><button title="Kopieren">Kopieren</button></div></div>' +
      '<div class="jprompt" data-noi18n>Bitte Speichern drücken</div><div class="hint">Speichern</div>';
    d.body.appendChild(box);
    I.apply(box);
    expect(box.querySelector(".msg-text")!.textContent).toBe("Speichern und Abbrechen");
    expect(box.querySelector("code")!.textContent).toBe("Kopieren");
    expect(box.querySelector(".cbtns button")!.textContent).toBe("Copy");
    expect(box.querySelector(".cbtns button")!.getAttribute("title")).toBe("Copy");
    expect(box.querySelector(".jprompt")!.textContent).toBe("Bitte Speichern drücken");
    expect(box.querySelector(".hint")!.textContent).toBe("Save");
    expect(I.t("Frage {n} von {m}", { n: 2, m: 3 })).toBe("Question 2 of 3");
    expect(I.pl(1, "{n} Datei", "{n} Dateien")).toBe("1 file");
    expect(I.t("{n} Tokens", { n: 12345 })).toBe("12,345 tokens");
    expect((w as any).HerdrUI.usd(1.5)).toBe("$1.50");
    // Keine Schlüssel mehr, die JS-Quelltext sind
    expect(Object.keys((w as any).I18N_EN).filter(k => k.includes("' + ")).length).toBe(0);
    await w.happyDOM.abort(); w.close();
  } finally { LANG = "de"; }
});

test("Deutsch: Zahlen und Kosten mit Komma", async () => {
  const w = await boot();
  const I = (w as any).I18N;
  expect(I.t("{n} Tokens", { n: 12345 })).toBe("12.345 Tokens");
  expect((w as any).HerdrUI.usd(1.5)).toBe("1,50 $");
  expect(I.pl(3, "{n} Datei", "{n} Dateien")).toBe("3 Dateien");
  await w.happyDOM.abort(); w.close();
});

test("Service Worker: ohne Server eine kleine Offline-Seite, API und Vorschau bleiben unberührt", async () => {
  const src = await Bun.file(join(WEB, "sw.js")).text();
  const h: Record<string, any> = {};
  const self: any = { addEventListener: (t: string, f: any) => { h[t] = f; }, navigator: { language: "de-DE" }, skipWaiting() {}, clients: { claim() {} } };
  const fetchFail = () => Promise.reject(new TypeError("offline"));
  new Function("self", "fetch", "Response", "URL", src)(self, fetchFail, Response, URL);
  const run = (url: string, mode = "navigate", method = "GET") => {
    let got: any = null;
    h.fetch({ request: { url, mode, method }, respondWith: (p: any) => { got = p; } });
    return got;
  };
  const r = await run("https://x.test/");
  expect(r.status).toBe(503);
  const html = await r.text();
  expect(html).toContain("Keine Verbindung");
  expect(html).toContain("location.reload()");
  expect(run("https://x.test/api/state")).toBeNull();
  expect(run("https://x.test/preview/3000/")).toBeNull();
  expect(run("https://x.test/app.js", "no-cors")).toBeNull();
  expect(run("https://x.test/", "navigate", "POST")).toBeNull();
});

test("Login: zweimal Enter schickt nur einen Versuch", async () => {
  const w = new Window({ url: "http://127.0.0.1/login", settings: { enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true } as any });
  const html = (await Bun.file(join(WEB, "login.html")).text()).replace(/<script[^>]*><\/script>/g, "").replace(/<link[^>]*>/g, "");
  w.document.write(html);
  w.localStorage.setItem("herdr-lang", "de");
  let n = 0, release: any = null;
  (w as any).fetch = (p: string) => {
    if (p === "/api/auth/login") { n++; return new Promise(r => { release = () => r({ ok: false, status: 401, json: async () => ({ error: "Falsches Passwort" }) }); }); }
    return Promise.resolve({ ok: true, json: async () => ({}) });
  };
  for (const f of ["lang-en.js", "i18n.js", "login.js"]) (w as any).eval(await Bun.file(join(WEB, f)).text());
  const d = w.document;
  (d.getElementById("pw") as any).value = "x";
  const form = d.getElementById("pwForm")!;
  form.dispatchEvent(new w.Event("submit", { cancelable: true }));
  form.dispatchEvent(new w.Event("submit", { cancelable: true }));
  await tick(10);
  expect(n).toBe(1);
  expect((d.querySelector("#pwForm button") as any).disabled).toBe(true);
  release();
  await tick(10);
  expect(d.getElementById("err")!.textContent).toBe("Falsches Passwort");
  expect((d.querySelector("#pwForm button") as any).disabled).toBe(false);
  form.dispatchEvent(new w.Event("submit", { cancelable: true }));
  await tick(10);
  expect(n).toBe(2);
  await w.happyDOM.abort(); w.close();
});

test("Schriften liegen bei der App: jede Datei aus app.css existiert, keine Anfrage an Google", async () => {
  const css = await Bun.file(join(WEB, "app.css")).text();
  const urls = [...css.matchAll(/url\("(\/fonts\/[^"]+)"\)/g)].map(m => m[1]);
  expect(urls.length).toBe(12);
  for (const u of urls) expect(await Bun.file(join(WEB, u)).exists()).toBe(true);
  expect(/font-display: swap/.test(css)).toBe(true);
  expect(await Bun.file(join(WEB, "fonts/OFL.txt")).exists()).toBe(true);
  for (const page of ["index.html", "login.html"]) expect(await Bun.file(join(WEB, page)).text()).not.toMatch(/googleapis|gstatic/);
});

test("Ordner-Vertrauen selbst bestätigen: Schalter in den Einstellungen, PUT schickt autoTrust", async () => {
  const w = await openSettings();
  const d = w.document;
  await tick(100);
  const sw = d.querySelector('[data-sw="autoTrust"]') as any;
  expect(sw).not.toBeNull();
  expect(sw.getAttribute("aria-checked")).toBe("false");
  expect(d.getElementById("trustGroup")!.textContent).toContain("Diesem Ordner vertrauen?");
  calls.length = 0;
  sw.click();
  await tick(30);
  expect(sw.getAttribute("aria-checked")).toBe("true");
  const put = calls.find(c => c.p === "/api/settings" && c.m === "PUT")!;
  expect(put.body.autoTrust).toBe(true);
  expect(put.body.notify).toEqual({ blocked: true, done: true, working: false });
  await w.happyDOM.abort(); w.close();
});

test("Englisch: Vertrauens-Karte in Liste und Chat mit übersetzten Knöpfen, Ordner bleibt", async () => {
  const a = STATE.agents[0] as any, old = a.dialog, os = a.status;
  a.dialog = { hash: "trust000000000000", kind: "trust", title: "", question: "Diesem Ordner vertrauen?", detail: "/home/alex/src/neu", options: ["No, exit", "Yes, I trust this folder"], descs: ["", ""], freeText: null, cursor: 1 };
  a.status = "blocked";
  LANG = "en";
  try {
    const w = await boot();
    const d = w.document, I = (w as any).I18N;
    await tick(80);
    I.apply();
    const lb = d.querySelector('.card[data-card="w1:p1"] .ask button') as any;
    expect(lb.textContent).toBe("Trust this folder?");
    expect(d.querySelector('.card[data-card="w1:p1"] .ask code')!.textContent).toBe("/home/alex/src/neu");
    lb.click();
    await tick(120);
    I.apply();
    const card = d.querySelector(".feed .perm.trust") as any;
    expect(card.querySelector(".q")!.textContent).toContain("Trust this folder?");
    expect([...card.querySelectorAll("button[data-opt]")].map((b: any) => b.textContent)).toEqual(["Yes, trust", "No, end it"]);
    expect(card.querySelector("code")!.textContent).toBe("/home/alex/src/neu");
    await w.happyDOM.abort(); w.close();
  } finally { a.dialog = old; a.status = os; LANG = "de"; }
});

test("Git: Selbst committen mit eigener Nachricht, alle oder gewählte Dateien, Fehler als Toast", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(60);
  (d.querySelector('[data-view="changes"]') as any).click();
  await tick(80);
  const open = () => (d.querySelector("[data-git-selfcommit]") as any).click();
  open();
  expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Selbst committen");
  const boxes = () => [...d.querySelectorAll("#sheetHost [data-gc-path]")] as any[];
  expect(boxes().map(b => b.dataset.gcPath)).toEqual(["src/a.ts", "neu.md"]);
  expect(boxes().every(b => b.checked)).toBe(true);
  calls.length = 0;
  // Ohne Nachricht geht nichts raus
  (d.querySelector("#sheetHost [data-gc-send]") as any).click();
  await tick(40);
  expect(calls.some(c => c.p.endsWith("/git/commit"))).toBe(false);
  expect(d.querySelector("#toast")!.textContent).toBe("Bitte eine Nachricht für den Commit angeben");
  (d.getElementById("gcMsg") as any).value = "Login fertig";
  (d.querySelector("#sheetHost [data-gc-send]") as any).click();
  await tick(80);
  expect(calls.find(c => c.p === "/api/agents/w1:p2/git/commit")).toEqual({ m: "POST", p: "/api/agents/w1:p2/git/commit", body: { message: "Login fertig" } });
  expect(calls.some(c => c.m === "GET" && c.p === "/api/agents/w1:p2/git")).toBe(true);
  expect(d.querySelector("#sheetHost .sheet")).toBeNull();
  // Nur eine Datei gewählt: paths geht mit
  open();
  boxes()[1].checked = false;
  (d.getElementById("gcMsg") as any).value = "Nur a";
  calls.length = 0;
  (d.querySelector("#sheetHost [data-gc-send]") as any).click();
  await tick(80);
  expect(calls.find(c => c.p === "/api/agents/w1:p2/git/commit")!.body).toEqual({ message: "Nur a", paths: ["src/a.ts"] });
  // Keine Datei gewählt: Hinweis statt Anfrage
  open();
  boxes().forEach(b => { b.checked = false; });
  (d.getElementById("gcMsg") as any).value = "x";
  calls.length = 0;
  (d.querySelector("#sheetHost [data-gc-send]") as any).click();
  await tick(40);
  expect(calls.some(c => c.p.endsWith("/git/commit"))).toBe(false);
  expect(d.querySelector("#toast")!.textContent).toBe("Keine Datei gewählt");
  // Fehler vom Server: Toast, Sheet bleibt offen
  boxes().forEach(b => { b.checked = true; });
  (d.getElementById("gcMsg") as any).value = "fail";
  (d.querySelector("#sheetHost [data-gc-send]") as any).click();
  await tick(80);
  expect(d.querySelector("#toast")!.textContent).toBe("Nichts zu committen");
  expect(d.querySelector("#sheetHost .sheet")).not.toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Stummschalten je Agent: Menüeintrag schickt muted, stumme Karte zeigt ein Symbol", async () => {
  const w = await boot();
  const d = w.document;
  expect(d.querySelector('.card[data-card="w1:p2"] .mutemark')).toBeNull();
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(100);
  (d.querySelector("[data-agent-menu]") as any).click();
  const b = [...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Mitteilungen aus") as any;
  expect(b).not.toBeUndefined();
  calls.length = 0;
  b.click();
  await tick(60);
  expect(calls.find(c => c.p === "/api/agents/w1:p2/mute")).toEqual({ m: "PUT", p: "/api/agents/w1:p2/mute", body: { muted: true } });
  await w.happyDOM.abort(); w.close();
  const a = STATE.agents[1] as any;
  a.muted = true;
  try {
    const w2 = await boot();
    const d2 = w2.document;
    const mk = d2.querySelector('.card[data-card="w1:p2"] .mutemark') as any;
    expect(mk).not.toBeNull();
    expect(mk.getAttribute("title")).toBe("Mitteilungen aus");
    expect(d2.querySelector('.card[data-card="w1:p1"] .mutemark')).toBeNull();
    (d2.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(100);
    (d2.querySelector("[data-agent-menu]") as any).click();
    const on = [...d2.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Mitteilungen an") as any;
    calls.length = 0;
    on.click();
    await tick(60);
    expect(calls.find(c => c.p === "/api/agents/w1:p2/mute")!.body).toEqual({ muted: false });
    await w2.happyDOM.abort(); w2.close();
  } finally { delete a.muted; }
});

test("Vorlagen: Knopf am Eingabefeld, Einfügen an der Cursorposition oder hinten, Anlegen, Bearbeiten, Löschen, Entwurf speichern", async () => {
  SNIPS = [{ id: "s1", title: "Tests", text: "Bitte alle Tests laufen lassen." }, { id: "s2", title: "Review <b>", text: "Mach ein Review." }];
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(100);
  const ta = d.getElementById("msg") as any;
  const openSn = async (focus = false) => {
    const b = d.querySelector("[data-snippets]") as any;
    if (focus) b.dispatchEvent(new w.Event("pointerdown", { bubbles: true }));
    b.click(); await tick(60);
  };
  await openSn();
  expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Vorlagen");
  const uses = () => [...d.querySelectorAll("#sheetHost [data-snip-use]")] as any[];
  expect(uses().length).toBe(2);
  // Titel ist Nutzerinhalt: maskiert und nicht übersetzt
  expect(uses()[1].querySelector("b[data-noi18n]").textContent).toBe("Review <b>");
  // Ohne Cursor im Feld: hinten anhängen
  ta.value = "Hallo";
  uses()[0].click();
  await tick(30);
  expect(ta.value).toBe("Hallo\nBitte alle Tests laufen lassen.");
  expect(d.querySelector("#sheetHost .sheet")).toBeNull();
  // Mit Cursor im Feld: an der Stelle einfügen
  ta.value = "AB"; ta.focus(); ta.setSelectionRange(1, 1);
  await openSn(true);
  uses()[1].click();
  await tick(30);
  expect(ta.value).toBe("AMach ein Review.B");
  // Neue Vorlage anlegen
  await openSn();
  (d.querySelector("#sheetHost [data-snip-new]") as any).click();
  await tick(20);
  (d.getElementById("snTitle") as any).value = "Deploy";
  (d.getElementById("snText") as any).value = "Bitte deployen.";
  calls.length = 0;
  (d.querySelector("#sheetHost [data-snip-save]") as any).click();
  await tick(60);
  const put = calls.find(c => c.p === "/api/snippets" && c.m === "PUT")!;
  expect(put.body.snippets.length).toBe(3);
  expect(put.body.snippets[2]).toMatchObject({ title: "Deploy", text: "Bitte deployen." });
  expect(uses().length).toBe(3);
  // Bearbeiten
  (d.querySelector('#sheetHost [data-snip-edit="s1"]') as any).click();
  await tick(20);
  expect((d.getElementById("snText") as any).value).toBe("Bitte alle Tests laufen lassen.");
  (d.getElementById("snText") as any).value = "Nur die schnellen Tests.";
  calls.length = 0;
  (d.querySelector("#sheetHost [data-snip-save]") as any).click();
  await tick(60);
  expect(calls.find(c => c.p === "/api/snippets")!.body.snippets[0]).toEqual({ id: "s1", title: "Tests", text: "Nur die schnellen Tests." });
  // Leerer Text wird nicht gespeichert
  (d.querySelector("#sheetHost [data-snip-new]") as any).click();
  await tick(20);
  calls.length = 0;
  (d.querySelector("#sheetHost [data-snip-save]") as any).click();
  await tick(40);
  expect(calls.some(c => c.p === "/api/snippets" && c.m === "PUT")).toBe(false);
  expect(d.querySelector("#toast")!.textContent).toBe("Bitte einen Text für die Vorlage angeben");
  (d.querySelector("#sheetHost [data-snip-back]") as any).click();
  await tick(20);
  // Löschen
  (d.querySelector('#sheetHost [data-snip-edit="s2"]') as any).click();
  await tick(20);
  calls.length = 0;
  (d.querySelector("#sheetHost [data-snip-del]") as any).click();
  await tick(60);
  expect(calls.find(c => c.p === "/api/snippets")!.body.snippets.map((x: any) => x.id)).not.toContain("s2");
  expect(uses().length).toBe(2);
  // Entwurf als Vorlage speichern
  ta.value = "Mein Entwurf";
  (d.querySelector("#sheetHost [data-snip-draft]") as any).click();
  await tick(20);
  expect((d.getElementById("snText") as any).value).toBe("Mein Entwurf");
  await w.happyDOM.abort(); w.close();
});

test("Einstellungen: Systemzustand mit Ampel und Hinweis, Neu prüfen lädt erneut", async () => {
  calls.length = 0;
  const w = await openSettings();
  const d = w.document;
  await tick(60);
  const g = d.getElementById("doctorGroup")!;
  const rows = [...g.querySelectorAll(".dcheck")] as any[];
  expect(rows.length).toBe(3);
  expect(rows.map(r => r.querySelector(".lamp").className)).toEqual(["lamp ok", "lamp warn", "lamp error"]);
  expect(rows[1].textContent).toContain("Noch 8 GB frei");
  expect(rows[1].querySelector("small").textContent).toBe("Bald aufräumen, Chrome und Updates brauchen mehrere GB");
  expect(rows[2].querySelector("small").textContent).toBe("Einrichtungsassistent öffnen <b>");
  expect(rows[0].querySelector("small")).toBeNull();
  expect(g.textContent).toContain("1 Fehler, 1 Warnung");
  const n = calls.filter(c => c.p === "/api/doctor").length;
  expect(n).toBe(1);
  (g.querySelector("[data-doctor-run]") as any).click();
  await tick(60);
  expect(calls.filter(c => c.p === "/api/doctor").length).toBe(2);
  await w.happyDOM.abort(); w.close();
});

test("Einstellungen: Push-Details schalten notify.detail, Vorgabe aus, ganzes Objekt geht mit", async () => {
  const w = await openSettings();
  const d = w.document;
  const sw = d.querySelector('[data-sw="detail"]') as any;
  expect(sw).not.toBeNull();
  expect(sw.getAttribute("aria-checked")).toBe("false");
  calls.length = 0;
  sw.click();
  await tick(40);
  expect(sw.getAttribute("aria-checked")).toBe("true");
  let put = calls.find(c => c.p === "/api/settings" && c.m === "PUT")!;
  expect(put.body.notify).toEqual({ blocked: true, done: true, working: false, detail: true });
  expect(put.body.quiet).toBe(true);
  calls.length = 0;
  (d.querySelector('[data-sw="done"]') as any).click();
  await tick(40);
  put = calls.find(c => c.p === "/api/settings" && c.m === "PUT")!;
  expect(put.body.notify).toEqual({ blocked: true, done: false, working: false, detail: true });
  calls.length = 0;
  sw.click();
  await tick(40);
  expect(sw.getAttribute("aria-checked")).toBe("false");
  expect(calls.find(c => c.p === "/api/settings" && c.m === "PUT")!.body.notify.detail).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("Service Worker: Push mit wartenden Agents setzt den Zähler am App-Symbol, ohne API nichts", async () => {
  const src = await Bun.file(join(WEB, "sw.js")).text();
  const s = loadSw(src, "de-DE", () => Promise.resolve({ ok: true }));
  const badge: any[] = [];
  s.self.navigator.setAppBadge = async (n?: number) => { badge.push(n); };
  s.self.navigator.clearAppBadge = async () => { badge.push("clear"); };
  await s.push({ title: "x wartet auf dich", body: "", pane: "w1:p1", status: "blocked", waiting: 2 });
  await s.push({ title: "x ist fertig", body: "", pane: "w1:p1", status: "done", waiting: 0 });
  // Älterer Server ohne Zahl: bei wartend wenigstens ein Punkt
  await s.push({ title: "x wartet auf dich", body: "", pane: "w1:p1", status: "blocked" });
  // Mitteilung ohne Status (Auftrag fertig): Zähler bleibt
  await s.push({ title: "Auftrag fertig", body: "", pane: "" });
  expect(badge).toEqual([2, "clear", undefined]);
  expect(s.shown.length).toBe(4);
  // Ohne Badging-API: Mitteilung kommt trotzdem
  const t = loadSw(src, "de-DE", () => Promise.resolve({ ok: true }));
  await t.push({ title: "x", body: "", pane: "w1:p1", status: "blocked", waiting: 1 });
  expect(t.shown.length).toBe(1);
});

test("Zähler am App-Symbol: Anzahl wartender Agents bei jedem Zustand, null räumt ihn weg", async () => {
  const badge: any[] = [];
  const w = await boot(w => { (w as any).navigator.setAppBadge = async (n: number) => { badge.push(n); }; (w as any).navigator.clearAppBadge = async () => { badge.push("clear"); }; });
  expect(badge[badge.length - 1]).toBe(1);
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => ({ ...a, status: "blocked" })) } });
  await tick(20);
  expect(badge[badge.length - 1]).toBe(2);
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => ({ ...a, status: "done" })) } });
  await tick(20);
  expect(badge[badge.length - 1]).toBe("clear");
  await w.happyDOM.abort(); w.close();
});

test("App-Kurzbefehle: Manifest nennt Wartende Agents und Neuer Agent mit Icon", async () => {
  const m = JSON.parse(await Bun.file(join(WEB, "manifest.webmanifest")).text());
  expect(m.shortcuts.map((x: any) => x.url)).toEqual(["/#waiting", "/#new"]);
  expect(m.shortcuts.map((x: any) => x.name)).toEqual(["Waiting agents", "New agent"]);
  for (const x of m.shortcuts) expect(x.icons[0].src).toBe("/icon-192.png");
});

test("App-Kurzbefehl #waiting filtert die Liste auf wartend, #new öffnet Neuer Agent", async () => {
  let w = await boot(undefined, "/#waiting");
  await tick(250);
  let d = w.document;
  expect(d.querySelector('[data-filter="blocked"]')!.getAttribute("aria-pressed")).toBe("true");
  expect([...d.querySelectorAll("#listBody .card")].length).toBe(1);
  expect(w.location.hash).toBe("");
  // App war schon offen: Kurzbefehl ändert nur den Hash
  w.location.hash = "#new";
  await tick(250);
  expect(d.querySelector('#sheetHost [aria-label="Neuer Agent"]')).not.toBeNull();
  await w.happyDOM.abort(); w.close();
  w = await boot(undefined, "/#new");
  await tick(250);
  d = w.document;
  expect(d.querySelector('#sheetHost [aria-label="Neuer Agent"]')).not.toBeNull();
  expect(w.location.hash).toBe("");
  await w.happyDOM.abort(); w.close();
});

async function rvComment(w: any, row: any, text: string) {
  row.click();
  await tick(30);
  const ta = w.document.getElementById("rvText") as any;
  expect(ta).not.toBeNull();
  ta.value = text;
  (w.document.querySelector("[data-rv-save]") as any).click();
  await tick(30);
}

test("Review: Zeilenkommentare im Diff sammeln, markieren, löschen und als eine Nachricht senden", async () => {
  const w = await boot(); const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(100);
  (d.querySelector('[data-view="changes"]') as any).click();
  await tick(150);
  // Sitzungs-Diff (a.ts im Projektordner): Tippen auf die neue Zeile
  const plus = d.querySelector('.changes .diff:not(.gdiff) [data-rvk="+"]') as any;
  expect(plus).not.toBeNull();
  expect(d.querySelector("[data-rv-send]")).toBeNull();
  await rvComment(w, plus, "Bitte <umbenennen>");
  expect(d.querySelector(".rvc")!.textContent).toContain("Bitte <umbenennen>");
  expect(d.querySelector(".rvc")!.closest("[data-noi18n], .dwrap")).not.toBeNull();
  expect(d.querySelector('[data-rvk="+"].rvon')).not.toBeNull();
  expect(d.querySelector("[data-rv-send]")!.textContent).toBe("Review senden (1)");
  // Git-Diff einer anderen Datei: gelöschte Zeile kommentieren
  (d.querySelector('[data-gfile="src/a.ts"]') as any).click();
  await tick(120);
  await rvComment(w, d.querySelector('.gdiff [data-rvk="-"]'), "Warum weg?");
  // Leerer Kommentar wird nicht gespeichert
  await rvComment(w, d.querySelector('.gdiff [data-rvk="+"]'), "   ");
  (d.querySelector("[data-close-btn]") as any)?.click();
  await tick(20);
  await rvComment(w, d.querySelector('.gdiff [data-rvk="+"]'), "Gleich wieder weg");
  expect(d.querySelector("[data-rv-send]")!.textContent).toBe("Review senden (3)");
  const saved = JSON.parse(w.localStorage.getItem("herdr:reviews")!)["w1:p2"];
  expect(saved.length).toBe(3);
  // Einzeln löschen
  const del = [...d.querySelectorAll("[data-rvdel]")].find((b: any) => b.closest(".rvc")!.textContent.includes("Gleich wieder weg")) as any;
  del.click();
  await tick(30);
  expect(d.querySelector("[data-rv-send]")!.textContent).toBe("Review senden (2)");
  expect(JSON.parse(w.localStorage.getItem("herdr:reviews")!)["w1:p2"].length).toBe(2);
  // Nebeneinander: Zellen der jeweiligen Seite antippbar, Kommentare bleiben sichtbar
  (d.querySelector('[data-diffmode="split"]') as any).click();
  await tick(30);
  expect(d.querySelector('.dt.split td[data-rvk="+"].rvon')).not.toBeNull();
  expect(d.querySelector('.dt.split td[data-rvk="-"].rvon')).not.toBeNull();
  expect(d.querySelectorAll(".rvc").length).toBe(2);
  (d.querySelector('[data-diffmode="unified"]') as any).click();
  await tick(30);
  calls.length = 0;
  (d.querySelector("[data-rv-send]") as any).click();
  await tick(60);
  const sent = calls.find(c => c.p === "/api/agents/w1:p2/prompt")!;
  expect(sent.body).toEqual({ text: "Review deiner Änderungen:\n\na.ts:1\n> +b\nBitte <umbenennen>\n\nsrc/a.ts, entfernte Zeile 1 (alter Stand)\n> -alt\nWarum weg?\n\nBitte arbeite die Punkte ab." });
  // Nach dem Senden leer, zurück im Chat
  expect(JSON.parse(w.localStorage.getItem("herdr:reviews")!)["w1:p2"]).toBeUndefined();
  expect(d.querySelector('[data-view="chat"]')!.getAttribute("aria-pressed")).toBe("true");
  await w.happyDOM.abort(); w.close();
});

test("Review: Kommentare bleiben bis zum Senden pro Agent erhalten; auf Englisch englische Nachricht", async () => {
  LANG = "en";
  try {
    const w = await boot(w => { w.localStorage.setItem("herdr:reviews", JSON.stringify({ "w1:p2": [{ id: "r1", f: "a.ts", k: "+", n: 1, line: "b", text: "Rename it" }], "w1:p1": [{ id: "r2", f: "x.ts", k: " ", n: 3, line: "c", text: "Anderer Agent" }] })); });
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(100);
    (d.querySelector('[data-view="changes"]') as any).click();
    await tick(150);
    (w as any).I18N.apply();
    expect(d.querySelector("[data-rv-send]")!.textContent).toBe("Send review (1)");
    expect(d.querySelector(".rvc")!.textContent).toContain("Rename it");
    calls.length = 0;
    (d.querySelector("[data-rv-send]") as any).click();
    await tick(60);
    expect(calls.find(c => c.p === "/api/agents/w1:p2/prompt")!.body.text).toBe("Review of your changes:\n\na.ts:1\n> +b\nRename it\n\nPlease work through these points.");
    // Der andere Agent behält seine Kommentare
    expect(JSON.parse(w.localStorage.getItem("herdr:reviews")!)["w1:p1"].length).toBe(1);
    await w.happyDOM.abort(); w.close();
  } finally { LANG = "de"; }
});

test("Review: Kommentare gehören zu Pane und festem Ordner, fremde und alte werden verworfen", async () => {
  const day = 86_400_000, now = Date.now();
  const RV = (id: string, home: string | undefined, at: number) => ({ id, f: "a.ts", k: "+", n: 1, line: "b", text: id, ...(home ? { home } : {}), at });
  const seed = {
    "w1:p2": [RV("eigen", "/home/alex/src/idlegame", now), RV("fremd", "/home/alex/src/anderes", now), RV("alt", undefined, now)],
    "w1:p7": [RV("neu", "/home/alex/src/weg", now - day), RV("uralt", "/home/alex/src/weg", now - 8 * day)],
  };
  const a2 = STATE.agents[1] as any;
  // Agent sitzt fest in idlegame, sein Befehl läuft gerade in einem Unterordner
  a2.home = "/home/alex/src/idlegame"; a2.cwd = "/home/alex/src/idlegame/web";
  try {
    const w = await boot(w => { w.localStorage.setItem("herdr:reviews", JSON.stringify(seed)); });
    const d = w.document;
    const saved = () => JSON.parse(w.localStorage.getItem("herdr:reviews")!);
    // Fremder Ordner weg, Eintrag ohne Ordner (ältere App) gehört jetzt diesem Agent, verschwundene Pane: nur über 7 Tage alte weg
    expect(saved()["w1:p2"].map((c: any) => c.id)).toEqual(["eigen", "alt"]);
    expect(saved()["w1:p2"][1].home).toBe("/home/alex/src/idlegame");
    expect(saved()["w1:p7"].map((c: any) => c.id)).toEqual(["neu"]);
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(100);
    (d.querySelector('[data-view="changes"]') as any).click();
    await tick(150);
    expect(d.querySelector("[data-rv-send]")!.textContent).toBe("Review senden (2)");
    // Pfad relativ zum festen Ordner, nicht zum wandernden cwd
    await rvComment(w, d.querySelector('.changes .diff:not(.gdiff) [data-rvk="+"]'), "x".repeat(5000));
    const mine = saved()["w1:p2"];
    expect(mine.length).toBe(3);
    expect(mine[2].f).toBe("a.ts");
    expect(mine[2].home).toBe("/home/alex/src/idlegame");
    expect(mine[2].text.length).toBe(4000);
    expect(typeof mine[2].at).toBe("number");
    // Leerer Zustand oder herdr weg: nichts verwerfen
    FakeWS.last!.push({ type: "state", data: { ...STATE, agents: [] } });
    await tick(30);
    FakeWS.last!.push({ type: "state", data: { ...STATE, ok: false, agents: [{ ...a2, id: "w1:p7" }] } });
    await tick(30);
    expect(saved()["w1:p7"].length).toBe(1);
    expect(saved()["w1:p2"].length).toBe(3);
    // Neuer Agent mit anderem Ordner auf derselben Pane: alte Kommentare weg
    FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, home: "/home/alex/src/neu", cwd: "/home/alex/src/neu" } : a) } });
    await tick(30);
    expect(saved()["w1:p2"]).toBeUndefined();
    await w.happyDOM.abort(); w.close();
  } finally { delete a2.home; a2.cwd = "/home/alex/src/idlegame"; }
});

test("Review: gespeicherte Zeile gekürzt, höchstens 200 Kommentare insgesamt", async () => {
  const longLine = "y".repeat(900);
  const open = async (w: any) => {
    (w.document.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(100);
    (w.document.querySelector('[data-view="changes"]') as any).click();
    await tick(150);
    const row = w.document.querySelector('.changes .diff:not(.gdiff) [data-rvk="+"]') as any;
    row.dataset.rvl = longLine;
    return row;
  };
  let w = await boot();
  await rvComment(w, await open(w), "Kurz");
  expect(JSON.parse(w.localStorage.getItem("herdr:reviews")!)["w1:p2"][0].line.length).toBe(500);
  await w.happyDOM.abort(); w.close();
  const many = Array.from({ length: 200 }, (_, i) => ({ id: "r" + i, f: "a.ts", k: "+", n: 1, line: "b", text: "t", home: "/home/alex/src/smarthome", at: Date.now() }));
  w = await boot(w => { w.localStorage.setItem("herdr:reviews", JSON.stringify({ "w1:p1": many })); });
  await rvComment(w, await open(w), "Zu viel");
  expect(w.document.getElementById("toast")!.textContent).toBe("Höchstens 200 Kommentare, bitte erst senden oder verwerfen");
  expect(JSON.parse(w.localStorage.getItem("herdr:reviews")!)["w1:p2"]).toBeUndefined();
  await w.happyDOM.abort(); w.close();
});

test("Agent-Menü: Verlauf als Markdown kopieren und teilen", async () => {
  quickFeed = [{ t: "user", v: "Mach X" }, { t: "tool", k: "Bash", a: "ls -la\n  | grep `x`", s: "ok" }, { t: "text", v: "Erledigt **fett**" }, { t: "diff", f: "/home/alex/src/idlegame/a.ts", add: 1, del: 2, lines: ["@@ -1 +1 @@", "-a", "+b"] }, { t: "user", v: "Danke" }];
  try {
    let copied = "", shared: any = null;
    const w = await boot(win => {
      Object.defineProperty(win.navigator, "clipboard", { configurable: true, value: { writeText: async (v: string) => { copied = v; } } });
      (win as any).navigator.share = async (o: any) => { shared = o; };
    });
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(120);
    const item = (label: string) => [...d.querySelectorAll("#sheetHost button")].find((b: any) => b.textContent === label) as any;
    (d.querySelector("[data-agent-menu]") as any).click();
    item("Verlauf als Markdown kopieren").click();
    await tick(60);
    expect(copied.startsWith("# idlegame: Prio 1\n")).toBe(true);
    expect(copied).toContain("- Agent: Claude (Sonnet 5.5)");
    expect(copied).toContain("- Ordner: ~/src/idlegame");
    expect(copied).toMatch(/- Datum: \S/);
    expect(copied).toContain("## Du\n\nMach X\n\n## Claude\n\n- Werkzeug Bash: `` ls -la | grep `x` ``\n\nErledigt **fett**\n\n- Bearbeitet: a.ts (+1 −2)\n\n## Du\n\nDanke");
    expect(d.getElementById("toast")!.textContent).toBe("Verlauf als Markdown kopiert");
    (d.querySelector("[data-agent-menu]") as any).click();
    item("Verlauf als Markdown teilen").click();
    await tick(60);
    expect(shared.title).toBe("idlegame: Prio 1");
    expect(shared.text).toBe(copied.replace(/- Datum: .*/, shared.text.match(/- Datum: .*/)[0]));
    await w.happyDOM.abort(); w.close();
    // Ohne navigator.share kein Teilen im Menü
    const w2 = await boot(win => { (win as any).navigator.share = undefined; });
    (w2.document.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(120);
    (w2.document.querySelector("[data-agent-menu]") as any).click();
    const labels = [...w2.document.querySelectorAll("#sheetHost button")].map((b: any) => b.textContent);
    expect(labels).toContain("Verlauf als Markdown kopieren");
    expect(labels).not.toContain("Verlauf als Markdown teilen");
    await w2.happyDOM.abort(); w2.close();
  } finally { quickFeed = null; }
});

test("Verlauf als Markdown: ohne Steuerzeichen, Geheimnisse maskiert, Hinweis bei gekürztem Verlauf", async () => {
  const md = async (feed: any[], extra: any = {}) => {
    quickFeed = feed; quickFeedExtra = extra;
    let copied = "";
    const w = await boot(win => { Object.defineProperty(win.navigator, "clipboard", { configurable: true, value: { writeText: async (v: string) => { copied = v; } } }); });
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(120);
    (d.querySelector("[data-agent-menu]") as any).click();
    ([...d.querySelectorAll("#sheetHost button")].find((b: any) => b.textContent === "Verlauf als Markdown kopieren") as any).click();
    await tick(60);
    await w.happyDOM.abort(); w.close();
    return copied;
  };
  const OLD = "(Ältere Nachrichten sind nicht enthalten.)";
  try {
    const secrets = [
      "curl -H 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123' https://x.test/?token=supersecret123&q=1",
      "Schlüssel sk-ant-api03-abcdefghijklmnopqrstuv und sk-proj-ABCDEFGHIJKLMNOPQRSTUVWX",
      "gh ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123 und github_pat_11ABCDEFGHIJKLMNOPQRSTUV",
      "slack xoxb-1234567890-abcdefghij aws AKIAABCDEFGHIJKLMNOP",
      "password=hunter2hunter api_key: 'k3y-geheim-123'",
    ];
    let out = await md([{ t: "user", v: "Farbe \x1b[31mrot\x1b[0m\x07 Ende" }, { t: "text", v: secrets.join("\n") }, { t: "bash", cmd: "export TOKEN=abcdef123456 \x1b[?25l" }]);
    expect(out).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f]/);
    expect(out).toContain("Farbe rot Ende");
    for (const leak of ["abcdefghijklmnopqrstuvwxyz0123", "supersecret123", "sk-ant-api03", "sk-proj-", "ghp_", "github_pat_", "xoxb-", "AKIAABCDEFGHIJKLMNOP", "hunter2hunter", "k3y-geheim-123", "abcdef123456"]) expect(out).not.toContain(leak);
    expect(out).toContain("Authorization: Bearer <geheim>");
    expect(out).toContain("&q=1");
    expect(out).not.toContain(OLD);
    // Verlauf beginnt mitten in der Sitzung: Hinweis unter dem Kopf
    out = await md([{ t: "text", v: "Antwort" }, { t: "user", v: "Danke" }]);
    expect(out).toMatch(/- Datum: [^\n]*\n\n\(Ältere Nachrichten sind nicht enthalten\.\)\n\n## Claude/);
    // Server sagt es ausdrücklich
    out = await md([{ t: "user", v: "Hallo" }], { truncated: true });
    expect(out).toContain(OLD);
    out = await md([{ t: "text", v: "Hallo" }], { truncated: false });
    expect(out).not.toContain(OLD);
  } finally { quickFeed = null; quickFeedExtra = {}; }
});

test("Stopp-Knopf: nur solange der Agent arbeitet, nach Rückfrage Esc an den Agent (opencode zweimal)", async () => {
  const a2 = STATE.agents[1] as any;
  try {
    let w = await boot(); let d = w.document;
    (d.querySelector('[data-agent="w1:p1"]') as any).click();
    await tick(100);
    expect(d.querySelector(".dhead [data-stop]")).toBeNull();
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(100);
    const stop = d.querySelector(".dhead [data-stop]") as any;
    expect(stop.textContent).toBe("Stopp");
    calls.length = 0;
    stop.click();
    await tick(20);
    expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Den Agent unterbrechen?");
    expect(d.querySelector("#sheetHost .hint")!.textContent).toBe("Er hört mitten im Schritt auf.");
    expect(calls.some(c => c.p.endsWith("/keys"))).toBe(false);
    ([...d.querySelectorAll("#sheetHost button")].find((b: any) => b.textContent === "Unterbrechen") as any).click();
    await tick(60);
    expect(calls.filter(c => c.p === "/api/panes/w1:p2/keys").map(c => c.body)).toEqual([{ keys: ["esc"] }]);
    expect(d.getElementById("toast")!.textContent).toBe("Unterbrochen");
    // Agent hört auf: Knopf weg
    FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, status: "done" } : a) } });
    await tick(30);
    expect(d.querySelector(".dhead [data-stop]")).toBeNull();
    await w.happyDOM.abort(); w.close();
    // opencode braucht Esc zweimal
    a2.kind = "opencode";
    w = await boot(); d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(100);
    calls.length = 0;
    (d.querySelector(".dhead [data-stop]") as any).click();
    await tick(20);
    ([...d.querySelectorAll("#sheetHost button")].find((b: any) => b.textContent === "Unterbrechen") as any).click();
    await tick(600);
    expect(calls.filter(c => c.p === "/api/panes/w1:p2/keys").map(c => c.body)).toEqual([{ keys: ["esc"] }, { keys: ["esc"] }]);
    await w.happyDOM.abort(); w.close();
  } finally { delete a2.kind; }
});

test("Stopp-Knopf: prüft nach der Rückfrage den Status neu; opencode bekommt den zweiten Esc nur, solange er noch arbeitet", async () => {
  const a2 = STATE.agents[1] as any;
  const confirmStop = async (d: any) => {
    (d.querySelector(".dhead [data-stop]") as any).click();
    await tick(20);
    ([...d.querySelectorAll("#sheetHost button")].find((b: any) => b.textContent === "Unterbrechen") as any).click();
  };
  try {
    // Während die Rückfrage offen war, ist der Agent fertig geworden
    let w = await boot(); let d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(100);
    calls.length = 0;
    (d.querySelector(".dhead [data-stop]") as any).click();
    await tick(20);
    a2.status = "done";
    ([...d.querySelectorAll("#sheetHost button")].find((b: any) => b.textContent === "Unterbrechen") as any).click();
    await tick(80);
    expect(calls.some(c => c.p === "/api/state")).toBe(true);
    expect(calls.filter(c => c.p.endsWith("/keys")).length).toBe(0);
    expect(d.getElementById("toast")!.textContent).toBe("Der Agent arbeitet nicht mehr");
    await w.happyDOM.abort(); w.close();
    // opencode hört schon nach dem ersten Esc auf: kein zweiter
    a2.status = "working"; a2.kind = "opencode";
    w = await boot(); d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(100);
    calls.length = 0;
    await confirmStop(d);
    await tick(100);
    a2.status = "done";
    await tick(500);
    expect(calls.filter(c => c.p === "/api/panes/w1:p2/keys").map(c => c.body)).toEqual([{ keys: ["esc"] }]);
    await w.happyDOM.abort(); w.close();
  } finally { delete a2.kind; a2.status = "working"; }
});

// Service Worker mit gefälschtem self laden: Mitteilungen, Fenster und fetch werden mitgeschrieben
function loadSw(src: string, lang: string, fetchImpl: (url: string, init: any) => Promise<any>) {
  const h: Record<string, any> = {}, shown: any[] = [], opened: string[] = [], fetched: any[] = [];
  const self: any = { addEventListener: (t: string, f: any) => { h[t] = f; }, navigator: { language: lang }, skipWaiting() {}, clients: { claim() {}, matchAll: async () => [], openWindow: async (u: string) => { opened.push(u); } },
    registration: { showNotification: async (title: string, opts: any) => { shown.push({ title, ...opts }); } } };
  const f = (url: string, init: any) => { fetched.push({ url, ...init, body: init && init.body ? JSON.parse(init.body) : undefined }); return fetchImpl(url, init); };
  new Function("self", "fetch", "Response", "URL", src)(self, f, Response, URL);
  const wait = async (ev: any) => { let p: any; await h[ev.type]({ ...ev.e, waitUntil: (x: any) => { p = x; } }); await p; };
  return { h, self, shown, opened, fetched,
    push: (d: any) => wait({ type: "push", e: { data: { json: () => d } } }),
    click: (data: any, action = "") => { let closed = false; return wait({ type: "notificationclick", e: { action, notification: { data, close: () => { closed = true; } } } }).then(() => closed); } };
}

test("Service Worker: Freigabe mit Erlauben und Ablehnen direkt aus der Mitteilung", async () => {
  const src = await Bun.file(join(WEB, "sw.js")).text();
  const ok = () => Promise.resolve({ ok: true, status: 200 });
  // Freigabefrage: Knöpfe in der Sprache des Geräts, Hash im data
  let s = loadSw(src, "de-DE", ok);
  await s.push({ title: "idlegame wartet auf dich", body: "rm -rf build", pane: "w1:p1", hash: "abc123", actions: true });
  expect(s.shown[0].actions).toEqual([{ action: "approve", title: "Erlauben" }, { action: "deny", title: "Ablehnen" }]);
  expect(s.shown[0].data).toEqual({ pane: "w1:p1", hash: "abc123" });
  expect(s.shown[0].body).toBe("rm -rf build");
  // Ohne actions keine Knöpfe
  await s.push({ title: "x ist fertig", body: "", pane: "w1:p2" });
  expect(s.shown[1].actions).toBeUndefined();
  // Erlauben: answer mit Option 1, kurze Bestätigung, App nicht öffnen
  expect(await s.click({ pane: "w1:p1", hash: "abc123" }, "approve")).toBe(true);
  expect(s.fetched[0].url).toBe("/api/agents/w1%3Ap1/answer");
  expect(s.fetched[0].method).toBe("POST");
  expect(s.fetched[0].credentials).toBe("same-origin");
  expect(s.fetched[0].headers).toEqual({ "content-type": "application/json", "X-Herdr-App": "1" });
  expect(s.fetched[0].body).toEqual({ hash: "abc123", option: 1 });
  expect(s.shown[2].title).toBe("Erlaubt");
  expect(s.opened.length).toBe(0);
  // Ablehnen: Option esc
  await s.click({ pane: "w1:p1", hash: "abc123" }, "deny");
  expect(s.fetched[1].body).toEqual({ hash: "abc123", option: "esc" });
  expect(s.shown[3].title).toBe("Abgelehnt");
  // Ohne action: App öffnen wie bisher, kein answer
  await s.click({ pane: "w1:p1", hash: "abc123" });
  expect(s.fetched.length).toBe(2);
  expect(s.opened).toEqual(["/#agent-w1-p1"]);
  // Fehler (Server lehnt ab oder offline): Hinweis und App öffnen
  s = loadSw(src, "de-DE", () => Promise.resolve({ ok: false, status: 409 }));
  await s.click({ pane: "w1:p1", hash: "abc123" }, "approve");
  expect(s.shown[0].title).toBe("Ging nicht, bitte in der App antworten");
  expect(s.opened).toEqual(["/#agent-w1-p1"]);
  s = loadSw(src, "de-DE", () => Promise.reject(new TypeError("offline")));
  await s.click({ pane: "w1:p1", hash: "abc123" }, "deny");
  expect(s.shown[0].title).toBe("Ging nicht, bitte in der App antworten");
  // Englisch
  s = loadSw(src, "en-US", ok);
  await s.push({ title: "t", body: "b", pane: "w1:p1", hash: "h", actions: true });
  expect(s.shown[0].actions).toEqual([{ action: "approve", title: "Allow" }, { action: "deny", title: "Deny" }]);
  await s.click({ pane: "w1:p1", hash: "h" }, "approve");
  expect(s.shown[1].title).toBe("Allowed");
});

test("Service Worker: nach Erlauben oder Ablehnen aus der Mitteilung sinkt der Zähler am App-Symbol", async () => {
  const src = await Bun.file(join(WEB, "sw.js")).text();
  let okNow = true;
  const s = loadSw(src, "de-DE", () => Promise.resolve({ ok: okNow, status: okNow ? 200 : 409 }));
  const badge: any[] = [];
  s.self.navigator.setAppBadge = async (n?: number) => { badge.push(n); };
  s.self.navigator.clearAppBadge = async () => { badge.push("clear"); };
  await s.push({ title: "a wartet", body: "x", pane: "w1:p1", hash: "h1", actions: true, status: "blocked", waiting: 2 });
  await s.click({ pane: "w1:p1", hash: "h1" }, "approve");
  expect(badge).toEqual([2, 1]);
  // Fehlgeschlagen: Zähler bleibt
  okNow = false;
  await s.click({ pane: "w1:p2", hash: "h2" }, "deny");
  expect(badge).toEqual([2, 1]);
  okNow = true;
  await s.click({ pane: "w1:p2", hash: "h2" }, "deny");
  expect(badge).toEqual([2, 1, "clear"]);
  // Bei 0 nicht weiter nach unten
  await s.click({ pane: "w1:p2", hash: "h3" }, "deny");
  expect(badge).toEqual([2, 1, "clear"]);
  // Älterer Server ohne Zahl: Wert unbekannt, nichts anfassen
  await s.push({ title: "b wartet", body: "", pane: "w1:p3", hash: "h4", actions: true, status: "blocked" });
  await s.click({ pane: "w1:p3", hash: "h4" }, "approve");
  expect(badge).toEqual([2, 1, "clear", undefined]);
});

test("Git: Datei verwerfen nur nach Rückfrage, danach lädt Git neu, Fehler als Toast", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(60);
  (d.querySelector('[data-view="changes"]') as any).click();
  await tick(80);
  // Erst im aufgeklappten Diff
  expect(d.querySelector('[data-gdiscard="src/a.ts"]')).toBeNull();
  (d.querySelector('[data-gfile="src/a.ts"]') as any).click();
  await tick(60);
  calls.length = 0;
  (d.querySelector('[data-gdiscard="src/a.ts"]') as any).click();
  expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Änderungen an src/a.ts verwerfen?");
  expect(d.querySelector("#sheetHost .hint")!.textContent).toBe("Das lässt sich nicht rückgängig machen.");
  expect(calls.some(c => c.p.endsWith("/git/discard"))).toBe(false);
  ([...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Verwerfen") as any).click();
  await tick(80);
  expect(calls.find(c => c.p === "/api/agents/w1:p2/git/discard")).toEqual({ m: "POST", p: "/api/agents/w1:p2/git/discard", body: { path: "src/a.ts" } });
  expect(calls.some(c => c.m === "GET" && c.p === "/api/agents/w1:p2/git")).toBe(true);
  expect(d.querySelector("#toast")!.textContent).toBe("Änderung verworfen");
  // Abbrechen schickt nichts, Fehler erscheint als Toast
  (d.querySelector('[data-gfile="neu.md"]') as any).click();
  await tick(60);
  calls.length = 0;
  (d.querySelector('[data-gdiscard="neu.md"]') as any).click();
  ([...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Abbrechen") as any).click();
  await tick(30);
  expect(calls.some(c => c.p.endsWith("/git/discard"))).toBe(false);
  (d.querySelector('[data-gdiscard="neu.md"]') as any).click();
  ([...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Verwerfen") as any).click();
  await tick(80);
  expect(d.querySelector("#toast")!.textContent).toBe("Konflikte bitte den Agent lösen lassen");
  await w.happyDOM.abort(); w.close();
});

test("Neuer Agent in eigenem Worktree: Schalter nur bei bestehendem Projekt, Branch geht als worktree mit, Projekte neu laden", async () => {
  const w = await boot(); const d = w.document;
  (d.querySelector("[data-new]") as any).click();
  await tick(150);
  const box = d.getElementById("wtBox") as any, sw = d.querySelector("[data-wt]") as any;
  expect(box.hidden).toBe(false);
  expect(sw.getAttribute("aria-checked")).toBe("false");
  expect(d.getElementById("wtNameBox")!.classList.contains("on")).toBe(false);
  // Neues Projekt: kein Worktree
  const np = d.getElementById("np") as any;
  np.value = "__new__"; np.dispatchEvent(new w.Event("change", { bubbles: true }));
  expect(box.hidden).toBe(true);
  np.value = "idlegame"; np.dispatchEvent(new w.Event("change", { bubbles: true }));
  expect(box.hidden).toBe(false);
  // Ohne Schalter: kein worktree im Auftrag
  calls.length = 0;
  (d.querySelector("[data-start]") as any).click();
  await tick(100);
  expect(calls.find(c => c.m === "POST" && c.p === "/api/agents")!.body.worktree).toBeUndefined();
  // Mit Schalter: Vorschlag agent/<datum-uhrzeit>, eigener Name geht mit
  (d.querySelector("[data-new]") as any).click();
  await tick(150);
  (d.querySelector("[data-wt]") as any).click();
  expect(d.querySelector("[data-wt]")!.getAttribute("aria-checked")).toBe("true");
  expect(d.getElementById("wtNameBox")!.classList.contains("on")).toBe(true);
  const br = d.getElementById("wtBranch") as any;
  expect(br.value).toMatch(/^agent\/\d{8}-\d{4}$/);
  // Ungültiger Name: Hinweis statt Anfrage
  br.value = "-kaputt name";
  calls.length = 0;
  (d.querySelector("[data-start]") as any).click();
  await tick(60);
  expect(calls.some(c => c.m === "POST" && c.p === "/api/agents")).toBe(false);
  expect(d.querySelector("#toast")!.textContent).toBe("Branch-Name ungültig");
  br.value = "feat/login";
  (d.querySelector("[data-start]") as any).click();
  await tick(120);
  expect(calls.find(c => c.m === "POST" && c.p === "/api/agents")!.body).toMatchObject({ project: "idlegame", worktree: "feat/login" });
  expect(d.querySelector("#toast")!.textContent).toBe("Agent gestartet in idlegame-feat-login");
  expect(calls.some(c => c.m === "GET" && c.p === "/api/projects")).toBe(true);
  // Fehler vom Server als Toast
  (d.querySelector("[data-new]") as any).click();
  await tick(150);
  (d.querySelector("[data-wt]") as any).click();
  (d.getElementById("wtBranch") as any).value = "dup";
  (d.querySelector("[data-start]") as any).click();
  await tick(120);
  expect(d.querySelector("#toast")!.textContent).toBe("Den Ordner idlegame-dup gibt es schon");
  await w.happyDOM.abort(); w.close();
});

test("Englisch: neue Oberflächen (Worktree, Vorlagen, Systemzustand, Push-Details) ganz übersetzt", async () => {
  LANG = "en";
  try {
    const w = await boot(); const d = w.document, I = (w as any).I18N;
    (d.querySelector("[data-new]") as any).click();
    await tick(150);
    I.apply();
    expect(d.getElementById("wtL")!.textContent).toBe("In its own worktree (own branch)");
    expect(d.querySelector("#wtNameBox .hint")!.textContent).toContain("Creates the folder <project>-<branch>");
    (d.querySelector("[data-close-btn]") as any).click();
    (d.querySelector('[data-tab="settings"]') as any).click();
    await tick(200);
    I.apply();
    const g = d.getElementById("doctorGroup")!;
    expect(g.querySelector("[data-doctor-run]")!.textContent).toBe("Check again");
    expect(d.querySelector('[data-sw="detail"]')!.closest(".row")!.textContent).toContain("Show command and reply in the notification");
    expect(I.tr("Den Ordner idlegame-x gibt es schon")).toBe("The folder idlegame-x already exists");
    expect(I.tr("Datei ist nicht geändert: a/b.ts")).toBe("File is not changed: a/b.ts");
    // Fehlermeldungen des Servers, auch zusammengesetzte
    expect(I.tr("Der Code sieht nicht richtig aus")).toBe("The code does not look right");
    expect(I.tr("Keine der gewählten Dateien ist geändert")).toBe("None of the selected files is changed");
    expect(I.tr("Dieser Agent ist nicht eingerichtet")).toBe("This agent is not set up");
    expect(I.tr("git status ging nicht: fatal: x")).toBe("git status failed: fatal: x");
    expect(I.tr("Der Branch ist 3 Commits hinter origin/main. Erst den Agent zusammenführen lassen.")).toBe("The branch is 3 commits behind origin/main. Have the agent merge first.");
    expect(I.tr("Wird noch von Aufträgen genutzt: Backup")).toBe("Still used by jobs: Backup");
    await w.happyDOM.abort(); w.close();
  } finally { LANG = "de"; }
});

test("Später senden: langes Drücken am Senden-Knopf, nach dem Limit oder zur Uhrzeit, Warteschlange zeigt die Zeit", async () => {
  const st = STATE as any, wasU = st.usage, a2 = st.agents[1], wasQ = a2.queue;
  const five = Date.now() + 2 * 3600_000, week = Date.now() + 3 * 86400_000;
  st.usage = { five: { pct: 90, resetsAt: five }, week: { pct: 40, resetsAt: week } };
  const at = Date.now() + 5 * 3600_000;
  a2.queue = [{ id: "q1", text: "Später bitte", at }];
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(120);
    // Warteschlange mit Zeitpunkt
    const hhmm = (ms: number) => new Date(ms).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
    // Liegt der Zeitpunkt nicht mehr heute (abends plus 5 Stunden), steht der Wochentag davor
    const day = new Date(at).toDateString() === new Date().toDateString() ? "" : new Date(at).toLocaleDateString("de-DE", { weekday: "short" }) + " ";
    expect(d.querySelector(".queued small")!.textContent).toContain("Wird um " + day + hhmm(at) + " gesendet");
    const longPress = async () => {
      const b = d.querySelector("[data-send]") as any;
      b.dispatchEvent(new w.Event("pointerdown", { bubbles: true }));
      await tick(650);
      b.dispatchEvent(new w.Event("pointerup", { bubbles: true }));
      b.click();
      await tick(30);
    };
    // Ohne Text: Hinweis, kein Menü
    await longPress();
    expect(d.querySelector("#sheetHost .sheet")).toBeNull();
    (d.getElementById("msg") as any).value = "Weiter mit Prio 2";
    calls.length = 0;
    await longPress();
    // Langes Drücken sendet nicht sofort
    expect(calls.some(c => c.p.endsWith("/prompt"))).toBe(false);
    expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Später senden");
    const five_b = d.querySelector('#sheetHost [data-later="five"]') as any;
    expect(five_b.textContent).toBe("Wenn das 5-Stunden-Limit zurückgesetzt ist (um " + hhmm(five) + ")");
    expect(d.querySelector('#sheetHost [data-later="week"]')).not.toBeNull();
    five_b.click();
    await tick(80);
    expect(calls.find(c => c.p === "/api/agents/w1:p2/prompt")!.body).toEqual({ text: "Weiter mit Prio 2", afterReset: "five" });
    expect((d.getElementById("msg") as any).value).toBe("");
    expect(d.querySelector("#toast")!.textContent).toContain("Wird um");
    // Uhrzeit: heute, oder morgen, wenn schon vorbei
    (d.getElementById("msg") as any).value = "Abends";
    await longPress();
    (d.getElementById("laterTime") as any).value = "23:59";
    calls.length = 0;
    (d.querySelector('#sheetHost [data-later="at"]') as any).click();
    await tick(80);
    const b = calls.find(c => c.p === "/api/agents/w1:p2/prompt")!.body;
    expect(b.text).toBe("Abends");
    const t = new Date(b.at);
    expect([t.getHours(), t.getMinutes()]).toEqual([23, 59]);
    expect(b.at).toBeGreaterThan(Date.now());
    expect(b.at - Date.now()).toBeLessThan(86400_000);
    await w.happyDOM.abort(); w.close();
    // Ohne Limit in der Zukunft: nur die Uhrzeit
    st.usage = { five: { pct: 10, resetsAt: Date.now() - 1000 } };
    const w2 = await boot(); const d2 = w2.document;
    (d2.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(120);
    (d2.getElementById("msg") as any).value = "x";
    const b2 = d2.querySelector("[data-send]") as any;
    b2.dispatchEvent(new w2.Event("contextmenu", { bubbles: true, cancelable: true }));
    await tick(30);
    expect(d2.querySelector('#sheetHost [data-later="five"]')).toBeNull();
    expect(d2.querySelector('#sheetHost [data-later="week"]')).toBeNull();
    expect(d2.querySelector('#sheetHost [data-later="at"]')).not.toBeNull();
    await w2.happyDOM.abort(); w2.close();
  } finally { st.usage = wasU; a2.queue = wasQ; }
});

test("Am Rechner weitermachen: Menüeintrag nur mit handoff, Befehl im Codeblock, Kopieren", async () => {
  const a2 = STATE.agents[1] as any;
  let w = await boot(), d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(100);
  (d.querySelector("[data-agent-menu]") as any).click();
  expect([...d.querySelectorAll("#sheetHost [data-act]")].some(x => x.textContent === "Am Rechner weitermachen")).toBe(false);
  await w.happyDOM.abort(); w.close();
  const cmd = "cd '/home/alex/src/idlegame' && claude --resume s2";
  a2.handoff = cmd;
  try {
    let copied = "";
    w = await boot(win => { Object.defineProperty(win.navigator, "clipboard", { value: { writeText: async (v: string) => { copied = v; } }, configurable: true }); }); d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(100);
    (d.querySelector("[data-agent-menu]") as any).click();
    ([...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Am Rechner weitermachen") as any).click();
    await tick(20);
    expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Am Rechner weitermachen");
    const code = d.querySelector("#sheetHost pre[data-noi18n] code")!;
    expect(code.textContent).toBe(cmd);
    expect(d.querySelector("#sheetHost .hint")!.textContent).toBe("Vorher den Agent hier schlafen legen oder beenden, sonst arbeiten zwei Programme an derselben Sitzung.");
    (d.querySelector("#sheetHost [data-handoff-copy]") as any).click();
    await tick(20);
    expect(copied).toBe(cmd);
    await w.happyDOM.abort(); w.close();
  } finally { delete a2.handoff; }
});

test("Aktivität: neue Arten Commit, Mitteilung, Beantwortet mit Farbe, unbekannte Art ohne Absturz, Export-Link, Englisch", async () => {
  const t = Date.now();
  ACT = [
    { t, s: "commit", pane: "w1:p2", project: "idlegame", w: "Commit", d: "Login <b> fertig" },
    { t, s: "commit", pane: "w1:p2", project: "idlegame", w: "Änderung verworfen", d: "src/a.ts" },
    { t, s: "notify", pane: "w1:p2", project: "idlegame", w: "Mitteilung vom Agent", d: "Bin fertig" },
    { t, s: "answer", pane: "w1:p1", project: "smarthome", w: "Beantwortet", d: "Option 2 gewählt" },
    { t, s: "answer", pane: "w1:p1", project: "smarthome", w: "Beantwortet", d: "Abgelehnt" },
    { t, s: "irgendwas", pane: "w1:p1", project: "smarthome", w: "Neu", d: "" },
  ];
  try {
    for (const lang of ["de", "en"]) {
      LANG = lang;
      const w = await boot(); const d = w.document, I = (w as any).I18N;
      (d.querySelector('.tabbar [data-tab="activity"]') as any).click();
      await tick(80);
      I.apply();
      const items = [...d.querySelectorAll("#p-main .tl-item")] as any[];
      expect(items.length).toBe(6);
      expect(items.map(x => x.querySelector(".dot").className)).toEqual(["dot done", "dot done", "dot working", "dot blocked", "dot blocked", "dot idle"]);
      const a = d.querySelector('#p-main a[href="/api/activity/export"]') as any;
      expect(a).not.toBeNull();
      expect(a.hasAttribute("download")).toBe(true);
      // Commit-Betreff bleibt Inhalt
      expect(items[0].querySelector(".what div").textContent).toBe("Login <b> fertig");
      if (lang === "en") {
        expect(a.textContent).toBe("Export");
        expect(items[1].textContent).toContain("Change discarded");
        expect(items[2].textContent).toContain("Message from the agent");
        expect(items[3].querySelector(".what div").textContent).toBe("Option 2 chosen");
        expect(items[3].textContent).toContain("Answered");
        expect(items[4].querySelector(".what div").textContent).toBe("Denied");
      } else {
        expect(a.textContent).toBe("Exportieren");
        expect(items[3].querySelector(".what div").textContent).toBe("Option 2 gewählt");
      }
      await w.happyDOM.abort(); w.close();
    }
  } finally { ACT = []; LANG = "de"; }
});

test("Update fehlgeschlagen: Warnhinweis in der Update-Gruppe, auf Englisch übersetzt", async () => {
  const was = UPD;
  UPD = { ...UPD, failed: "Die App startete mit sha-abc1234 nicht, zurück auf den vorigen Stand" };
  try {
    for (const lang of ["de", "en"]) {
      LANG = lang;
      const w = await openSettings(); const d = w.document, I = (w as any).I18N;
      await tick(80);
      I.apply();
      const f = d.querySelector("#updGroup .updfail") as any;
      expect(f).not.toBeNull();
      expect(f.textContent).toBe(lang === "de" ? "Update fehlgeschlagenDie App startete mit sha-abc1234 nicht, zurück auf den vorigen StandAusblenden" : "Update failedThe app did not start with sha-abc1234, back to the previous versionHide");
      await w.happyDOM.abort(); w.close();
    }
    UPD = was;
    const w = await openSettings(); await tick(80);
    expect(w.document.querySelector("#updGroup .updfail")).toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { UPD = was; LANG = "de"; }
});

test("Englisch: Dateiarten in der Git-Ansicht und „(Vorgabe)“ im Modell-Menü übersetzt", async () => {
  LANG = "en";
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(60);
    (d.querySelector('[data-view="changes"]') as any).click();
    await tick(80);
    (w as any).I18N.apply();
    const kinds = [...d.querySelectorAll("[data-gfile] .gk")].map(x => x.textContent);
    expect(kinds.length).toBeGreaterThan(0);
    for (const k of kinds) expect(["neu", "geändert", "gelöscht", "umbenannt", "konflikt", "unverfolgt"]).not.toContain(k);
    const opts = [...d.querySelectorAll("option")].map(o => o.textContent || "");
    expect(opts.some(o => o.includes("(Vorgabe)"))).toBe(false);
    await w.happyDOM.abort(); w.close();
  } finally { LANG = "de"; }
});

test("Englisch: Platzhalter der Auftragsaufgabe nennt den gewählten Agent, auch Codex", async () => {
  LANG = "en";
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector('[data-tab="jobs"]') as any).click();
    await tick(80);
    (d.querySelector("[data-job-new]") as any).click();
    await tick(80);
    (d.querySelector('[data-jengine="codex"]') as any).click();
    await tick(80);
    (w as any).I18N.apply();
    const ph = d.getElementById("jPrompt")!.getAttribute("placeholder")!;
    expect(ph.startsWith("What should Codex do?")).toBe(true);
    await w.happyDOM.abort(); w.close();
  } finally { LANG = "de"; }
});

test("Login: bei Sperre (429) nach dem Passwort das Code-Feld, das Passwort und Code zusammen schickt", async () => {
  const w = new Window({ url: "http://127.0.0.1/login", settings: { enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true } as any });
  const html = (await Bun.file(join(WEB, "login.html")).text()).replace(/<script[^>]*><\/script>/g, "").replace(/<link[^>]*>/g, "");
  w.document.write(html);
  w.localStorage.setItem("herdr-lang", "de");
  const bodies: any[] = [];
  (w as any).fetch = (p: string, o: any) => {
    if (p === "/api/auth/login") {
      const b = JSON.parse(o.body); bodies.push(b);
      if (!b.code) return Promise.resolve({ ok: false, status: 429, json: async () => ({ error: "Zu viele Fehlversuche, bitte in 15 Minuten noch einmal (mit Passkey oder Passwort und Code aus der Authenticator-App geht es sofort)", totp: true }) });
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true }) });
    }
    return Promise.resolve({ ok: true, json: async () => ({}) });
  };
  (w as any).location.replace = () => {};
  for (const f of ["lang-en.js", "i18n.js", "login.js"]) (w as any).eval(await Bun.file(join(WEB, f)).text());
  const d = w.document;
  (d.getElementById("pw") as any).value = "mein passwort 1";
  d.getElementById("pwForm")!.dispatchEvent(new w.Event("submit", { cancelable: true }));
  await tick(20);
  expect((d.getElementById("codeForm") as any).hidden).toBe(false);
  expect(d.getElementById("err")!.textContent).toContain("Authenticator");
  (d.getElementById("code") as any).value = "123456";
  d.getElementById("codeForm")!.dispatchEvent(new w.Event("submit", { cancelable: true }));
  await tick(20);
  expect(bodies[1]).toEqual({ password: "mein passwort 1", code: "123456" });
  await w.happyDOM.abort(); w.close();
});

test("Einstellungen: Schlüssel- und Passwortfelder mit autocomplete=new-password (Chrome füllt sonst gespeicherte Passwörter ein)", async () => {
  const w = await boot();
  const d = w.document;
  const t = [...d.querySelectorAll(".tabbar button, .tabbar a")].find((x: any) => /Einstellungen|Settings/.test(x.textContent)) as any;
  t.click();
  for (let i = 0; i < 200 && d.querySelectorAll('input[type="password"]').length < 2; i++) await tick(20);
  const pw = [...d.querySelectorAll('input[type="password"]')] as any[];
  expect(pw.length).toBeGreaterThanOrEqual(2);
  for (const i of pw) expect(i.id + "=" + i.getAttribute("autocomplete")).toBe(i.id + "=new-password");
  await w.happyDOM.abort(); w.close();
}, 15_000);

test("Später senden bei Codex: Knöpfe nach dem Zurücksetzen aus Codex' eigenem Abo, nicht aus Claudes", async () => {
  const st = STATE as any, ag = st.agents[1], was = { ...ag }, wasU = st.usage, wasC = st.usageCodex;
  const five = Date.now() + 3 * 3600_000;
  Object.assign(ag, { kind: "codex", model: "gpt-6-luna", effort: "medium", status: "idle", mode: null });
  st.usage = { five: { pct: 10, resetsAt: Date.now() + 3600_000 }, week: null };
  st.usageCodex = { five: { pct: 95, resetsAt: five }, week: null };
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(150);
    (d.getElementById("msg") as any).value = "Später weiter";
    (d.querySelector("[data-send]") as any).dispatchEvent(new w.Event("contextmenu", { bubbles: true, cancelable: true }));
    await tick(30);
    const b = d.querySelector('#sheetHost [data-later="five"]') as any;
    expect(b).not.toBeNull();
    const hhmm = new Date(five).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
    expect(b.textContent).toContain(hhmm);
    expect(d.querySelector('#sheetHost [data-later="week"]')).toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { Object.assign(ag, was); st.usage = wasU; st.usageCodex = wasC; }
});

test("Login bei Sperre: ohne TOTP kein Code-Feld; Passwort oder Code falsch führt zurück zur Passworteingabe", async () => {
  const mk = async (resp: (b: any) => any) => {
    const w = new Window({ url: "http://127.0.0.1/login", settings: { enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true } as any });
    const html = (await Bun.file(join(WEB, "login.html")).text()).replace(/<script[^>]*><\/script>/g, "").replace(/<link[^>]*>/g, "");
    w.document.write(html);
    w.localStorage.setItem("herdr-lang", "de");
    (w as any).fetch = (p: string, o: any) => p === "/api/auth/login" ? Promise.resolve(resp(JSON.parse(o.body))) : Promise.resolve({ ok: true, json: async () => ({}) });
    (w as any).location.replace = () => {};
    for (const f of ["lang-en.js", "i18n.js", "login.js"]) (w as any).eval(await Bun.file(join(WEB, f)).text());
    return w;
  };
  const r = (status: number, j: any) => ({ ok: status < 300, status, json: async () => j });
  // Ohne TOTP: Meldung, Passwortformular bleibt
  let w = await mk(() => r(429, { error: "Zu viele Fehlversuche, bitte in 15 Minuten noch einmal", totp: false }));
  let d = w.document;
  (d.getElementById("pw") as any).value = "pw 1234567";
  d.getElementById("pwForm")!.dispatchEvent(new w.Event("submit", { cancelable: true }));
  await tick(20);
  expect((d.getElementById("codeForm") as any).hidden).toBe(true);
  expect((d.getElementById("pwForm") as any).hidden).toBe(false);
  await w.happyDOM.abort(); w.close();
  // Mit TOTP: Code-Feld, falsche Kombination führt zurück, Passwort neu eintippen
  w = await mk(b => b.code ? r(401, { error: "Passwort oder Code stimmt nicht" }) : r(429, { error: "Zu viele Fehlversuche", totp: true }));
  d = w.document;
  (d.getElementById("pw") as any).value = "vertippt 123";
  d.getElementById("pwForm")!.dispatchEvent(new w.Event("submit", { cancelable: true }));
  await tick(20);
  expect((d.getElementById("codeForm") as any).hidden).toBe(false);
  (d.getElementById("code") as any).value = "123456";
  d.getElementById("codeForm")!.dispatchEvent(new w.Event("submit", { cancelable: true }));
  await tick(20);
  expect((d.getElementById("pwForm") as any).hidden).toBe(false);
  expect((d.getElementById("codeForm") as any).hidden).toBe(true);
  expect(d.getElementById("err")!.textContent).toBe("Passwort oder Code stimmt nicht");
  await w.happyDOM.abort(); w.close();
});

test("Git ohne Repository: Hinweis nennt den festen Ordner des Agents, nicht den Ordner des laufenden Befehls", async () => {
  const G = GIT as any, wasRepo = G.repo, a2 = STATE.agents[1] as any, was = { cwd: a2.cwd, home: a2.home };
  G.repo = false; a2.home = "/home/alex/src/idlegame"; a2.cwd = "/tmp/build-xyz";
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(60);
    (d.querySelector('[data-view="changes"]') as any).click();
    await tick(80);
    const t = d.querySelector(".gitcard")!.textContent!;
    expect(t).toContain("idlegame");
    expect(t).not.toContain("build-xyz");
    await w.happyDOM.abort(); w.close();
  } finally { G.repo = wasRepo; a2.cwd = was.cwd; a2.home = was.home; }
});

test("App-Icons: die Seite zeichnet sie, wenn keine passenden gespeichert sind, und schickt sie dem Server", async () => {
  // Gespeicherte Icons passen: nichts zeichnen, nichts schicken
  let w = await boot();
  await new Promise(r => setTimeout(r, 150));
  expect(calls.some(c => c.p === "/api/app-icon" && c.m === "GET")).toBe(true);
  expect(calls.some(c => c.p === "/api/app-icon" && c.m === "POST")).toBe(false);
  await w.happyDOM.abort(); w.close();
  // Keine passenden Icons: zeichnen (Canvas hier nachgebildet) und schicken
  ICON = { letter: "M", v: "" };
  try {
    calls.length = 0;
    w = await boot();
    const drawn: any[] = [];
    (w as any).HTMLCanvasElement.prototype.getContext = function () {
      const c = this; return { fillRect() {}, fillText(t: string) { drawn.push({ t, size: c.width }); }, set fillStyle(_v: any) {}, set font(_v: any) {}, set textAlign(_v: any) {}, set textBaseline(_v: any) {} };
    };
    (w as any).HTMLCanvasElement.prototype.toDataURL = function () { return "data:image/png;base64,UE5H" + this.width; };
    // Name speichern löst den Abgleich erneut aus
    (w.document.querySelector('[data-tab="settings"]') as any).click();
    await new Promise(r => setTimeout(r, 50));
    (w.document.getElementById("sName") as any).value = "Meine Agents";
    (w.document.querySelector("[data-name-save]") as any).click();
    for (let i = 0; i < 50 && !calls.some(c => c.p === "/api/app-icon" && c.m === "POST"); i++) await new Promise(r => setTimeout(r, 20));
    const post = calls.find(c => c.p === "/api/app-icon" && c.m === "POST");
    expect(post?.body).toEqual({ letter: "M", png192: "UE5H192", png512: "UE5H512" });
    expect(drawn).toEqual([{ t: "M", size: 192 }, { t: "M", size: 512 }]);
    await w.happyDOM.abort(); w.close();
  } finally { ICON = { letter: "W", v: "vorhanden" }; }
});

// Die App kennt nur Projekte und Agents; Spaces legt der Server im Hintergrund an (einer je Projekt)
test("Projekte statt Spaces: Übersicht je Ordner, Projekt beenden, Start ohne Space-Auswahl, nirgends das Wort Space", async () => {
  const w = await boot(); const d = w.document;
  await new Promise(r => setTimeout(r, 100));
  const noSpace = () => expect(d.body.textContent!.toLowerCase()).not.toMatch(/\bspaces?\b/);
  expect(d.querySelector('[data-tab="spaces"]')).toBeNull();
  (d.querySelector('#listSeg [data-tab="projects"]') as any).click();
  await new Promise(r => setTimeout(r, 30));
  const names = [...d.querySelectorAll("[data-project] .nm")].map((x: any) => x.textContent).sort();
  expect(names).toEqual(["ideen", "idlegame", "smarthome"]);
  noSpace();
  (d.querySelector('[data-project="/home/alex/src/smarthome"]') as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(d.querySelector("h2.space-h")!.textContent).toBe("smarthome");
  expect(d.querySelector('[data-agent="w1:p1"]')).not.toBeNull();
  expect(d.querySelector('[data-agent="w1:p2"]')).toBeNull();
  noSpace();
  // Projekt beenden: mit Rückfrage, dann an den Server
  calls.length = 0;
  (d.querySelector("[data-close-project]") as any).click();
  expect(d.querySelector("#sheetHost h2")!.textContent).toContain("smarthome");
  ([...d.querySelectorAll("#sheetHost [data-act]")].find((x: any) => x.textContent === "Projekt beenden") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/projects/close")?.body).toEqual({ dir: "/home/alex/src/smarthome" });
  // Neuer Agent: keine Space-Auswahl, nichts zu Spaces an den Server
  (d.querySelector("[data-new]") as any).click();
  await new Promise(r => setTimeout(r, 100));
  expect(d.getElementById("nws")).toBeNull();
  noSpace();
  calls.length = 0;
  (d.querySelector("[data-start]") as any).click();
  await new Promise(r => setTimeout(r, 100));
  const post = calls.find(c => c.m === "POST" && c.p === "/api/agents")!;
  expect(post.body.ws).toBeUndefined();
  expect(post.body.newSpace).toBeUndefined();
  await w.happyDOM.abort(); w.close();
});

// Kanal Releases: Version und Release-Notizen statt Commits und CI; Kanal umschaltbar
test("Update: Kanal Releases zeigt Version und Notizen, Entwicklung die Commits", async () => {
  const was = UPD;
  UPD = { ...UPD, channel: "release", available: true, blocker: null, behind: 3, version: "v1.0.0", newer: false, ci: "ok",
    release: { tag: "v1.1.0", sha: "b".repeat(40), name: "v1.1.0", notes: "## Neu\n- **Projekte** statt Spaces", url: "https://github.com/x/y/releases/tag/v1.1.0", at: Date.parse("2026-12-04T12:00:00Z") } };
  try {
    let w = await openSettings(); let d = w.document;
    const g = d.getElementById("updGroup")!;
    expect(g.textContent).toContain("v1.1.0");
    expect(g.textContent).toContain("Projekte");
    expect(g.querySelector("strong")!.textContent).toBe("Projekte");
    expect(g.textContent).toContain("v1.0.0");
    expect(g.textContent).not.toContain("laufen noch");
    expect(g.querySelector(".updlist")).toBeNull();
    expect(g.querySelector('a[href="https://github.com/x/y/releases/tag/v1.1.0"]')).not.toBeNull();
    expect((g.querySelector("[data-upd-apply]") as any).disabled).toBe(false);
    expect(g.querySelector("[data-upd-channel]")).toBeNull();
    await w.happyDOM.abort(); w.close();
    // Laufender Stand ist neuer als der Release: kein Knopf, Hinweis
    UPD = { ...UPD, available: false, behind: 0, newer: true, version: null, blocker: "Dieser Stand ist neuer als der letzte Release (v1.1.0)" };
    w = await openSettings(); d = w.document;
    expect(d.querySelector("[data-upd-apply]")).toBeNull();
    expect(d.getElementById("updGroup")!.textContent).toContain("neuer als der letzte Release");
    await w.happyDOM.abort(); w.close();
    // Ordner folgt nicht main: Hinweis ohne Kanalbezeichnung
    UPD = { ...was, channel: "dev", note: "Releases gibt es nur auf main, dieser Ordner folgt docker" };
    w = await openSettings(); d = w.document;
    expect(d.querySelector("[data-upd-channel]")).toBeNull();
    expect(d.getElementById("updGroup")!.textContent).toContain("dieser Ordner folgt docker");
    expect(d.getElementById("updGroup")!.textContent).not.toContain("Kanal");
    expect(d.querySelector(".updlist")).not.toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { UPD = was; }
});

// Am Handy zoomt die App nicht: Viewport fest, Safari-Gesten (Pinch) gesperrt; App und Anmeldeseite
test("Kein Zoom am Handy: Viewport fest und Pinch-Geste von Safari gesperrt", async () => {
  const { readFileSync } = await import("fs");
  for (const f of ["web/index.html", "web/login.html"]) {
    const vp = /<meta name="viewport" content="([^"]+)"/.exec(readFileSync(f, "utf8"))![1];
    expect(vp).toContain("maximum-scale=1");
    expect(vp).toContain("user-scalable=no");
  }
  expect(readFileSync("web/login.js", "utf8")).toContain("gesturestart");
  const w = await boot();
  for (const type of ["gesturestart", "gesturechange"]) {
    const e = new w.Event(type, { cancelable: true, bubbles: true });
    w.document.body.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
  }
  await w.happyDOM.abort(); w.close();
});

// Jede Nachricht zeigt ihre Zeit: deine und die des Agents; von heute nur die Uhrzeit, ältere mit Datum
test("Chat: Nachrichten zeigen ihre Zeit, ältere mit Datum, ohne Zeit nichts", async () => {
  const today = new Date(); today.setHours(9, 5, 0, 0);
  const old = new Date(2026, 10, 30, 18, 42);
  quickFeed = [{ t: "user", v: "Hallo", at: today.getTime() }, { t: "text", v: "Antwort", at: today.getTime() + 60_000 }, { t: "user", v: "alt", at: old.getTime() }, { t: "text", v: "ohne Zeit" }];
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const users = [...d.querySelectorAll(".feed .msg-user")] as any[];
    const texts = [...d.querySelectorAll(".feed .msg-text")] as any[];
    expect(users[0].querySelector(".msgtime").textContent).toBe("09:05");
    expect(texts[0].querySelector(".msgtime").textContent).toBe("09:06");
    expect(users[1].querySelector(".msgtime").textContent).toMatch(/30.*11.*18:42|11.*30.*18:42/);
    expect(texts[1].querySelector(".msgtime")).toBeNull();
    // Die Zeit ist nicht Teil des Texts, den man zitiert
    (texts[0].querySelector("[data-quote]") as any).click();
    expect((d.getElementById("msg") as any).value).toBe("> Antwort\n\n");
    await w.happyDOM.abort(); w.close();
  } finally { quickFeed = null as any; }
});

// PR testen: Bereich, Banner, Bestätigungen (Spec Abschnitt 10)
const PRS = [
  { number: 26, title: "KI-Standardmodelle", author: "essendyx", sha: "a".repeat(40), fork: false, ci: "ok", foreign: false, tooOld: false, updatedAt: "2026-12-04T10:00:00Z" },
  { number: 27, title: "Rotes Experiment", author: "essendyx", sha: "b".repeat(40), fork: false, ci: "fail", foreign: false, tooOld: false, updatedAt: "2026-12-04T10:00:00Z" },
  { number: 28, title: "Fremder Beitrag", author: "fremd", sha: "c".repeat(40), fork: true, ci: "ok", foreign: true, tooOld: false, updatedAt: "2026-12-04T10:00:00Z" },
  { number: 29, title: "Alter Zweig", author: "essendyx", sha: "d".repeat(40), fork: false, ci: "ok", foreign: false, tooOld: true, updatedAt: "2026-12-04T10:00:00Z" },
];
async function withPr(upd: any, prt: any, fn: (w: any) => Promise<void>, lang = "de") {
  const wu = UPD, wp = PRT, wl = LANG;
  UPD = { ...UPD, ...upd }; PRT = prt; LANG = lang;
  try { const w = await openSettings(); await tick(80); try { await fn(w); } finally { await w.happyDOM.abort(); w.close(); } }
  finally { UPD = wu; PRT = wp; LANG = wl; }
}
const PRODUCTION = { state: "production", lock: null, pr: null, channel: "release" };

test("PR testen: ohne Berechtigung kein Bereich und kein Banner, keine Kanalwahl", async () => {
  await withPr(PRODUCTION, { allowed: false }, async w => {
    const d = w.document;
    expect(d.getElementById("prWrap")!.textContent).toBe("");
    expect(d.getElementById("prBanner")!.hidden).toBe(true);
    expect(d.querySelector("[data-upd-channel]")).toBeNull();
  });
});

test("PR testen: zwei und mehr PRs, rote Tests, fremder Code und zu alter Zweig sind gesperrt oder gekennzeichnet", async () => {
  await withPr(PRODUCTION, { allowed: true, guard: true, lock: null, state: {}, prs: PRS }, async w => {
    const g = w.document.getElementById("prWrap")!;
    const rows = [...g.querySelectorAll("[data-pr-row]")] as any[];
    expect(rows.length).toBe(4);
    const btn = (n: number) => g.querySelector('[data-pr-switch="' + n + '"]') as any;
    expect(btn(26).disabled).toBe(false);
    expect(btn(27).disabled).toBe(true);
    expect(rows[2].textContent).toContain("Fremder Code: läuft mit deinen Anmeldungen (Claude, GitHub, Telegram …)");
    expect(btn(28).disabled).toBe(false);
    expect(btn(29).disabled).toBe(true);
    expect(rows[3].textContent).toContain("Zu alt zum Testen, erst auf main aktualisieren");
    expect(rows[0].textContent).not.toContain("Fremder Code");
  });
});

test("PR testen: Tipp auf Testen fragt nach und schickt number und sha", async () => {
  await withPr(PRODUCTION, { allowed: true, guard: true, lock: null, state: {}, prs: PRS }, async w => {
    const d = w.document;
    calls.length = 0;
    (d.querySelector('[data-pr-switch="26"]') as any).click();
    await tick(30);
    expect(d.getElementById("sheetHost")!.textContent).toContain("App startet mit PR #26 neu. Deine Daten werden vorher gesichert.");
    expect(calls.some(c => c.p === "/api/prtest/switch")).toBe(false);
    ([...d.querySelectorAll("#sheetHost [data-act]")].find((b: any) => b.textContent === "Testen") as any).click();
    await tick(60);
    const c = calls.find(c => c.p === "/api/prtest/switch");
    expect(c.m).toBe("POST");
    expect(c.body).toEqual({ number: 26, sha: "a".repeat(40) });
  });
});

test("PR testen: Wächter fehlt, Hinweis statt freier Knöpfe; Sperre, Hinweis statt Liste", async () => {
  await withPr(PRODUCTION, { allowed: true, guard: false, lock: null, state: {}, prs: PRS }, async w => {
    const g = w.document.getElementById("prWrap")!;
    expect(g.textContent).toContain("Der Wächter ist nicht eingerichtet. install-legacy.sh erneut ausführen.");
    expect((g.querySelector('[data-pr-switch="26"]') as any).disabled).toBe(true);
  });
  const LOCK = "Die App läuft aus einem Entwicklungsordner. install-legacy.sh erneut ausführen, dann bekommt sie einen eigenen Ordner.";
  await withPr({ ...PRODUCTION, lock: LOCK }, { allowed: true, guard: true, lock: LOCK, state: {}, prs: PRS }, async w => {
    const g = w.document.getElementById("prWrap")!;
    expect(g.textContent).toContain(LOCK);
    expect(g.querySelector("[data-pr-row]")).toBeNull();
  });
});

test("PR testen: Banner im Zustand PR-Test, Tipp öffnet den Bereich, Zurück fragt nach Daten", async () => {
  const U = { state: "prtest", pr: { number: 26, title: "KI-Standardmodelle", state: "open" }, available: false, behind: 0, blocker: null };
  await withPr(U, { allowed: true, guard: true, lock: null, state: {}, prs: PRS }, async w => {
    const d = w.document;
    const b = d.getElementById("prBanner") as any;
    expect(b.hidden).toBe(false);
    expect(b.textContent).toContain("Testversion: PR #26 KI-Standardmodelle");
    (d.querySelector('.tabbar [data-tab="agents"]') as any)?.click();
    await tick(30);
    expect(d.querySelector(".set")).toBeNull();
    b.click();
    await tick(50);
    expect(d.querySelector("#prWrap [data-pr-leave]")).not.toBeNull();
    expect(d.getElementById("app")!.classList.contains("has-prbanner")).toBe(true);
    expect(d.querySelector(".set")).not.toBeNull();
    calls.length = 0;
    (d.querySelector("[data-pr-leave]") as any).click();
    await tick(30);
    expect(d.getElementById("sheetHost")!.textContent).toContain("Daten von vor dem Test zurückspielen? Änderungen aus der Testphase (neue Aufträge, Einstellungen) gehen dann verloren.");
    const labels = [...d.querySelectorAll("#sheetHost [data-act]")].map((x: any) => x.textContent);
    expect(labels).toEqual(["Zurückspielen", "Behalten", "Abbrechen"]);
    ([...d.querySelectorAll("#sheetHost [data-act]")][0] as any).click();
    await tick(60);
    expect(calls.find(c => c.p === "/api/prtest/leave")!.body).toEqual({ restore: true });
  });
});

test("PR testen: Banner bei unbekanntem Zustand, geschlossenem und gemergtem PR", async () => {
  await withPr({ state: "unknown", pr: null, branch: "feature/x", current: "abcdef1234", note: "Der App-Ordner steht auf feature/x, Updates gibt es nur auf main", blocker: "Noch kein Release veröffentlicht" }, { allowed: true, guard: true, lock: null, state: {}, prs: [] }, async w => {
    const d = w.document;
    expect((d.getElementById("prBanner") as any).textContent).toContain("App-Ordner nicht auf Production");
    const t = d.getElementById("updGroup")!.textContent!;
    expect(t).toContain("Der App-Ordner steht auf feature/x, Updates gibt es nur auf main");
    expect(t).not.toContain("Noch kein Release veröffentlicht");
    expect(d.querySelector("[data-pr-leave]")).not.toBeNull();
  });
  await withPr({ state: "unknown", pr: null, branch: "feature/x", current: "abcdef1234", note: "x", blocker: null }, { allowed: true, guard: true, lock: null, state: {}, prs: [] }, async w => {
    expect(w.document.getElementById("updGroup")!.textContent).toContain("The app folder is on feature/x, updates only exist on main");
  }, "en");
  for (const [st, txt] of [["closed", "PR #26 ist geschlossen"], ["merged", "PR #26 ist gemergt"]]) {
    await withPr({ state: "prtest", pr: { number: 26, title: "T", state: st }, available: false, blocker: null }, { allowed: true, guard: true, lock: null, state: {}, prs: [] }, async w => {
      expect((w.document.getElementById("prBanner") as any).textContent).toContain(txt);
    });
  }
});

test("PR testen: Update für neuen PR-Stand läuft über Jetzt aktualisieren", async () => {
  await withPr({ state: "prtest", pr: { number: 26, title: "T", state: "open" }, available: true, behind: 3, blocker: null, release: null }, { allowed: true, guard: true, lock: null, state: {}, prs: PRS }, async w => {
    const g = w.document.getElementById("updGroup")!;
    expect(g.textContent).toContain("Update für PR #26");
    calls.length = 0;
    (g.querySelector("[data-upd-apply]") as any).click();
    await tick(50);
    expect(calls.some(c => c.p === "/api/update/apply")).toBe(true);
  });
});

test("Update fehlgeschlagen: Ausblenden schickt dismiss", async () => {
  await withPr({ ...PRODUCTION, failed: "PR #26 ließ sich nicht starten, zurück auf Production. Grund: x Code nicht zurückgesetzt, bitte von Hand." }, { allowed: false }, async w => {
    const d = w.document;
    const row = d.querySelector("#updGroup .updfail") as any;
    expect(row.textContent).toContain("Update fehlgeschlagen");
    calls.length = 0;
    (row.querySelector("[data-upd-dismiss]") as any).click();
    await tick(50);
    expect(calls.some(c => c.p === "/api/update/failed/dismiss" && c.m === "POST")).toBe(true);
    expect(d.querySelector("#updGroup .updfail")).toBeNull();
  });
});

test("PR testen: Banner reserviert Platz (Klasse am App-Element), Zurück auch ohne Berechtigung", async () => {
  await withPr({ ...PRODUCTION }, { allowed: false }, async w => {
    expect(w.document.getElementById("app")!.classList.contains("has-prbanner")).toBe(false);
  });
  await withPr({ state: "prtest", pr: { number: 26, title: "T", state: "open" }, available: false, blocker: null }, { allowed: false }, async w => {
    const d = w.document;
    expect(d.getElementById("app")!.classList.contains("has-prbanner")).toBe(true);
    expect(d.querySelector("#prWrap [data-pr-row]")).toBeNull();
    calls.length = 0;
    (d.querySelector("[data-pr-leave]") as any).click();
    await tick(30);
    ([...d.querySelectorAll("#sheetHost [data-act]")][1] as any).click();
    await tick(60);
    expect(calls.find(c => c.p === "/api/prtest/leave")!.body).toEqual({ restore: false });
  });
});

test("PR testen: nach dem ersten Laden meldet die Oberfläche einmal alive, nur im Zustand PR-Test", async () => {
  const wu = UPD;
  try {
    for (const [upd, want] of [[{ boot: "b1", state: "prtest", pr: { number: 26, title: "T", state: "open" }, available: false, blocker: null }, 1], [{ ...PRODUCTION, boot: "b1" }, 0], [{ boot: "b1", state: undefined, pr: null }, 0]] as const) {
      UPD = { ...wu, ...upd };
      calls.length = 0;
      const w = await boot();
      await tick(120);
      // eine weitere Update-Nachricht (z. B. Prüfung nach 20 s) meldet nicht noch einmal
      FakeWS.last!.push({ type: "update", data: UPD });
      FakeWS.last!.push({ type: "state", data: STATE });
      await tick(60);
      const alive = calls.filter(c => c.p === "/api/prtest/alive");
      expect(alive.length).toBe(want);
      if (want) { expect(alive[0].m).toBe("POST"); expect(alive[0].body).toEqual({ boot: "b1" }); }
      await w.happyDOM.abort(); w.close();
    }
  } finally { UPD = wu; }
});

test("PR testen: ein schon offener Tab meldet nach dem Neustart in den PR kein alive (andere Startkennung)", async () => {
  const wu = UPD;
  try {
    UPD = { ...wu, ...PRODUCTION, boot: "alt" };
    calls.length = 0;
    const w = await boot();
    await tick(120);
    // Neustart: der neue Prozess meldet prtest mit neuer Startkennung, die alte Seite hört es per WebSocket
    UPD = { ...wu, boot: "neu", state: "prtest", pr: { number: 26, title: "T", state: "open" }, available: false, blocker: null };
    FakeWS.last!.push({ type: "update", data: UPD });
    FakeWS.last!.push({ type: "state", data: STATE });
    await tick(120);
    expect(calls.filter(c => c.p === "/api/prtest/alive").length).toBe(0);
    await w.happyDOM.abort(); w.close();
  } finally { UPD = wu; }
});
