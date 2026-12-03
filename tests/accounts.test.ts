import { test, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync, existsSync, symlinkSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { Accounts, AccountError, parseLogin, stripAnsi } from "../server/accounts.ts";

// Gefälschte CLIs, die die echten Ausgaben nachstellen (aufgenommen mit Claude Code 2.1.336, Codex 0.168.0, gh 2.106.0).
// Angemeldet ist, wer eine Markerdatei im Heimatordner hat; "approve" im Heimatordner bestätigt die Anmeldung im Browser.
let T: string, H: string, BIN: string, acc: Accounts;
const ESC = "\x1b";
function fake(name: string, body: string) {
  writeFileSync(join(BIN, name), "#!/bin/sh\n" + body);
  chmodSync(join(BIN, name), 0o755);
}
const wait = async (f: () => boolean, ms = 4000) => { for (let i = 0; i < ms / 20 && !f(); i++) await Bun.sleep(20); return f(); };

beforeEach(() => {
  T = mkdtempSync(join(tmpdir(), "acc-")); H = join(T, "home"); BIN = join(T, "bin");
  mkdirSync(H); mkdirSync(BIN);
  // Nur die gefälschten CLIs und die Grundwerkzeuge im PATH, damit echte claude, codex oder gh nicht mitspielen
  for (const t of ["touch", "mkdir", "sleep"]) symlinkSync(Bun.which(t)!, join(BIN, t));
  fake("claude", `
if [ "$1 $2" = "auth status" ]; then
  if [ -f "$HOME/.in-claude" ]; then echo '{"loggedIn":true,"authMethod":"claude.ai","email":"alex@example.com","subscriptionType":"max"}'; exit 0; fi
  echo '{"loggedIn":false,"authMethod":"none"}'; exit 1
fi
if [ "$1 $2" = "auth login" ]; then
  echo "Opening browser to sign in…"; echo "If the browser didn't open, visit:"
  echo "https://claude.ai/oauth/authorize?code=true&state=abc"
  printf "Paste code here if prompted > "
  read c
  if [ "$c" = "good-code#state" ]; then touch "$HOME/.in-claude"; echo "Login successful."; exit 0; fi
  echo "OAuth error: Invalid code" >&2; exit 1
fi
exit 2`);
  fake("codex", `
while [ "$1" = "-c" ]; do shift 2; done
if [ "$1 $2" = "login status" ]; then
  if [ -f "$HOME/.codex/auth.json" ]; then echo "Logged in using ChatGPT"; exit 0; fi
  echo "Not logged in"; exit 1
fi
if [ "$1 $2" = "login --device-auth" ]; then
  printf '\\nWelcome to Codex [v${ESC}[90m0.168.0${ESC}[0m]\\n\\n1. Open this link in your browser and sign in to your account\\n   ${ESC}[94mhttps://auth.openai.com/codex/device${ESC}[0m\\n\\n2. Enter this one-time code ${ESC}[90m(expires in 15 minutes)${ESC}[0m\\n   ${ESC}[94mHPIL-UOYJZ${ESC}[0m\\n'
  while [ ! -f "$HOME/approve" ]; do sleep 0.05; done
  mkdir -p "$HOME/.codex"
  # id_token mit {"email":"alex@example.com"} als Nutzlast
  echo '{"tokens":{"id_token":"eyJhbGciOiJub25lIn0.eyJlbWFpbCI6ImFsZXhAZXhhbXBsZS5jb20ifQ.x"}}' > "$HOME/.codex/auth.json"
  echo "Successfully logged in"; exit 0
fi
exit 2`);
  fake("gh", `
if [ "$1 $2" = "auth status" ]; then
  if [ -f "$HOME/.in-gh" ]; then printf 'github.com\\n  \\342\\234\\223 Logged in to github.com account alexdev (keyring)\\n'; exit 0; fi
  echo "You are not logged into any GitHub hosts. To log in, run: gh auth login" >&2; exit 1
fi
if [ "$1 $2" = "auth login" ]; then
  echo "! Failed to copy one-time code to clipboard" >&2
  echo "! First copy your one-time code: A60B-F1F6" >&2
  echo "Open this URL to continue in your web browser: https://github.com/login/device" >&2
  while [ ! -f "$HOME/approve" ]; do sleep 0.05; done
  touch "$HOME/.in-gh"; echo "✓ Authentication complete." >&2; exit 0
fi
exit 2`);
  acc = new Accounts({ env: { PATH: BIN, HOME: H }, home: H });
});
afterEach(() => { acc.cancelAll(); rmSync(T, { recursive: true, force: true }); });

test("Codes und Adressen aus den echten Ausgaben", () => {
  expect(parseLogin("codex", stripAnsi(`1. Open this link\n   ${ESC}[94mhttps://auth.openai.com/codex/device${ESC}[0m\n2. Enter this one-time code ${ESC}[90m(expires in 15 minutes)${ESC}[0m\n   ${ESC}[94mHPIL-UOYJZ${ESC}[0m`)))
    .toEqual({ url: "https://auth.openai.com/codex/device", code: "HPIL-UOYJZ" });
  expect(parseLogin("gh", "! First copy your one-time code: A60B-F1F6\nOpen this URL to continue in your web browser: https://github.com/login/device"))
    .toEqual({ url: "https://github.com/login/device", code: "A60B-F1F6" });
  expect(parseLogin("claude", "If the browser didn't open, visit:\nhttps://claude.ai/oauth/authorize?code=true&x=1\nPaste code here if prompted > "))
    .toEqual({ url: "https://claude.ai/oauth/authorize?code=true&x=1", code: null });
  // Nur bekannte Anmeldeseiten, nichts anderes aus der Ausgabe
  expect(parseLogin("gh", "see https://evil.example/login/device code: A60B-F1F6").url).toBeNull();
});

test("Stand: nicht angemeldet, nicht installiert", async () => {
  expect(await acc.status("claude")).toEqual({ provider: "claude", installed: true, loggedIn: false, account: null });
  expect(await acc.status("codex")).toEqual({ provider: "codex", installed: true, loggedIn: false, account: null });
  expect(await acc.status("gh")).toEqual({ provider: "gh", installed: true, loggedIn: false, account: null });
  rmSync(join(BIN, "gh"));
  expect(await acc.status("gh")).toEqual({ provider: "gh", installed: false, loggedIn: false, account: null });
  await expect(acc.start("gh")).rejects.toBeInstanceOf(AccountError);
});

test("Stand: angemeldet, mit Konto", async () => {
  writeFileSync(join(H, ".in-claude"), ""); writeFileSync(join(H, ".in-gh"), "");
  mkdirSync(join(H, ".codex")); writeFileSync(join(H, ".codex/auth.json"), '{"tokens":{"id_token":"eyJhbGciOiJub25lIn0.eyJlbWFpbCI6ImFsZXhAZXhhbXBsZS5jb20ifQ.x"}}');
  expect(await acc.status("claude")).toMatchObject({ loggedIn: true, account: "alex@example.com" });
  expect(await acc.status("codex")).toMatchObject({ loggedIn: true, account: "alex@example.com" });
  expect(await acc.status("gh")).toMatchObject({ loggedIn: true, account: "alexdev" });
});

test("Codex: Code anzeigen, nach Bestätigung angemeldet", async () => {
  await acc.start("codex");
  expect(await wait(() => acc.view("codex")?.state === "waiting")).toBe(true);
  expect(acc.view("codex")).toMatchObject({ url: "https://auth.openai.com/codex/device", code: "HPIL-UOYJZ", needsCode: false });
  writeFileSync(join(H, "approve"), "");
  expect(await wait(() => acc.view("codex")?.state === "done")).toBe(true);
  expect(acc.view("codex")!.account).toBe("alex@example.com");
});

test("GitHub: Code aus stderr, nach Bestätigung angemeldet", async () => {
  await acc.start("gh");
  expect(await wait(() => acc.view("gh")?.state === "waiting")).toBe(true);
  expect(acc.view("gh")).toMatchObject({ url: "https://github.com/login/device", code: "A60B-F1F6" });
  writeFileSync(join(H, "approve"), "");
  expect(await wait(() => acc.view("gh")?.state === "done")).toBe(true);
  expect(acc.view("gh")!.account).toBe("alexdev");
});

test("Claude: Code einfügen; falscher Code scheitert mit Meldung, neuer Versuch klappt", async () => {
  await acc.start("claude");
  expect(await wait(() => acc.view("claude")?.state === "waiting")).toBe(true);
  expect(acc.view("claude")).toMatchObject({ url: "https://claude.ai/oauth/authorize?code=true&state=abc", needsCode: true, code: null });
  await acc.submitCode("claude", "falsch");
  expect(await wait(() => acc.view("claude")?.state === "failed")).toBe(true);
  expect(acc.view("claude")!.error).toContain("Invalid code");
  await acc.start("claude");
  expect(await wait(() => acc.view("claude")?.state === "waiting")).toBe(true);
  await acc.submitCode("claude", "  good-code#state \n");
  expect(await wait(() => acc.view("claude")?.state === "done")).toBe(true);
  expect(acc.view("claude")!.account).toBe("alex@example.com");
});

test("Code mit Zeilenumbruch oder Steuerzeichen wird abgelehnt, nichts geht an die CLI", async () => {
  await acc.start("claude");
  await wait(() => acc.view("claude")?.state === "waiting");
  await expect(acc.submitCode("claude", "good-code#state\nrm -rf /")).rejects.toBeInstanceOf(AccountError);
  await expect(acc.submitCode("claude", "a\x1bb")).rejects.toBeInstanceOf(AccountError);
  await expect(acc.submitCode("claude", "")).rejects.toBeInstanceOf(AccountError);
  expect(acc.view("claude")!.state).toBe("waiting");
  // Codex braucht keinen Code
  await acc.start("codex");
  await wait(() => acc.view("codex")?.state === "waiting");
  await expect(acc.submitCode("codex", "x")).rejects.toBeInstanceOf(AccountError);
});

test("Abbrechen beendet den Vorgang, ein neuer Start ersetzt den alten", async () => {
  await acc.start("codex");
  await wait(() => acc.view("codex")?.state === "waiting");
  const first = acc.view("codex")!.startedAt;
  await Bun.sleep(5);
  await acc.start("codex");
  await wait(() => acc.view("codex")?.state === "waiting");
  expect(acc.view("codex")!.startedAt).toBeGreaterThan(first);
  acc.cancel("codex");
  expect(acc.view("codex")!.state).toBe("cancelled");
  writeFileSync(join(H, "approve"), "");
  await Bun.sleep(300);
  expect(acc.view("codex")!.state).toBe("cancelled");
  expect(existsSync(join(H, ".codex/auth.json"))).toBe(false);
});

test("Zeitablauf: wartender Vorgang endet mit Meldung", async () => {
  const short = new Accounts({ env: { PATH: BIN, HOME: H }, home: H, timeoutMs: 300 });
  await short.start("gh");
  expect(await wait(() => short.view("gh")?.state === "failed")).toBe(true);
  expect(short.view("gh")!.error).toContain("abgelaufen");
});
