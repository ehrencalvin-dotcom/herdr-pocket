// Eigene Anmeldung von der Kommandozeile verwalten (auf dem Server, als der Benutzer des Dienstes):
//   bun server/authcli.ts passwort       neues Passwort setzen (fragt nach, oder eine Zeile von stdin)
//   bun server/authcli.ts zweiter-faktor-weg   Authenticator-App und alle Passkeys entfernen (Notfall)
//   bun server/authcli.ts abmelden       alle Geräte abmelden
import { readFileSync, writeFileSync, renameSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import { LocalAuth } from "./localauth.ts";

const dir = process.env.HERDR_APP_STATE || join(homedir(), ".config", "herdr-app");
const cmd = process.argv[2] || "";

async function readPassword(): Promise<string> {
  if (!process.stdin.isTTY) return (await new Response(Bun.stdin.stream()).text()).split("\n")[0];
  const ask = (q: string) => { process.stdout.write(q); Bun.spawnSync(["stty", "-echo"], { stdin: "inherit" }); const l = (prompt("") || ""); Bun.spawnSync(["stty", "echo"], { stdin: "inherit" }); process.stdout.write("\n"); return l; };
  const a = ask("Neues Passwort (mindestens 10 Zeichen): "), b = ask("Noch einmal: ");
  if (a !== b) { console.error("Die beiden Eingaben stimmen nicht überein."); process.exit(1); }
  return a;
}

if (cmd === "passwort") {
  try { await new LocalAuth(dir, "").setPassword(await readPassword()); console.log("Passwort gesetzt."); }
  catch (e: any) { console.error(e.message); process.exit(1); }
} else if (cmd === "zweiter-faktor-weg") {
  const p = join(dir, "auth.json");
  const s = JSON.parse(readFileSync(p, "utf8"));
  delete s.totp; s.passkeys = [];
  writeFileSync(p + ".tmp", JSON.stringify(s), { mode: 0o600 }); renameSync(p + ".tmp", p);
  console.log("Authenticator-App und Passkeys entfernt. Anmelden geht jetzt nur mit dem Passwort; bitte in der App neu einrichten.");
} else if (cmd === "abmelden") {
  writeFileSync(join(dir, "auth-sessions.json"), "{}", { mode: 0o600 });
  console.log("Alle Geräte abgemeldet.");
} else {
  console.log("Aufruf: bun server/authcli.ts passwort | zweiter-faktor-weg | abmelden");
  process.exit(cmd ? 1 : 0);
}
