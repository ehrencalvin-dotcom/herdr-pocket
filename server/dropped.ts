// Nachricht, die ein Plugin-Hook verworfen hat (z. B. cache-tax bei kaltem Cache). Claude Code behält den Text nicht,
// darum merkt sich die App, was sie zuletzt geschickt hat, und bietet "Trotzdem senden" oder "Nicht senden" an.

export type DropView = { title: string; text: string; cost: string | null };

const num = (s: string) => Number(s.replace(/,/g, ""));
const de = (n: number) => n.toLocaleString("de-DE");
const usd = (n: number) => n.toFixed(2).replace(".", ",") + " $";

export function describeDrop(reason: string): DropView {
  const m = /went cold (\S+) ago\. Sending this re-writes up to ([\d,]+) tokens .*?= \$([\d.]+)(?: \(a warm turn would have cost \$([\d.]+)\))?/.exec(reason);
  if (!m) return { title: "Nachricht von einem Plugin angehalten", text: reason, cost: null };
  const hold = /hold the cache for (\S+?)\.?\s/.exec(reason);
  const cost = usd(Number(m[3]));
  const text = "Seit " + m[1] + " keine Antwort mehr, der Zwischenspeicher ist abgelaufen. Senden schreibt bis zu " + de(num(m[2])) + " Tokens neu, etwa " + cost + " zu API-Preisen" +
    (m[4] ? " (warm wären es " + usd(Number(m[4])) + ")" : "") + "." + (hold ? " Danach hält keepwarm den Cache " + hold[1] + " warm." : "");
  return { title: "Cache ist kalt, Nachricht nicht gesendet", text, cost };
}

// Die App-Nachricht gehört zum Verwerfen, wenn sie kurz davor (oder wegen Uhrzeit-Unschärfe kurz danach) raus ging
export function matchSent(sent: { text: string; at: number } | undefined, dropAt: number): string | null {
  if (!sent) return null;
  return sent.at >= dropAt - 120_000 && sent.at <= dropAt + 10_000 ? sent.text : null;
}

export function pruneDismissed(d: Record<string, number>, now = Date.now()): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(d)) if (now - v < 7 * 86_400_000) out[k] = v;
  return out;
}
