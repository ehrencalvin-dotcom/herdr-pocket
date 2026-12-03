// Konten der Agents und Werkzeuge im Einrichtungsassistenten: Claude (Abo), Codex (ChatGPT), GitHub.
// Die Anmeldung läuft über die CLI selbst, ohne Terminal: Claude zeigt eine Adresse und erwartet den Code von der
// Anmeldeseite, Codex und GitHub zeigen eine Adresse und einen Einmalcode und warten, bis man ihn bestätigt hat.
// Die App reicht Adresse und Code an die Oberfläche weiter und gibt nur geprüfte Codes an die CLI.
import { readFileSync } from "fs";
import { join } from "path";

export const ACCOUNT_PROVIDERS = ["claude", "codex", "gh"] as const;
export type AccountProvider = typeof ACCOUNT_PROVIDERS[number];
export class AccountError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export interface Account { provider: AccountProvider; installed: boolean; loggedIn: boolean; account: string | null }
export type LoginState = "starting" | "waiting" | "verifying" | "done" | "failed" | "cancelled";
export interface LoginView {
  provider: AccountProvider; state: LoginState; url: string | null; code: string | null; needsCode: boolean;
  error: string | null; account: string | null; startedAt: number;
}

const BIN: Record<AccountProvider, string> = { claude: "claude", codex: "codex", gh: "gh" };
const LOGIN: Record<AccountProvider, string[]> = {
  claude: ["claude", "auth", "login", "--claudeai"],
  codex: ["codex", "login", "--device-auth"],
  gh: ["gh", "auth", "login", "--hostname", "github.com", "--git-protocol", "https", "--web", "--skip-ssh-key"],
};
const STATUS: Record<AccountProvider, string[]> = {
  claude: ["claude", "auth", "status", "--json"],
  codex: ["codex", "login", "status"],
  gh: ["gh", "auth", "status", "--hostname", "github.com"],
};
// Nur diese Anmeldeseiten werden weitergereicht, nie eine beliebige Adresse aus der Ausgabe
const URLS: Record<AccountProvider, RegExp> = {
  claude: /https:\/\/(?:claude\.ai|console\.anthropic\.com|platform\.claude\.com)\/[^\s'"<>]+/,
  codex: /https:\/\/auth\.openai\.com\/[^\s'"<>]+/,
  gh: /https:\/\/github\.com\/login\/device\b/,
};
const CODES: Partial<Record<AccountProvider, RegExp>> = {
  codex: /\b([A-Z0-9]{4,5}-[A-Z0-9]{4,6})\b/,
  gh: /one-time code:\s*([A-Z0-9]{4}-[A-Z0-9]{4})\b/,
};

export function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07|\r/g, "");
}

export function parseLogin(p: AccountProvider, text: string): { url: string | null; code: string | null } {
  const url = text.match(URLS[p])?.[0] ?? null;
  const re = CODES[p];
  return { url, code: re ? text.match(re)?.[1] ?? null : null };
}

// E-Mail aus dem id_token von Codex (JWT, nur die Nutzlast lesen, nicht prüfen: dient nur der Anzeige)
function codexEmail(home: string, env: Record<string, string | undefined>): string | null {
  try {
    const a = JSON.parse(readFileSync(join(env.CODEX_HOME || join(home, ".codex"), "auth.json"), "utf8"));
    const tok = a?.tokens?.id_token;
    if (typeof tok !== "string") return null;
    const pl = JSON.parse(Buffer.from(tok.split(".")[1] || "", "base64url").toString("utf8"));
    const e = pl?.email || pl?.["https://api.openai.com/profile"]?.email;
    return typeof e === "string" ? e : null;
  } catch { return null; }
}

function lastLine(out: string): string {
  // Eingabeaufforderung und Hinweise der CLIs entfernen; stdout und stderr können in derselben Zeile landen
  const clean = stripAnsi(out).replace(/Paste code here if prompted\s*>\s*/gi, "\n");
  const lines = clean.split("\n").map(l => l.trim()).filter(l => l && !/^(Opening browser|If the browser|Open this URL|! First copy|! Failed to copy|No clipboard)/i.test(l) && !/^https?:\/\//.test(l));
  return (lines[lines.length - 1] || "").slice(0, 240);
}

interface Session { view: LoginView; proc: import("bun").Subprocess<"pipe", "pipe", "pipe"> | null; out: string; timer: ReturnType<typeof setTimeout> | null }

export class Accounts {
  private env: Record<string, string>;
  private home: string;
  private timeoutMs: number;
  private sessions = new Map<AccountProvider, Session>();
  constructor(o: { env: Record<string, string | undefined>; home: string; timeoutMs?: number }) {
    // Kein Browser öffnen, keine Farben, keine Rückfragen der CLIs
    this.env = { ...Object.fromEntries(Object.entries(o.env).filter(([, v]) => v !== undefined)) as Record<string, string>, BROWSER: "true", NO_COLOR: "1", GH_PROMPT_DISABLED: "1" };
    this.home = o.home;
    this.timeoutMs = o.timeoutMs ?? 15 * 60_000;
  }

  installed(p: AccountProvider): boolean { return !!Bun.which(BIN[p], { PATH: this.env.PATH }); }

  private async run(cmd: string[], ms = 15_000): Promise<{ code: number; out: string }> {
    try {
      const proc = Bun.spawn(cmd, { env: this.env, cwd: this.home, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
      const t = setTimeout(() => proc.kill(), ms);
      const [o, e] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
      const code = await proc.exited; clearTimeout(t);
      return { code, out: o + e };
    } catch { return { code: 127, out: "" }; }
  }

  async status(p: AccountProvider): Promise<Account> {
    const none: Account = { provider: p, installed: false, loggedIn: false, account: null };
    if (!this.installed(p)) return none;
    const r = await this.run(STATUS[p]);
    const out = stripAnsi(r.out);
    if (p === "claude") {
      let j: any = null;
      try { j = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1)); } catch {}
      const ok = !!j?.loggedIn;
      const who = j?.email || j?.account?.email || j?.organization?.name || j?.orgName || null;
      return { ...none, installed: true, loggedIn: ok, account: ok ? (typeof who === "string" ? who : null) : null };
    }
    if (p === "codex") {
      const ok = r.code === 0 && /logged in/i.test(out) && !/not logged in/i.test(out);
      return { ...none, installed: true, loggedIn: ok, account: ok ? codexEmail(this.home, this.env) : null };
    }
    const ok = r.code === 0;
    const who = out.match(/Logged in to \S+ (?:account|as) ([A-Za-z0-9-]+)/)?.[1] ?? null;
    return { ...none, installed: true, loggedIn: ok, account: ok ? who : null };
  }

  view(p: AccountProvider): LoginView | null { return this.sessions.get(p)?.view ?? null; }

  async start(p: AccountProvider): Promise<LoginView> {
    if (!this.installed(p)) throw new AccountError(404, BIN[p] + " ist nicht installiert");
    this.cancel(p, false);
    const s: Session = { view: { provider: p, state: "starting", url: null, code: null, needsCode: p === "claude", error: null, account: null, startedAt: Date.now() }, proc: null, out: "", timer: null };
    this.sessions.set(p, s);
    const proc = Bun.spawn(LOGIN[p], { env: this.env, cwd: this.home, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
    s.proc = proc;
    const feed = async (stream: ReadableStream<Uint8Array>) => {
      const dec = new TextDecoder();
      for await (const chunk of stream as any) {
        if (this.sessions.get(p) !== s) return;
        s.out = (s.out + dec.decode(chunk, { stream: true })).slice(-20_000);
        const { url, code } = parseLogin(p, stripAnsi(s.out));
        if (url) s.view.url = url;
        if (code) s.view.code = code;
        if (s.view.state === "starting" && s.view.url && (s.view.needsCode || s.view.code)) s.view.state = "waiting";
      }
    };
    void feed(proc.stdout as ReadableStream<Uint8Array>); void feed(proc.stderr as ReadableStream<Uint8Array>);
    s.timer = setTimeout(() => {
      if (this.sessions.get(p) !== s || !["starting", "waiting", "verifying"].includes(s.view.state)) return;
      s.view.state = "failed"; s.view.error = "Anmeldung abgelaufen, bitte neu starten";
      try { proc.kill(); } catch {}
    }, this.timeoutMs);
    void proc.exited.then(async code => {
      if (s.timer) clearTimeout(s.timer);
      if (this.sessions.get(p) !== s || s.view.state === "cancelled" || s.view.state === "failed") return;
      await Bun.sleep(30);   // letzte Ausgabe einsammeln
      if (code === 0) {
        const st = await this.status(p);
        if (st.loggedIn) { s.view.state = "done"; s.view.account = st.account; return; }
      }
      s.view.state = "failed";
      s.view.error = lastLine(s.out) || "Anmeldung ist nicht gelungen";
    });
    return s.view;
  }

  async submitCode(p: AccountProvider, raw: string): Promise<LoginView> {
    const s = this.sessions.get(p);
    if (!s || s.view.state !== "waiting") throw new AccountError(409, "Keine Anmeldung, die auf einen Code wartet");
    if (!s.view.needsCode) throw new AccountError(400, "Diese Anmeldung braucht keinen Code");
    const code = String(raw ?? "").trim();
    // Ein Code aus der Anmeldeseite: eine Zeile, druckbare Zeichen ohne Leerzeichen
    if (!code || code.length > 512 || !/^[\x21-\x7e]+$/.test(code)) throw new AccountError(400, "Der Code sieht nicht richtig aus");
    s.view.state = "verifying";
    const stdin = s.proc!.stdin as any;
    stdin.write(code + "\n"); stdin.flush?.(); stdin.end?.();
    return s.view;
  }

  cancel(p: AccountProvider, mark = true): void {
    const s = this.sessions.get(p);
    if (!s) return;
    if (s.timer) clearTimeout(s.timer);
    if (mark && ["starting", "waiting", "verifying"].includes(s.view.state)) s.view.state = "cancelled";
    if (!mark) this.sessions.delete(p);
    try { s.proc?.kill(); } catch {}
  }

  cancelAll(): void { for (const p of ACCOUNT_PROVIDERS) this.cancel(p, false); }
}
