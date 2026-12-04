// Erkennt einen Freigabe-Dialog von Claude Code im sichtbaren Bildschirmtext.
import { createHash } from "crypto";

// kind: "permission" = Freigabe (Bash, Write ...), "question" = Auswahlfrage von Claude (AskUserQuestion)
// descs: Beschreibung je Option (nur bei Fragen), freeText: Nummer der Option "Type something." oder null
// "trust" = Ordner-Vertrauen beim ersten Start in einem Ordner: Optionen ohne Nummern, Auswahl per Pfeiltasten ab cursor
export type Dialog = { hash: string; kind: "permission" | "question" | "trust"; title: string; question: string; detail: string; options: string[]; descs: string[]; freeText: number | null; cursor?: number; tabs?: { label: string; done: boolean }[]; step?: number; autoBlock?: number;
  // Mehrfachauswahl (multiSelect): Ziffern schalten Kästchen um, "Submit" (bei Teilfragen "Next") steht ohne Nummer hinter Option submitAt.
  // cursor: Option mit ❯, 0 = auf "Submit"
  multi?: boolean; checked?: boolean[]; submitAt?: number;
  // behind: Claude hat die Ansicht hochgescrollt ("Waiting for your answer (ctrl+End) ↓"), die erste Taste würde nur zurückscrollen
  behind?: boolean;
  // nav "row": Optionen nebeneinander (opencode), Auswahl mit links/rechts ab cursor (läuft im Kreis), dann Enter
  nav?: "row" };

const OPTION = /^\s*(?:❯\s*)?(\d+)\.\s+(.*\S)\s*$/;
const RULE = /^\s*[─━]{10,}\s*$/;
const DASHED = /^\s*╌{10,}\s*$/;
const FOOTER = /Esc to cancel/;
const QFOOTER = /Enter to select/;
const REVIEW = /^\s*Review your answers\s*$/;
const TABS = /^\s*←.*Submit.*→\s*$/;
const FREE = /^Type something\.?$/i;
const BOX = /^\[([ ✔✓x×])\]\s+/;
const SUBMIT_ROW = /^\s*(❯\s*)?(Submit|Next)\s*$/;
// Countdown bei unbeaufsichtigten Sitzungen, ändert sich jede Sekunde und darf den Dialog deshalb nicht verändern
const AUTOBLOCK = /automatically (?:block|deny|reject)s? this request in (\d+):(\d\d)/i;
// Scroll-Hinweis bei langen Dialogen ("↑ 83 more lines"), eigene Zeile oder am Zeilenende
const SCROLLHINT = /\s*[↑↓]\s*\d+ more lines?\s*$/;
// Neue Ausgabe während einer offenen Frage: Claude scrollt die Ansicht, die Fußzeile fehlt dann
const BEHIND = /\s*Waiting for your answer \(ctrl\+End\) ↓\s*/;

// Ordner-Vertrauen: "Accessing workspace:", Pfad, zwei Optionen ohne Nummern, "Enter to confirm"
function parseTrust(lines: string[]): Dialog | null {
  const head = lines.map(l => l.trim()).lastIndexOf("Accessing workspace:");
  if (head < 0) return null;
  const foot = lines.findIndex((l, k) => k > head && /Enter to confirm/.test(l));
  if (foot < 0) return null;
  const body = lines.slice(head + 1, foot).map(l => l.trim());
  const yes = body.findIndex(l => /^(❯\s*)?Yes, I trust this folder$/.test(l));
  if (yes < 1 || !/^(❯\s*)?No, exit$/.test(body[yes - 1])) return null;
  const opts = [body[yes - 1], body[yes]];
  const options = opts.map(o => o.replace(/^❯\s*/, ""));
  const cursor = opts[1].startsWith("❯") ? 2 : 1;
  const detail = body.find(l => l.startsWith("/")) || "";
  const hash = createHash("sha256").update(["trust", detail, options.join("|")].join("\n")).digest("hex").slice(0, 16);
  return { hash, kind: "trust", title: "", question: "Diesem Ordner vertrauen?", detail, options, descs: ["", ""], freeText: null, cursor };
}

// Reiterzeile bei Teilfragen: welcher Reiter dran ist, zeigt das Terminal nur mit Hintergrundfarbe.
// Aus der ANSI-Fassung den hinterlegten Reiter suchen und im reinen Text mit "▸" davor markieren.
const ESC_SEQ = /\x1b\[[0-9;?]*[A-Za-z]/g;
export function markCurrentTab(text: string, ansi: string): string {
  const row = ansi.split("\n").find(l => TABS.test(l.replace(ESC_SEQ, "").replace(/\r$/, "")));
  if (!row) return text;
  const seg = [...row.matchAll(/\x1b\[[0-9;]*\b48;[0-9;]*m([^\x1b]*)/g)].map(m => m[1].trim()).find(t => /^[☐☒✔✓■□]\s*\S/.test(t));
  if (!seg) return text;
  return text.split("\n").map(l => (TABS.test(l) && l.includes(seg) ? l.replace(seg, "▸" + seg) : l)).join("\n");
}

export function parseDialog(screen: string): Dialog | null {
  let autoBlock: number | undefined, scrolled = false, behind = false;
  const lines = screen.split("\n").flatMap(l => {
    if (BEHIND.test(l)) {
      behind = true;
      const rest = l.replace(BEHIND, " ");
      // Hinweis mitten in der Linie: bleibt eine Linie; hinten an einer Zeile: nur den Hinweis weg
      if (/^[\s─━]*$/.test(rest)) return rest.trim() ? ["─".repeat(20)] : [];
      l = rest.replace(/\s+$/, "");
    }
    const m = l.match(AUTOBLOCK);
    if (m) { autoBlock = Number(m[1]) * 60 + Number(m[2]); return []; }
    if (SCROLLHINT.test(l)) { scrolled = true; const rest = l.replace(SCROLLHINT, ""); return rest.trim() ? [rest] : []; }
    return [l];
  });
  const trust = parseTrust(lines);
  if (trust) return trust;
  // Letzte Option "1." suchen, von dort die Optionen einsammeln
  let first = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = lines[i].match(OPTION);
    if (m && m[1] === "1") { first = i; break; }
  }
  if (first < 0) return parseCodexDialog(lines) ?? parseOpencodeDialog(lines);
  let footerAt = lines.findIndex((l, k) => k > first && FOOTER.test(l));
  // Bestätigungsseite nach mehreren Teilfragen: keine Fußzeile, aber "Review your answers" und die Reiterzeile mit Submit
  let review = false;
  if (footerAt < 0 && behind) footerAt = lines.length;
  else if (footerAt < 0) {
    let top0 = first - 1;
    while (top0 >= 0 && !RULE.test(lines[top0])) top0--;
    const above = lines.slice(top0 + 1, first);
    if (!above.some(l => REVIEW.test(l)) || !above.some(l => TABS.test(l))) return null;
    review = true;
    footerAt = lines.length;
  }
  // Ohne Fußzeile (hochgescrollt): Frage, wenn es Kästchen oder "Type something" gibt
  const looksQuestion = behind && footerAt === lines.length && lines.slice(first).some(l => { const m = l.match(OPTION); return !!m && (BOX.test(m[2]) || FREE.test(m[2])); });
  const kind: Dialog["kind"] = review || looksQuestion || QFOOTER.test(lines[footerAt] || "") ? "question" : "permission";
  const options: string[] = [];
  const descs: string[] = [];
  let submitAt = 0, cursor = 0, onSubmit = false;
  for (let i = first; i < footerAt; i++) {
    const l = lines[i];
    if (kind === "question" && options.length && SUBMIT_ROW.test(l)) { submitAt = options.length; onSubmit = /❯/.test(l); continue; }
    if (/^\s*❯\s*\d+\./.test(l)) cursor = options.length + 1;
    // Bei Fragen trennt eine Linie "Type something." von "Chat about this": weiterlesen, wenn danach die nächste Nummer kommt
    if (RULE.test(l)) {
      const next = lines.slice(i + 1, footerAt).find(x => x.trim());
      const nm = next?.match(OPTION);
      if (kind === "question" && nm && Number(nm[1]) === options.length + 1) continue;
      break;
    }
    const m = l.match(OPTION);
    if (m && Number(m[1]) === options.length + 1) { options.push(m[2]); descs.push(""); }
    else if (l.trim() && options.length) {
      const k = options.length - 1;
      if (kind === "question") descs[k] = (descs[k] ? descs[k] + " " : "") + l.trim();
      else options[k] += " " + l.trim();
    }
  }
  if (options.length < 2) return null;
  // Mehrfachauswahl: "[ ] Rot" / "[✔] Gruen"; der Zustand gehört nicht in den Hash, damit Umschalten keinen neuen Dialog macht
  const boxed = options.map(o => o.match(BOX));
  const multi = kind === "question" && boxed.filter(Boolean).length >= 2;
  const checked = boxed.map(b => !!b && b[1] !== " ");
  if (multi) boxed.forEach((b, k) => { if (b) options[k] = options[k].slice(b[0].length); });

  // Block über den Optionen bis zur letzten durchgezogenen Linie
  let top = first - 1;
  while (top >= 0 && !RULE.test(lines[top])) top--;
  const block = lines.slice(top + 1, first).map(l => l.trim()).filter(Boolean);
  let question = block.length ? block[block.length - 1] : "";
  // Fragen haben oben einen Reiter wie "☐ Test"
  let title = block[0] && block[0] !== question ? block[0].replace(/^▸?[☐☒✔✓■□]\s*/, "") : "";
  // Mehrere Teilfragen: Reiterzeile "← ☒ Codex ☐ Conda-Envs ✔ Submit →"; beantwortete sind abgehakt, die erste offene ist dran
  let tabs: { label: string; done: boolean }[] | undefined, step: number | undefined;
  if (kind === "question" && block[0] && TABS.test(block[0])) {
    const found = [...block[0].matchAll(/(▸?)([☐☒✔✓■□])\s*(.+?)(?=\s+▸?[☐☒✔✓■□]|\s*→)/g)]
      .map(m => ({ label: m[3].trim(), done: m[2] !== "☐" && m[2] !== "□", cur: !!m[1] }))
      .filter(t => t.label !== "Submit");
    tabs = found.map(({ label, done }) => ({ label, done }));
    // Der aktuelle Reiter ist nur farbig hinterlegt (markCurrentTab setzt "▸"). Ohne Markierung: der erste offene.
    // Bei Mehrfachauswahl heißt ☒ nur "schon etwas angehakt", deshalb ist die Markierung dort wichtig.
    const marked = found.findIndex(t => t.cur);
    const open = tabs.findIndex(t => !t.done);
    step = marked >= 0 ? marked : open >= 0 ? open : tabs.length - 1;
    title = tabs[step]?.label || "";
  }
  // Lange Fragen bricht das Terminal um: alles unter dem Reiter gehört zur Frage
  if (kind === "question" && block.length > 1) question = block.slice(1).filter(l => !/^Tip:/.test(l)).join(" ");
  if (review) {
    // Zusammenfassung der Antworten als Detail anzeigen
    const hash = createHash("sha256").update(["review", block.join("\n"), options.join("|")].join("\n")).digest("hex").slice(0, 16);
    const detail = block.filter(l => !REVIEW.test(l) && !TABS.test(l)).join("\n");
    return { hash, kind, title: "", question: "Antworten prüfen und absenden", detail, options, descs, freeText: null };
  }
  // Detail: alles zwischen gestrichelten Linien, sonst die Zeilen zwischen Titel und Frage ohne Tipps
  const raw = lines.slice(top + 1, first);
  const dashed = raw.map((l, k) => (DASHED.test(l) ? k : -1)).filter(k => k >= 0);
  let detailLines: string[];
  if (dashed.length >= 2) {
    detailLines = raw.slice(dashed[0] + 1, dashed[dashed.length - 1]).map(l => l.trim()).filter(Boolean);
    const before = raw.slice(0, dashed[0]).map(l => l.trim()).filter(Boolean).slice(1).filter(l => !/^Tip:/.test(l));
    detailLines = before.concat(detailLines);
  } else {
    // Weggescrollt: die erste sichtbare Zeile ist Inhalt, kein Titel
    detailLines = block.slice(scrolled && kind === "permission" ? 0 : 1, -1).filter(l => !/^Tip:/.test(l) && !DASHED.test(l));
  }
  const detail = detailLines.join("\n");
  const hash = createHash("sha256").update([kind, title, detail, question, options.join("|"), descs.join("|")].join("\n")).digest("hex").slice(0, 16);
  let fi = kind === "question" ? options.findIndex(o => FREE.test(o)) : -1;
  // Eigener Text steht schon in der Freitext-Zeile: das ist die Zeile direkt vor "Submit"
  if (fi < 0 && multi && submitAt && boxed[submitAt - 1]) fi = submitAt - 1;
  if (scrolled && kind === "permission") title = "";
  const d: Dialog = { hash, kind, title, question, detail: kind === "question" ? "" : detail, options, descs, freeText: fi >= 0 ? fi + 1 : null };
  if (tabs) { d.tabs = tabs; d.step = step; }
  if (behind) d.behind = true;
  if (multi) { d.multi = true; d.checked = checked; d.submitAt = submitAt || undefined; d.cursor = onSubmit ? 0 : cursor || 1; }
  if (autoBlock !== undefined) d.autoBlock = autoBlock;
  return d;
}

// Nummer der ablehnenden Option ("No ..."), sonst die letzte
export function denyOption(d: Dialog): number {
  const i = d.options.findIndex(o => /^No\b/i.test(o));
  return i >= 0 ? i + 1 : d.options.length;
}

// MCP-Anmeldung ("Authenticate with X"): die im Terminal umgebrochene URL wieder zusammensetzen.
// paste: Claude wartet auf die Adresse aus dem Browser (Weiterleitung auf localhost geht vom Handy aus ins Leere)
export type Auth = { server: string; url: string; paste: boolean };
export function parseAuth(screen: string): Auth | null {
  const lines = screen.split("\n");
  let h = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (/^\s*Authenticate with \S/.test(lines[i])) { h = i; break; }
  if (h < 0) return null;
  const server = lines[h].trim().replace(/^Authenticate with\s+/, "");
  const u = lines.findIndex((l, k) => k > h && /^\s*https?:\/\//.test(l));
  if (u < 0) return null;
  let url = "";
  for (let k = u; k < lines.length && lines[k].trim(); k++) url += lines[k].trim();
  const rest = lines.slice(u);
  const paste = rest.some(l => /paste the URL/i.test(l)) && rest.some(l => /Enter to submit/.test(l));
  return { server, url, paste };
}

// Offenes Menü im Terminal (z. B. /mcp, /model): erkennbar an der Fußzeile mit "Esc to …", "Enter to …" oder "to navigate".
// Liefert den Block darüber ohne Rahmen, damit der Chat ihn zeigen und mit Pfeiltasten bedienen kann.
export type Panel = { text: string; footer: string };
const PANEL_FOOT = /\b(Esc to \w|Enter to \w|to navigate)/;
const SEP = /^\s*[─━▔]{10,}\s*$/;
// claude: bei Claude Code gilt außerdem jede Anzeige als Menü, die das normale Eingabefeld (❯ zwischen zwei Linien) verdrängt hat,
// z. B. /usage oder /status ohne Fußzeile. Inhalt ist dann alles unter der obersten ▔-Linie.
const TOPBAR = /^\s*▔{10,}\s*$/;
function hasPromptBox(lines: string[]): boolean {
  const tail = lines.slice(-12);
  return tail.some((l, k) => /^\s*❯/.test(l) && k > 0 && RULE.test(tail[k - 1]));
}
export function parsePanel(screen: string, claude = false): Panel | null {
  const lines = screen.split("\n").map(l => l.replace(/\s+$/, ""));
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (!lines.length) return null;
  const footer = lines[lines.length - 1].trim();
  if (!PANEL_FOOT.test(footer)) {
    if (!claude || hasPromptBox(lines)) return null;
    let top = -1;
    for (let k = lines.length - 1; k >= 0; k--) if (TOPBAR.test(lines[k])) { top = k; break; }
    const block = lines.slice(top + 1);
    while (block.length && !block[0].trim()) block.shift();
    if (!block.length) return null;
    const ind = Math.min(...block.filter(l => l.trim()).map(l => l.match(/^\s*/)![0].length));
    return { text: block.map(l => l.slice(ind)).join("\n"), footer: "" };
  }
  let i = lines.length - 2;
  while (i >= 0 && !lines[i].trim()) i--;
  if (i < 0) return null;
  let block: string[] = [];
  if (/^\s*╰/.test(lines[i])) {
    let k = i - 1;
    while (k >= 0 && !/^\s*╭/.test(lines[k])) k--;
    if (k < 0) return null;
    block = lines.slice(k + 1, i).map(l => l.replace(/^\s*│\s?/, "").replace(/\s*│\s*$/, ""));
  } else {
    let k = i;
    while (k >= 0 && i - k < 30 && !SEP.test(lines[k])) k--;
    block = lines.slice(k + 1, i + 1);
  }
  while (block.length && !block[0].trim()) block.shift();
  while (block.length && !block[block.length - 1].trim()) block.pop();
  if (!block.length) return null;
  const ind = Math.min(...block.filter(l => l.trim()).map(l => l.match(/^\s*/)![0].length));
  return { text: block.map(l => l.slice(ind).replace(/\s+$/, "")).join("\n"), footer };
}

// Statuszeile, solange Claude arbeitet, z. B. "* Vibing… (10m 47s · ↓ 11.2k tokens · thinking)".
// Zeigt im Chat, dass wirklich noch etwas passiert und seit wann.
export type Spinner = { secs: number | null; tokens: string; note: string };
const SPIN = /^\s*[·✢✳✶✻✽*]\s+[A-Z][\w'-]*…(?:\s+\((.*)\))?\s*$/;
export function parseSpinner(screen: string): Spinner | null {
  const lines = screen.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = lines[i].match(SPIN);
    if (!m) continue;
    let secs: number | null = null, tokens = "", note = "";
    for (const part of (m[1] || "").split("·").map(x => x.trim()).filter(Boolean)) {
      const t = part.match(/^[↑↓]?\s*([\d.,]+k?)\s+tokens?$/);
      if (/^(\d+h\s*)?(\d+m\s*)?(\d+s)?$/.test(part)) {
        const n = (u: string) => Number(part.match(new RegExp("(\\d+)" + u))?.[1] || 0);
        secs = n("h") * 3600 + n("m") * 60 + n("s");
      } else if (t) tokens = t[1];
      else if (!/esc to interrupt/.test(part)) note = note || part;
    }
    return { secs, tokens, note };
  }
  return null;
}

// Startbildschirm von Claude Code, solange noch keine Nachricht geschickt wurde:
//  ▐▛███▛█   Claude Code v2.1.330
// ▝▜██████▀  Haiku 5.5 with low effort · Claude Ultra
//  ▝▝   ▝▝   ~/src/projekt
export type Welcome = { version: string; model: string; modelId: string; effort: string | null; plan: string | null; cwd: string };
export function parseWelcome(screen: string): Welcome | null {
  const lines = screen.split("\n");
  const i = lines.findIndex(l => /Claude Code v\d/.test(l));
  if (i < 0) return null;
  const clean = (l?: string) => (l || "").replace(/^[\s▐▛█▜▝▘▀▄▌▙▟▞▚▗▖▔▁]+/, "").trim();
  const version = /Claude Code v([\d.]+)/.exec(lines[i])![1];
  const info = clean(lines[i + 1]);
  const m = /^(.+?)(?: with (\S+) effort)?(?: · (.+))?$/.exec(info);
  const model = (m?.[1] || info).trim();
  // Modellnamen beginnen mit einem Buchstaben; die Einrichtung beim ersten Start zeigt dort eine Punkt- oder Strichlinie
  if (!/^\p{L}/u.test(model)) return null;
  return { version, model, modelId: "claude-" + model.toLowerCase().replace(/\s+/g, "-").replace(/\./g, "-"), effort: m?.[2] || null, plan: m?.[3] || null, cwd: clean(lines[i + 2]) };
}

// ---------- Codex und opencode ----------
// Codex: nummerierte Optionen mit "›" als Zeiger, Fußzeile "Press enter to confirm or esc to cancel" bzw.
// "enter confirm · esc skip". Ziffern wählen direkt. Kürzel wie "(y)" am Ende fallen weg.
const CX_OPT = /^\s*(?:›\s*)?(\d+)\.\s+(.*\S)\s*$/;
const CX_FOOT = /(press enter to confirm|esc to cancel|enter (?:confirm|continue)\b.*esc)/i;
export function parseCodexDialog(lines: string[]): Dialog | null {
  let foot = -1;
  for (let i = lines.length - 1; i >= 0 && i >= lines.length - 12; i--) if (CX_FOOT.test(lines[i])) { foot = i; break; }
  if (foot < 0) return null;
  let first = -1;
  for (let i = foot - 1; i >= 0; i--) { const m = lines[i].match(CX_OPT); if (m && m[1] === "1") { first = i; break; } }
  if (first < 0) return null;
  const options: string[] = [];
  let cursor = 1;
  for (let i = first; i < foot; i++) {
    const m = lines[i].match(CX_OPT);
    if (m && Number(m[1]) === options.length + 1) { options.push(m[2].replace(/\s*\((?:y|n|p|a|esc)\)$/i, "")); if (/^\s*›/.test(lines[i])) cursor = options.length; }
    else if (lines[i].trim() && options.length) options[options.length - 1] += " " + lines[i].trim();
  }
  if (options.length < 2) return null;
  // Block darüber bis zur ersten Leerzeilen-Lücke von zwei Zeilen oder höchstens 12 Zeilen
  const block: string[] = [];
  for (let i = first - 1, gap = 0; i >= 0 && block.length < 12; i--) {
    const t = lines[i].trim();
    if (!t) { if (++gap >= 2 && block.length) break; continue; }
    gap = 0;
    if (/^[•›]\s/.test(t) || /^[╭╰│]/.test(t)) break;
    block.unshift(t);
  }
  const perm = block.some(l => /^Would you like to/i.test(l) || /^\$ /.test(l));
  const qi = block.findIndex(l => /\?$/.test(l));
  const question = qi >= 0 ? block[qi] : block[0] || "";
  const detail = block.filter(l => l !== question).join("\n");
  const kind: Dialog["kind"] = perm ? "permission" : "question";
  const hash = createHash("sha256").update(["codex", kind, question, detail, options.join("|")].join("\n")).digest("hex").slice(0, 16);
  return { hash, kind, title: perm ? "Codex" : "", question, detail, options, descs: options.map(() => ""), freeText: null, cursor };
}

// opencode: "△ Permission required", darunter Art und Befehl, dann eine Zeile "Allow once   Allow always   Reject"
// mit "enter confirm" rechts. Der gewählte Knopf ist nur farbig hinterlegt: markOpencodeCursor setzt "▸" davor.
const OC_ROW = /^[\s┃│]*(▸?Allow once)\s{2,}(▸?Allow always)\s{2,}(▸?Reject)\b.*enter confirm/;
export function parseOpencodeDialog(lines: string[]): Dialog | null {
  const row = lines.findIndex(l => OC_ROW.test(l));
  if (row < 0) return null;
  const m = lines[row].match(OC_ROW)!;
  const raw = [m[1], m[2], m[3]];
  const cursor = Math.max(1, raw.findIndex(o => o.startsWith("▸")) + 1);
  const options = raw.map(o => o.replace(/^▸/, ""));
  let head = -1;
  for (let i = row - 1; i >= 0 && i >= row - 30; i--) if (/Permission required/.test(lines[i])) { head = i; break; }
  if (head < 0) return null;
  const body = lines.slice(head + 1, row).map(l => l.replace(/^[\s┃│]+/, "").trim()).filter(Boolean);
  const title = (body.find(l => l.startsWith("#")) || "").replace(/^#\s*/, "");
  const detail = body.filter(l => !l.startsWith("#")).join("\n");
  const hash = createHash("sha256").update(["opencode", title, detail].join("\n")).digest("hex").slice(0, 16);
  return { hash, kind: "permission", title: "opencode", question: title ? title + " freigeben?" : "Freigeben?", detail, options, descs: ["", "", ""], freeText: null, cursor, nav: "row" };
}
// Farbfassung: in der Knopfzeile den Knopf mit hellem Hintergrund (Text dunkel) suchen und im Text mit "▸" markieren
export function markOpencodeCursor(text: string, ansi: string): string {
  const row = ansi.split("\n").find(l => /Allow once/.test(l.replace(ESC_SEQ, "")) && /Reject/.test(l.replace(ESC_SEQ, "")));
  if (!row) return text;
  const segs = [...row.matchAll(/((?:\x1b\[[0-9;]*m)+)(Allow once|Allow always|Reject)/g)];
  const bg = (esc: string) => (esc.match(/48;2;(\d+);(\d+);(\d+)/) || []).slice(1).map(Number).reduce((a, b) => a + b, 0);
  if (segs.length < 3) return text;
  const best = segs.reduce((a, b) => (bg(b[1]) > bg(a[1]) ? b : a));
  if (segs.filter(x => bg(x[1]) === bg(best[1])).length > 1) return text;
  return text.split("\n").map(l => (/Allow once/.test(l) && /Reject/.test(l) && !l.includes("▸") ? l.replace(new RegExp("(\\s)" + best[2] + "\\b"), "$1▸" + best[2]) : l)).join("\n");
}
