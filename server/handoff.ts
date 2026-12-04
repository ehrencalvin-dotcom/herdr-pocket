// Befehl zum Weitermachen am Rechner: in den Ordner wechseln und die Sitzung des Agents fortsetzen.
// Sitzungs-IDs sind bei allen drei Agents einfache Zeichenfolgen; alles andere gibt keinen Befehl.
const q = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";

export function handoffCommand(kind: string | undefined, cwd: string, sid: string | null | undefined): string | null {
  if (!sid || !/^[A-Za-z0-9_.-]{1,128}$/.test(sid)) return null;
  const run = kind === "codex" ? "codex resume " + sid : kind === "opencode" ? "opencode --session " + sid : kind === "claude" || !kind ? "claude --resume " + sid : null;
  return run && "cd " + q(cwd) + " && " + run;
}
