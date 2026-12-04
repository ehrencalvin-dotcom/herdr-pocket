// herdr App: Oberfläche aus dem freigegebenen Entwurf, Daten live vom Server.
(function () {
  // Kein Zoom am Handy: Safari auf dem iPhone übergeht user-scalable=no im Viewport, die Pinch-Geste kommt als
  // gesturestart/gesturechange und wird hier abgefangen. Der Browser-Tab zoomt mit eigenen Touch-Events, das bleibt.
  for (const ev of ["gesturestart", "gesturechange"]) document.addEventListener(ev, e => e.preventDefault(), { passive: false });
  const API = window.HerdrApi;
  const $ = s => document.querySelector(s);
  const app = $("#app");
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));
  // Texte der Oberfläche mit Platzhaltern (i18n.js): T("{n} Dateien", { n }), PL(n, "{n} Datei", "{n} Dateien")
  const T = (s, v) => I18N.t(s, v);
  const PL = (n, one, other, v) => I18N.pl(n, one, other, v);
  // Adressen vom Server oder von Agents nur als Link, wenn sie mit http(s) beginnen (kein javascript: und Ähnliches)
  const webUrl = u => (/^https?:\/\//i.test(String(u || "")) ? String(u) : "");
  // QR-Code vom Server: nur ein reines SVG ohne Skript und ohne Ereignis-Attribute einsetzen
  const safeSvg = s => (typeof s === "string" && /^\s*<svg[\s>]/i.test(s) && !/<script|<foreignObject|<iframe|\son[a-z]+\s*=|javascript:/i.test(s) ? s : "");
  // Links (http/https) anklickbar; Satzzeichen am Ende gehören nicht zum Link
  const linkify = h => h.replace(/\bhttps?:\/\/(?:[^\s<>"`*&]|&amp;)+/g, u => { const m = u.match(/^(.*?)([.,;:!?)\]]*)$/); const url = m[1]; return '<a href="' + (IOS_APP ? "x-safari-" : "") + url + '" target="_blank" rel="noopener noreferrer">' + url + '</a>' + m[2]; });
  // In der iPhone-App vom Home-Bildschirm öffnet x-safari-https:// den Link im echten Safari (iOS 17+), nicht im eingebetteten Fenster
  const md = s => linkify(esc(s)).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/`([^`]+)`/g, "<code>$1</code>");
  // Markdown-Tabellen (| a | b | mit Trennzeile |---|) als echte Tabelle, Rest wie gehabt
  const TROW = /^\s*\|.*\|\s*$/, TSEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
  const cells = l => l.trim().replace(/^\|/, "").replace(/\|$/, "").replace(/\\\|/g, "\u0000").split("|").map(c => c.trim().replace(/\u0000/g, "|"));
  function mdTables(s) {
    const lines = s.split("\n"), out = [];
    let buf = [];
    const flush = () => { if (buf.length) out.push(md(buf.join("\n"))); buf = []; };
    for (let i = 0; i < lines.length; i++) {
      if (TROW.test(lines[i]) && i + 1 < lines.length && TSEP.test(lines[i + 1]) && cells(lines[i]).length === cells(lines[i + 1]).length) {
        flush();
        const al = cells(lines[i + 1]).map(c => /^:-+:$/.test(c) ? "center" : /-:$/.test(c) ? "right" : "");
        const st = k => al[k] ? ' style="text-align:' + al[k] + '"' : "";
        let h = '<div class="tablewrap"><table><thead><tr>' + cells(lines[i]).map((c, k) => "<th" + st(k) + ">" + md(c) + "</th>").join("") + "</tr></thead><tbody>";
        i += 2;
        for (; i < lines.length && TROW.test(lines[i]); i++) h += "<tr>" + cells(lines[i]).map((c, k) => "<td" + st(k) + ">" + md(c) + "</td>").join("") + "</tr>";
        i--;
        out.push(h + "</tbody></table></div>");
      } else buf.push(lines[i]);
    }
    flush();
    return out.join("");
  }
  // Senden-Knopf einer "!"-Zeile: nach dem Senden steht dort, wann (der Server merkt es sich je Sitzung, also auf
  // jedem Gerät); nochmal senden nur mit zweitem Tippen
  const runSentAt = line => { const f = feeds[state.agent]; return (f && f.runsent && f.runsent[line]) || 0; };
  function markRunSent(line) { const f = feeds[state.agent]; if (f) (f.runsent = f.runsent || {})[line] = Date.now(); }
  function sentLabel(ts) {
    const d = new Date(ts), hm = d.toLocaleTimeString(I18N.locale(), { hour: "2-digit", minute: "2-digit" });
    return T("✓ Gesendet {zeit}", { zeit: new Date().toDateString() === d.toDateString() ? hm : d.toLocaleDateString(I18N.locale(), { day: "2-digit", month: "2-digit" }) + " " + hm });
  }
  function runBtnHTML(line) {
    const ts = runSentAt(line);
    return ts
      ? '<button type="button" class="btn sent" data-runline="' + esc(line) + '" data-sent="1" title="' + esc(T("Gesendet am {zeit}, nochmal senden mit zweitem Tippen", { zeit: new Date(ts).toLocaleString(I18N.locale()) })) + '">' + esc(sentLabel(ts)) + '</button>'
      : '<button type="button" class="btn primary" data-runline="' + esc(line) + '">Senden</button>';
  }
  // Antworttext mit Codeblöcken (```): eigener Kasten mit Kopieren; eine einzelne "!"-Zeile bekommt einen Senden-Knopf
  const FENCE = /^([ \t]*)```[^\n]*\n([\s\S]*?)\n[ \t]*```[ \t]*$/gm;
  function mdText(s) {
    let out = "", last = 0, m;
    FENCE.lastIndex = 0;
    while ((m = FENCE.exec(s))) {
      out += mdTables(s.slice(last, m.index).replace(/\n$/, ""));
      const ind = m[1].length;
      const code = m[2].split("\n").map(l => l.slice(Math.min(ind, l.length - l.trimStart().length))).join("\n");
      const one = code.trim(), run = !one.includes("\n") && /^!\s*\S/.test(one);
      out += '<div class="codewrap"><pre class="codeblock"><code>' + esc(code) + '</code></pre><div class="cbtns" data-i18n>' +
        (run ? runBtnHTML(one) : "") +
        '<button type="button" class="btn" data-copy="' + esc(code) + '">Kopieren</button></div></div>';
      last = FENCE.lastIndex;
    }
    return out + mdTables(s.slice(last).replace(/^\n/, ""));
  }
  const isDesk = () => matchMedia("(min-width: 960px)").matches;
  // iPhone/iPad-App vom Home-Bildschirm: dort liefert die Spracherkennung nichts, also kein Mikrofon-Knopf
  const IOS_APP = /iPhone|iPad|iPod/.test(navigator.userAgent) && (navigator.standalone === true || matchMedia("(display-mode: standalone)").matches);
  const store = {
    get(k, d) { try { const v = localStorage.getItem("herdr:" + k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem("herdr:" + k, JSON.stringify(v)); } catch (_) {} },
  };

  // Anzeige-Texte
  const MODES = [
    { v: "default", s: "Fragt", l: "Fragt nach", d: "Fragt vor jeder Änderung und jedem Befehl" },
    { v: "acceptEdits", s: "Edits auto", l: "Änderungen automatisch", d: "Dateien ändern ohne Rückfrage, Befehle mit Rückfrage" },
    { v: "plan", s: "Plan", l: "Nur planen", d: "Liest und plant, ändert nichts" },
    { v: "auto", s: "Auto", l: "Auto-Modus", d: "Arbeitet selbstständig, fragt nur bei riskanten Schritten" },
  ];
  const MODE = Object.fromEntries(MODES.map(m => [m.v, m]));
  const MODELS = [
    { v: "opus", n: "Opus 5.5", d: "Standard für anspruchsvolle Aufgaben" },
    { v: "sonnet", n: "Sonnet 5.5", d: "Schneller, für Routinearbeit" },
    { v: "haiku", n: "Haiku 5.5", d: "Am schnellsten, für Kleinkram" },
    { v: "fable", n: "Fable 5.2", d: "" },
  ];
  const EFFORTS = [["low", "niedrig"], ["medium", "mittel"], ["high", "hoch"], ["xhigh", "sehr hoch"], ["max", "max"]];
  const EFF = Object.fromEntries(EFFORTS);
  const ST = { blocked: "Wartet auf dich", working: "Arbeitet", done: "Fertig", idle: "Bereit" };
  const SHORT = { blocked: "wartet", working: "arbeitet", done: "fertig", idle: "bereit" };
  const RANK = { blocked: 0, working: 1, done: 2, idle: 3 };
  const KEYMAP = { "Enter": "enter", "Esc": "esc", "Tab": "tab", "↑": "up", "↓": "down", "Strg+C": "ctrl+c", "Strg+D": "ctrl+d" };
  const CAPPED = /^(Strg\+C|\/clear)$/;
  const MUTE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.7 3.9A6 6 0 0 1 18 9c0 3.3.7 5.4 1.5 6.7M6.3 6.3C6.1 7.1 6 8 6 9c0 4.6-1.5 6.9-2.4 8H17"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/><path d="m3 3 18 18"/></svg>';
  const PIN_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.8V4h6v6.8l3 3.2v2H6v-2z"/></svg>';
  const CHEV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg>';
  const BACK = '<button type="button" class="iconbtn mobile-only" data-back title="Zurück"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m15 18-6-6 6-6"/></svg></button>';
  // Kleines ✕ im Eingabefeld: leert den noch nicht gesendeten Text
  const CLEARX = '<button type="button" class="clearmsg" data-clear-msg title="Eingabe leeren" aria-label="Eingabe leeren" hidden>✕</button>';
  const SEND = '<button type="button" class="round send" data-send title="Senden"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button>';
  const GLOBE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>';
  const TERM_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="m7 9 3 3-3 3M13 15h4"/></svg>';
  const countText = (a, sh) => (a ? PL(a, "{n} Agent", "{n} Agents") : T("keine Agents")) + (sh ? " · " + PL(sh, "{n} Shell", "{n} Shells") : "");
  const modelName = id => { if (!id) return "unbekannt"; const m = MODELS.find(x => id.includes(x.v)); return m ? m.n : id.replace(/^claude-/, ""); };
  const modelKey = id => { const m = MODELS.find(x => (id || "").includes(x.v)); return m ? m.v : "opus"; };
  // Agent-Arten: Claude, Codex (ChatGPT-Abo), opencode mit lokalem Modell
  const KIND_NAME = { claude: "Claude", codex: "Codex", opencode: "Lokale KI" };
  // Eingerichtete Bausteine vom Server (features.json oder Erkennung); ohne Angabe gilt alles als da (ältere Server)
  const feat = () => S.features || { kinds: ["claude", "codex", "opencode"], localModel: "", telegram: true, mail: true, search: true, gh: true };
  // Aufträge, Optimierer, Zusammenfassung und Gespräch laufen über "claude -p": ohne Claude ausgeblendet
  const hasClaude = () => feat().kinds.includes("claude");
  // Hintergrund-KI (Optimierer, Zusammenfassung, Gespräch): Claude, Codex oder eigene API; Aufträge nur Claude oder Codex
  const aiProv = () => (S.ai ? S.ai.provider : hasClaude() ? "claude" : null);
  const hasAi = () => !!aiProv();
  const hasJobs = () => (S.ai ? !!S.ai.jobs : hasClaude());
  const localName = () => "Lokale KI" + (feat().localModel ? " · " + feat().localModel : "");
  const KIND_LONG = { codex: "Codex · ChatGPT-Abo", get opencode() { return localName(); } };
  const isClaude = a => !a.kind || a.kind === "claude";
  // Chatverlauf gibt es für Claude und, sobald die Sitzung bekannt ist, für Codex und opencode
  // Agents, die eine Sitzung fortsetzen können (claude --resume, codex resume, opencode --session)
  const RESUMABLE = a => !!a && (isClaude(a) || a.kind === "codex" || a.kind === "opencode");
  const kindName = a => (!a || isClaude(a) ? "Claude" : a.kind === "codex" ? "Codex" : a.kind === "opencode" ? "opencode" : "Der Agent");
  const hasChat = a => !!a && (isClaude(a) || ((a.kind === "codex" || a.kind === "opencode") && !!a.sessionId));
  // Agent arbeitet und hat in den letzten 3 Minuten den Browser bedient (Browser-MCP oder früher Claude in Chrome)
  const BROWSER_WINDOW = 3 * 60 * 1000;
  const usesBrowser = a => !!(a && a.status === "working" && a.browserAt && Date.now() - a.browserAt < BROWSER_WINDOW);
  const browserTool = k => k.startsWith("mcp__browser__browser_") ? k.slice(22) : k.startsWith("mcp__claude-in-chrome__") ? k.slice(23) : null;
  const BROWSER_VERB = { click: "Klickt", type: "Tippt", snapshot: "Liest Seite", take_screenshot: "Bildschirmfoto", fill_form: "Füllt aus", select_option: "Wählt aus",
    press_key: "Taste", hover: "Zeigt auf", drag: "Zieht", wait_for: "Wartet", tabs: "Tabs", navigate_back: "Zurück", evaluate: "Skript", run_code: "Skript",
    console_messages: "Konsole", network_requests: "Netzwerk", handle_dialog: "Dialog", resize: "Fenstergröße", close: "Schließt", install: "Installiert",
    navigate: "Öffnet", computer: "Bedient", browser_batch: "Mehrere Schritte", find: "Sucht", form_input: "Füllt aus", read_page: "Liest Seite", get_page_text: "Liest Text",
    javascript_tool: "Skript", tabs_create_mcp: "Neuer Tab", tabs_close_mcp: "Schließt Tab", tabs_context_mcp: "Tabs", read_console_messages: "Konsole", read_network_requests: "Netzwerk",
    gif_creator: "Aufnahme", upload_image: "Lädt hoch", file_upload: "Lädt hoch", resize_window: "Fenstergröße", list_connected_browsers: "Browserwahl", select_browser: "Browserwahl", switch_browser: "Browserwahl" };
  const home = p => String(p || "").replace(/^\/home\/[^/]+/, "~");

  // Zustand
  let S = { ok: false, agents: [], shells: [], spaces: [], sleeping: [] };
  let wsOnline = false, loaded = false;
  const state = { tab: "agents", list: "agents", project: null, agent: null, shell: null, filter: null, q: "", view: "chat", planOpen: false };
  const feeds = {};        // pane -> { feed, screen, dialog }
  let changes = {};        // pane -> diff-Liste
  let screens = {};        // pane -> Bildschirmtext
  let activity = [];
  let settings = { notify: { blocked: true, done: true, working: false }, quiet: true, sleepHours: 12 };
  // Name der App: vom Server, bis dahin der zuletzt bekannte (sonst springt der Titel beim Laden)
  function showName(n) {
    n = n || "herdr";
    try { localStorage.setItem("herdr-name", n); } catch (_) {}
    $("#appName").textContent = n;
    document.querySelectorAll("[data-appname]").forEach(e => { e.textContent = n; });
    document.title = n;
    const icon = document.querySelector('link[rel="icon"][type="image/svg+xml"]');
    if (icon) icon.href = "/favicon.svg?name=" + encodeURIComponent(n);
    const m = document.querySelector('meta[name="apple-mobile-web-app-title"]'); if (m) m.content = n;
  }
  try { const n = localStorage.getItem("herdr-name"); if (n) showName(n); } catch (_) {}
  // App-Icons fürs iPhone und die installierte App: PNG mit dem Buchstaben des Namens. Der Server zeichnet nicht selbst
  // (siehe server/appicon.ts); fehlen passende, malt die Seite sie per Canvas (volle Fläche, Plattformen runden selbst,
  // Buchstabe in der sicheren Mitte für maskierbare Icons) und schickt sie.
  let iconBusy = false;
  function drawIcon(letter, size) {
    const c = document.createElement("canvas"); c.width = c.height = size;
    const x = c.getContext && c.getContext("2d"); if (!x) return null;
    x.fillStyle = "#0d7a70"; x.fillRect(0, 0, size, size);
    x.fillStyle = "#fff"; x.textAlign = "center"; x.textBaseline = "middle";
    x.font = "700 " + Math.round(size * 0.56) + 'px -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
    x.fillText(letter, size / 2, size * 0.53);
    const u = c.toDataURL("image/png");
    return typeof u === "string" && u.startsWith("data:image/png;base64,") ? u.slice(22) : null;
  }
  function syncAppIcon() {
    if (iconBusy) return;
    iconBusy = true;
    API.get("/api/app-icon").then(r => {
      if (!r || r.v || !r.letter) return;
      const p192 = drawIcon(r.letter, 192), p512 = drawIcon(r.letter, 512);
      if (p192 && p512) return API.post("/api/app-icon", { letter: r.letter, png192: p192, png512: p512 });
    }).catch(() => {}).finally(() => { iconBusy = false; });
  }
  let seenDone = store.get("seenDone", {});
  let drafts = store.get("drafts", {});
  // Nachricht im Eingabefeld von der Hintergrund-KI verbessern lassen: Modell je KI gemerkt, Rückgängig je Agent
  let optBusy = null, optUndo = null;
  let armed = null, armT, toastT, undoT, undoFn = null, pending = [], cfgAgent = null;
  // Zuletzt gewählte Einstellungen beim neuen Agent: Claude (mode, model, effort) und je weiterer Engine (eng.codex, eng.opencode)
  const draft = Object.assign({ mode: "auto", model: "", effort: "high" }, store.get("newDraft", {}));
  draft.eng = Object.assign({}, draft.eng);
  if (draft.cxModel && !draft.eng.codex) draft.eng.codex = { model: draft.cxModel, effort: draft.cxEffort };
  delete draft.cxModel; delete draft.cxEffort;
  // Einmalig: Früher stand im Entwurf immer ein Modell (Claude "opus", andere KIs ihre Vorgabe), auch ohne bewusste Wahl.
  // Damit "Standardmodell" (Einstellungen, KI-Standardmodelle) greift, diese Vorbelegung einmal leeren; danach bleibt jede Wahl.
  if (draft.v !== 2) { if (draft.model === "opus") draft.model = ""; draft.eng = {}; draft.v = 2; store.set("newDraft", draft); }

  // ---------- Modellkatalog (eine Quelle für jede Modellwahl: neuer Agent, laufender Agent, Shell, Auftrag, Verbessern, Gespräch) ----------
  // Vom Server (/api/models, models.ts): je KI Modelle mit Effort-Stufen und Vorgabe. null = noch nicht geladen.
  let MC = null, mcLoading = null;
  const mcHooks = [];
  function loadModels(force) {
    if (MC && !force) return Promise.resolve(MC);
    return mcLoading || (mcLoading = API.get("/api/models").then(r => { MC = r && Array.isArray(r.engines) ? r : { engines: [], ai: null }; }, () => { MC = MC || { engines: [], ai: null }; })
      .then(() => { mcLoading = null; mcHooks.forEach(f => { try { f(); } catch (_) {} }); return MC; }));
  }
  const catOf = e => (MC && MC.engines.find(c => c.engine === e)) || null;
  // Vorgabe eines Bereichs wie defaultForArea() im Server: erst der Bereich, dann "Allgemein".
  // engine: nur Vorgaben dieser KI; engines: nur Vorgaben, deren KI hier in Frage kommt.
  function areaPick(area, opts) {
    const d = settings.modelDefaults || {}, o = opts || {};
    for (const p of [d[area], d.global]) {
      if (!p || (o.engine && p.engine !== o.engine) || (o.engines && !o.engines.includes(p.engine))) continue;
      if (catOf(p.engine)?.models.some(m => m.id === p.model)) return p;
    }
    return null;
  }
  // Was beim Start bzw. Speichern mitgeht: mit Modell die geprüfte Wahl, mit "Standardmodell" nur ein ausdrücklicher Effort
  // (das Modell bestimmt der Server beim Start bzw. bei jedem Lauf aus den Vorgaben)
  function pickOf(e, sel) { return sel && sel.model ? normPick(e, sel) : { effort: sel && sel.effort || undefined }; }
  function modelDefaultsHTML() {
    if (!MC) { loadModels().then(() => { const el = $("#modelDefaultsGroup"); if (el) el.innerHTML = modelDefaultsHTML(); }); return '<div class="row">Lade Modelle …</div>'; }
    const ds = settings.modelDefaults || {};
    return [["global", "Allgemein"], ["agent", "Agenten"], ["optimize", "Optimieren"], ["job", "Aufträge"], ["talk", "Gespräche"]].map(([key, label]) => {
      const current = ds[key], value = current ? current.engine + "|" + current.model : "";
      const available = MC.engines.filter(c => key !== "agent" && key !== "job" || feat().kinds.includes(c.engine));
      return '<div class="row"><div class="field"><label for="md-' + key + '">' + label + '</label><select id="md-' + key + '" data-model-default="' + key + '"><option value="">' + (key === "global" ? "Vorgabe des Anbieters" : "Allgemeiner Standard") + '</option>' + available.map(c => '<optgroup label="' + esc(c.name) + '">' + c.models.map(m => '<option value="' + esc(c.engine + "|" + m.id) + '"' + (value === c.engine + "|" + m.id ? " selected" : "") + ' data-noi18n>' + esc(m.name) + '</option>').join("") + '</optgroup>').join("") + '</select></div></div>';
    }).join("");
  }
  // Gültige Wahl für die Engine: Unbekanntes durch die Vorgabe ersetzt, Effort passend zum Modell (wie pick() im Server)
  function normPick(e, sel) {
    const c = catOf(e), out = { model: sel && sel.model || undefined, effort: sel && sel.effort || undefined };
    if (!c || !c.models.length) return out;
    const m = c.models.find(x => x.id === out.model) || c.models.find(x => x.id === c.model) || c.models[0];
    out.model = m.id;
    out.effort = m.efforts.length ? (m.efforts.includes(out.effort) ? out.effort : m.effort || m.efforts[0]) : undefined;
    return out;
  }
  const engModelName = (e, id) => { const m = catOf(e) && catOf(e).models.find(x => x.id === id); return m ? m.name : e === "claude" ? modelName(id) : id || "Vorgabe"; };
  // Modell (Liste) und Effort (Stufen) für jede KI gleich dargestellt. ctx: wer den Tipp bekommt (new, cfg, job, here)
  function pickFields(ctx, e, sel) {
    if (!MC) { loadModels(); return '<div class="hint">Lade Modelle …</div>'; }
    const c = catOf(e);
    if (!c || !c.models.length) return '<div class="hint">' + esc(c ? c.hint : "Für diese KI sind keine Modelle bekannt. Es gilt ihre Vorgabe.") + '</div>';
    // "Standardmodell": Effort-Stufen des Modells, das dann tatsächlich läuft (Vorgabe des Bereichs, sonst des Katalogs)
    const area = ctx === "job" ? "job" : ctx === "new" ? "agent" : null, def = area && !(sel && sel.model) ? areaPick(area, { engine: e }) : null;
    const p = normPick(e, def ? { model: def.model, effort: sel && sel.effort } : sel), m = c.models.find(x => x.id === p.model);
    const btn = (k, v, on, inner) => '<button type="button" data-pick="' + ctx + '" data-eng="' + esc(e) + '" data-k="' + k + '" data-val="' + esc(v) + '" aria-pressed="' + on + '">' + inner + '</button>';
    const gid = "pk-" + ctx;
    return '<div class="field" role="group" aria-labelledby="' + gid + 'm"><label id="' + gid + 'm">Modell</label><div class="radios">' + ((ctx === "job" || ctx === "new") ? btn("model", "", !sel?.model, '<span class="r"></span><span><b>Standardmodell</b></span>') : "") + c.models.map(x => btn("model", x.id, !!sel?.model && x.id === p.model || ctx === "cfg" && x.id === p.model, '<span class="r"></span><span><b data-noi18n>' + esc(x.name) + '</b>' + (x.id === c.model && c.models.length > 1 ? ' <small class="muted">Vorgabe</small>' : "") + (x.desc ? '<small' + (e === "claude" ? "" : " data-noi18n") + '>' + esc(x.desc) + '</small>' : "") + '</span>')).join("") + '</div></div>' +
      (m.efforts.length ? '<div class="field" role="group" aria-labelledby="' + gid + 'e"><label id="' + gid + 'e">Effort</label><div class="segw">' + m.efforts.map(x => btn("effort", x, x === p.effort, esc(EFF[x] || x))).join("") + '</div><div class="hint">Mehr Effort heißt gründlicher, aber langsamer und teurer.</div></div>' : "");
  }
  // KI und Modell für einen Aufruf (Verbessern, Gespräch): jede eingerichtete KI mit jedem ihrer Modelle wählbar.
  // Gültige Wahl {engine, model}; Unbekanntes wird zur Hintergrund-KI mit ihrer Vorgabe.
  function engPick(want) {
    const ok = e => !!(catOf(e) && catOf(e).models.length);
    const e = want && ok(want.engine) ? want.engine : ok(aiProv()) ? aiProv() : ((MC && MC.engines.find(c => c.models.length)) || {}).engine;
    const c = catOf(e); if (!c) return { engine: aiProv() || undefined, model: undefined };
    const m = want && want.engine === e && c.models.some(x => x.id === want.model) ? want.model : c.model || c.models[0].id;
    return { engine: e, model: m };
  }
  // Auswahlfeld über alle KIs, nach KI gruppiert; Wert "ki|modell". Nur, wenn es überhaupt etwas zu wählen gibt.
  function engSelect(attr, id, cur, busy, label) {
    if (!MC) { loadModels(); return ""; }
    const list = MC.engines.filter(c => c.models.length);
    if (list.reduce((n, c) => n + c.models.length, 0) < 2) return "";
    return '<select class="optsel" ' + attr + (id ? ' id="' + id + '"' : "") + ' aria-label="' + esc(label) + '"' + (busy ? " disabled" : "") + '><option value=""' + (!cur || !cur.engine ? " selected" : "") + '>Standardmodell</option>' + list.map(c =>
      '<optgroup label="' + esc(AI_NAME[c.engine] || c.name) + '">' + c.models.map(x => '<option value="' + esc(c.engine + "|" + x.id) + '"' + (c.engine === cur.engine && x.id === cur.model ? " selected" : "") + ' data-noi18n>' + esc(x.name) + (x.id === c.model && c.models.length > 1 ? " " + T("(Vorgabe)") : "") + '</option>').join("") + '</optgroup>').join("") + '</select>';
  }
  const splitPick = v => { const i = String(v).indexOf("|"); return { engine: v.slice(0, i), model: v.slice(i + 1) }; };
  // Verbessern: zuletzt gewählte KI samt Modell (gemerkt), sonst die Hintergrund-KI mit dem früher gemerkten Modell
  function optPick() {
    const saved = store.get("opt", null);
    if (saved) return engPick(saved);
    return {};
  }
  const optSelect = (id, busy) => engSelect("data-optmodel", id, optPick(), busy, "KI und Modell zum Verbessern");

  const byId = id => S.agents.find(a => a.id === id);
  const shellById = id => S.shells.find(x => x.id === id);
  // Projekt = fester Ordner des Agents (home, sonst cwd) bzw. der Shell. Spaces gibt es in der App nicht, der Server legt
  // sie im Hintergrund an (einer je Projekt).
  const projDir = x => x.home || x.cwd || "";
  const projName = d => d.split("/").filter(Boolean).pop() || d;
  // Letzte Nachricht, bei neuen Agents ohne Nachricht die Startzeit
  const recency = a => a.lastActive || a.since || 0;
  // "fertig" gilt als gesehen, wenn der Server es meldet (alle Geräte) oder hier gerade markiert wurde
  const shown = a => (a.status === "done" && (a.seen || seenDone[a.id] === a.since) ? "idle" : a.status);

  function ago(ms, status) {
    if (!ms) return "";
    const m = Math.round((Date.now() - ms) / 60000);
    const since = status === "working";
    if (m < 1) return T("gerade");
    if (m < 60) return T(since ? "seit {n} Min" : "vor {n} Min", { n: m });
    const h = Math.round(m / 60);
    if (h < 24) return T(since ? "seit {n} Std" : "vor {n} Std", { n: h });
    const d = new Date(ms);
    if (h < 48) return T("gestern");
    return d.toLocaleDateString(I18N.locale(), { weekday: "short" }).replace(".", "");
  }

  function toast(t) { const el = $("#toast"); t = T(String(t)); el.textContent = t; el.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove("show"), Math.min(8000, Math.max(2200, String(t).length * 65))); }
  async function act(fn, okText) {
    try { const r = await fn(); if (okText) toast(okText); return r; }
    catch (e) { toast(e.message || "Fehler"); throw e; }
  }

  // Karten und Listen
  // Nadel zum An- und Abheften, direkt auf der Karte
  function pinHTML(a) {
    return '<button type="button" class="pintg" ' + (a.sleeping ? 'data-pin-session="' + esc(a.sessionId) + '"' : 'data-pin-agent="' + esc(a.id) + '"') +
      ' aria-pressed="' + !!a.pinned + '" title="' + (a.pinned ? "Nicht mehr anheften" : "Anheften") + '" aria-label="' + (a.pinned ? "Nicht mehr anheften" : "Anheften") + '">' + PIN_SVG + '</button>';
  }
  // Karten: ein div mit einem Knopf über die ganze Fläche (öffnen bzw. aufwecken) und daneben eigenen Knöpfen
  // (Nadel, Erlauben, Ablehnen ...), statt Knöpfen im Knopf. Beschriftet über Titel und Zeile darunter.
  const cardId = id => "c" + hashStr(String(id));
  // Schlafender Agent: gestrichelt und ausgegraut, Tippen weckt ihn auf und öffnet den Chat
  function sleepCardHTML(a, inGroup) {
    const cfg = [a.model ? modelName(a.model).split(" ")[0] : "", a.effort ? EFF[a.effort] || a.effort : ""].filter(Boolean).join(" · ");
    const cid = cardId(a.id);
    return '<div class="card sleeping" data-card="' + esc(a.id) + '">' +
      '<button type="button" class="cardhit" data-wake="' + esc(a.sessionId) + '" title="Schläft, tippen zum Aufwecken" aria-labelledby="' + cid + 't ' + cid + 'm"></button>' +
      (inGroup ? "" : '<span class="proj" data-noi18n>' + esc(a.project) + '</span>') +
      '<span class="dot sleep"></span>' +
      '<span class="title" id="' + cid + 't">' + esc(a.title || a.project) + '</span>' +
      '<span class="time">' + pinHTML(a) + esc(ago(a.lastActive || a.sleptAt)) + '</span>' +
      '<span class="meta" id="' + cid + 'm"><b class="zz">Schläft</b> · <span data-noi18n>' + esc(a.project) + (cfg ? " · " + esc(cfg) : "") + '</span></span>' +
      '<button type="button" class="cfgmini forget" data-forget="' + esc(a.sessionId) + '" title="Aus der Liste entfernen">Entfernen</button></div>';
  }
  function cardHTML(a, inGroup) {
    if (a.sleeping) return sleepCardHTML(a, inGroup);
    const st = shown(a), cid = cardId(a.id);
    const cur = state.agent === a.id && isDesk();
    let ask = "";
    if (a.status === "blocked" && a.dialog && a.dialog.kind === "question") {
      ask = '<div class="ask"><code>' + esc(a.dialog.question) + '</code><div class="btnrow"><button type="button" class="btn primary" data-agent="' + esc(a.id) + '">' + esc(I18N.t("Beantworten")) + '</button></div></div>';
    } else if (a.status === "blocked" && a.dialog && a.dialog.kind === "trust") {
      // Ordner vertrauen: im Chat entscheiden, dort steht, was es bedeutet
      ask = '<div class="ask"><code>' + esc(a.dialog.detail || a.dialog.question || "") + '</code><div class="btnrow"><button type="button" class="btn primary" data-agent="' + esc(a.id) + '">' + esc(I18N.t("Diesem Ordner vertrauen?")) + '</button></div></div>';
    } else if (a.status === "blocked" && a.dialog) {
      const hh = ' data-hash="' + esc(a.dialog.hash) + '"';
      ask = '<div class="ask"><code>' + esc(a.dialog.detail || a.dialog.question) + '</code>' + autoBlockHTML(a.dialog) + '<div class="btnrow"><button type="button" class="btn primary" data-approve="' + esc(a.id) + '"' + hh + '>' + esc(I18N.t("Erlauben")) + '</button><button type="button" class="btn" data-deny="' + esc(a.id) + '"' + hh + '>' + esc(I18N.t("Ablehnen")) + '</button></div></div>';
    }
    return '<div class="card' + (a.status === "blocked" ? " is-blocked" : "") + (cur ? " cur" : "") + '" data-card="' + esc(a.id) + '">' +
      '<button type="button" class="cardhit" data-agent="' + esc(a.id) + '"' + (cur ? ' aria-current="true"' : "") + ' aria-labelledby="' + cid + 't ' + cid + 's"></button>' +
      (inGroup ? "" : '<span class="proj" data-noi18n>' + esc(a.project) + '</span>') +
      '<span class="dot ' + esc(st) + '"></span>' +
      '<span class="title" id="' + cid + 't">' + (a.tip ? '<span class="tipmark" title="' + esc(I18N.t("Offener Tipp")) + '">✦</span> ' : "") + esc(a.title || a.project) + '</span>' +
      '<span class="time">' + (a.muted ? '<span class="mutemark" role="img" title="Mitteilungen aus" aria-label="Mitteilungen aus">' + MUTE_SVG + '</span>' : "") + pinHTML(a) + '<span id="' + cid + 's">' + esc(ago(st === "working" ? a.since : a.lastActive || a.since, st)) + '</span></span>' +
      '<span class="meta" data-noi18n>' + esc(home(projDir(a))) + '</span>' +
      (isClaude(a) ? '<span class="cfgmini" title="Modell, Modus und Effort">' + esc(modelName(a.model).split(" ")[0]) + ' · ' + esc((MODE[a.mode] || MODE.default).s.split(" ")[0]) + ' · ' + esc(EFF[a.effort] || a.effort || "?") + '</span>'
        : '<span class="cfgmini kind-' + esc(a.kind) + '">' + esc(KIND_NAME[a.kind] || a.kind) + '</span>') +
      (usesBrowser(a) && S.browser ? '<button type="button" class="bmark" data-open-browser title="Browser live ansehen">' + GLOBE_SVG + 'Browser</button>' : "") +
      previewsOf(a).slice(0, 1).map(p => '<button type="button" class="bmark pmark" data-preview="' + Number(p.port) + '" title="Dev-Server ansehen">Vorschau :' + Number(p.port) + '</button>').join("") +
      ask + '</div>';
  }

  function shellHTML(x) {
    const cur = state.shell === x.id && isDesk() ? ' aria-current="true"' : "";
    return '<div class="shell"' + cur + '><button type="button" class="shell-main" data-shell="' + esc(x.id) + '"><span class="sh-ic">' + TERM_SVG + '</span><span class="sh-t"><b>Shell</b><code>' + esc(home(x.cwd)) + '</code></span></button>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-agent-here="' + esc(x.id) + '">' + esc(hereLabel(true)) + '</button><button type="button" class="btn" data-close-shell="' + esc(x.id) + '">Schließen</button></div></div>';
  }

  // Schlafende Agents (beendet, um RAM zu sparen) stehen als Karten zwischen den anderen, sortiert nach letzter Nachricht
  const sleepers = () => (S.sleeping || []).map(x => ({ ...x, id: "zz:" + x.sessionId, sleeping: true, kind: x.kind || "claude", status: "idle", since: x.sleptAt }));
  const waitMs = ms => new Promise(r => setTimeout(r, ms));
  async function wake(sid, card) {
    const z = card && card.querySelector(".zz");
    if (card) { if (card.classList.contains("waking")) return; card.classList.add("waking"); if (z) z.textContent = "Wecke auf …"; }
    try {
      const r = await API.post("/api/sleeping/" + enc(sid) + "/wake");
      // Bis herdr den Agent meldet, dauert es einen Moment
      for (let i = 0; i < 40 && !byId(r.pane); i++) { if (i % 4 === 3) refreshState(); await waitMs(250); }
      if (byId(r.pane)) openAgent(r.pane); else toast("Aufgeweckt, erscheint gleich in der Liste");
    } catch (e) { toast(e.message || "Aufwecken ging nicht"); if (card) { card.classList.remove("waking"); if (z) z.textContent = "Schläft"; } }
  }

  function renderConn() {
    const bar = $("#connbar");
    const msg = !wsOnline && loaded ? "Verbinde neu …" : !S.ok && loaded ? "Keine Verbindung zu herdr" : "";
    bar.textContent = msg;
    bar.hidden = !msg;
  }

  function renderList() {
    const c = { blocked: 0, working: 0, done: 0, idle: 0 };
    S.agents.forEach(a => c[shown(a)]++);
    const countsHTML = ["blocked", "working", "done", "idle"].map(s =>
      '<button type="button" class="count" data-filter="' + s + '" aria-pressed="' + (state.filter === s) + '"><span class="dot ' + s + '"></span><span class="n">' + c[s] + '</span>' + SHORT[s] + '</button>').join("");
    keepFocus($("#counts"), () => { if ($("#counts").innerHTML !== countsHTML) $("#counts").innerHTML = countsHTML; });
    // Abo-Verbrauch wie im Entwurf: 5 Stunden und Woche, mit Zeitpunkt des Zurücksetzens
    const U = S.usage, qw = (label, w) => {
      if (!w) return "";
      const d = new Date(w.resetsAt), soon = w.resetsAt - Date.now() < 86400000;
      const when = soon ? d.toLocaleTimeString(I18N.locale(), { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString(I18N.locale(), { weekday: "short" }) + " " + d.toLocaleTimeString(I18N.locale(), { hour: "2-digit", minute: "2-digit" });
      return '<span class="q" title="Zurückgesetzt ' + esc(when) + '">' + label + ' <span class="mini' + (w.pct >= 80 ? " hot" : "") + '"><i style="width:' + w.pct + '%"></i></span>' + w.pct + ' %<small>' + esc(when) + '</small></span>';
    };
    // Je Abo eine Zeile: Claude (Statuszeile) und ChatGPT (aus den Codex-Verläufen)
    const C = S.usageCodex, line = (name, u) => '<div class="qline"><span>' + name + '</span>' + (qw("5 h", u.five) || '<span class="q"></span>') + (qw("Woche", u.week) || '<span class="q"></span>') + '</div>';
    $("#quota").innerHTML = (U ? line("Claude", U) : "") + (C ? line("ChatGPT", C) : "");
    $("#quota").hidden = !U && !C;
    $("#tabBadge").textContent = c.blocked;
    $("#tabBadge").hidden = !c.blocked;
    $("#counts").hidden = state.list === "projects";
    $("#q").placeholder = state.list === "projects" ? "Projekt suchen" : "Projekt oder Thema suchen";

    const q = state.q.toLowerCase();
    const textMatch = a => !q || (a.title + " " + a.project + " " + projDir(a)).toLowerCase().includes(q);
    let h = "";
    if (!loaded) h = '<div class="loading">Lade …</div>';
    else if (state.list === "projects" && state.project) {
      const dir = state.project;
      const all = S.agents.filter(a => projDir(a) === dir);
      const g = all.filter(textMatch).sort((x, y) => RANK[shown(x)] - RANK[shown(y)]).concat(sleepers().filter(x => projDir(x) === dir && textMatch(x)).sort((x, y) => recency(y) - recency(x)));
      const sh = S.shells.filter(x => projDir(x) === dir);
      h += '<div class="crumb"><button type="button" data-projects-back><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m15 18-6-6 6-6"/></svg>Alle Projekte</button></div>' +
        '<h2 class="space-h" data-noi18n>' + esc(projName(dir)) + '</h2><div class="space-sub"><span data-noi18n>' + esc(home(dir)) + '</span> · ' + esc(countText(all.length, sh.length)) + '</div>';
      if (g.length) h += '<div class="section-h"><span>Agents</span></div><div class="list">' + g.map(a => cardHTML(a)).join("") + '</div>';
      if (all.length && !g.length) h += '<div class="empty" data-noi18n>' + esc(T("Kein Agent passt zu „{q}“.", { q: state.q })) + '</div>';
      if (sh.length) h += '<div class="section-h"><span>Shells</span></div><div class="list">' + sh.map(shellHTML).join("") + '</div>';
      if (!all.length && !sh.length) h += '<div class="emptyspace">' + TERM_SVG + '<b>Hier läuft nichts mehr</b><span>In diesem Projekt ist kein Fenster offen.</span><div class="btnrow"><button type="button" class="btn primary" data-new>Agent starten</button></div></div>';
      else h += '<div class="space-actions"><button type="button" class="btn ghost danger" data-close-project="' + esc(dir) + '">Projekt beenden</button></div>';
    } else if (state.list === "projects") {
      const dirs = [...new Set([...S.agents, ...S.shells, ...sleepers()].map(projDir).filter(Boolean))];
      const rank = d => { const g = S.agents.filter(a => projDir(a) === d); return g.length ? Math.min(...g.map(a => RANK[shown(a)])) : (S.shells.some(x => projDir(x) === d) ? 8 : 9); };
      const ids = dirs.filter(d => !q || d.toLowerCase().includes(q) || S.agents.some(a => projDir(a) === d && textMatch(a)));
      ids.sort((x, y) => rank(x) - rank(y) || projName(x).localeCompare(projName(y), "de"));
      h += '<div class="spaces">' + ids.map(d => {
        const g = S.agents.filter(a => projDir(a) === d);
        const sh = S.shells.filter(x => projDir(x) === d);
        const zz = sleepers().filter(x => projDir(x) === d).length;
        const c2 = { blocked: 0, working: 0, done: 0 };
        g.forEach(a => { const s = shown(a); if (s in c2) c2[s]++; });
        const pills = ["blocked", "working", "done"].filter(s => c2[s]).map(s => '<span class="pill ' + s + '">' + c2[s] + " " + SHORT[s] + '</span>').join("");
        const rest = g.length ? '<span class="pill">alle bereit</span>' : (sh.length ? '<span class="pill">nur Shell</span>' : (zz ? '<span class="pill">schläft</span>' : '<span class="pill">leer</span>'));
        return '<button type="button" class="space' + (c2.blocked ? " has-blocked" : "") + (g.length ? "" : " dim") + '" data-project="' + esc(d) + '"><span class="nm" data-noi18n>' + esc(projName(d)) + '</span><span class="n">' + esc(countText(g.length, sh.length)) + '</span>' +
          '<span class="pr" data-noi18n>' + esc(home(d)) + '</span>' +
          '<span class="st">' + (pills || rest) + '</span></button>';
      }).join("") + '</div>';
      if (!ids.length) h = '<div class="empty" data-noi18n>' + esc(q ? T("Kein Projekt passt zu „{q}“.", { q: state.q }) : T("Keine Projekte.")) + '</div>';
    } else {
      // Statusfilter zeigt nur laufende Agents, ohne Filter stehen die schlafenden mit in der Liste
      const all = S.agents.filter(a => textMatch(a) && (!state.filter || shown(a) === state.filter)).concat(state.filter ? [] : sleepers().filter(textMatch));
      const pinned = all.filter(a => a.pinned).sort((x, y) => recency(y) - recency(x));
      const list = all.filter(a => !a.pinned);
      const grp = store.get("group", "status");
      h += briefHTML();
      h += '<div class="groupby" role="group" aria-label="Gruppieren"><button type="button" data-group="status" aria-pressed="' + (grp !== "project") + '">Nach Status</button><button type="button" data-group="project" aria-pressed="' + (grp === "project") + '">Nach Projekt</button></div>';
      if (pinned.length) h += '<div class="section-h"><span>Angeheftet</span></div><div class="list">' + pinned.map(a => cardHTML(a)).join("") + '</div>';
      if (grp === "project") {
        // Zuletzt aktives Projekt oben, in der Gruppe der zuletzt aktive Agent oben
        const by = new Map();
        list.forEach(a => { if (!by.has(a.project)) by.set(a.project, []); by.get(a.project).push(a); });
        const recent = g => Math.max(0, ...g.map(recency));
        [...by.entries()].sort((x, y) => recent(y[1]) - recent(x[1]) || x[0].localeCompare(y[0], "de")).forEach(([p, g]) => {
          g.sort((x, y) => recency(y) - recency(x));
          h += '<div class="proj-h"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg><span class="pname" data-noi18n>' + esc(p) + '</span><span class="pn">' + g.length + '</span></div><div class="list">' + g.map(a => cardHTML(a, true)).join("") + '</div>';
        });
      } else ["blocked", "working", "done", "idle"].forEach(s => {
        const g = list.filter(a => shown(a) === s).sort((x, y) => recency(y) - recency(x));
        if (!g.length) return;
        h += '<div class="section-h"><span>' + ST[s] + '</span>' + (s === "done" ? '<button type="button" data-clear>Als gesehen markieren</button>' : "") + '</div><div class="list">' + g.map(a => cardHTML(a)).join("") + '</div>';
      });
      if (!all.length) h += '<div class="empty">' + (q || state.filter ? 'Kein Agent passt.' : "Gerade läuft kein Agent. Starte einen mit dem Plus.") + '</div>';
      h += tsearchHTML();
    }
    keepFocus($("#listBody"), () => { $("#listBody").innerHTML = h; });
  }

  // Bildpfade in eigenen Nachrichten wie in der Konsole als [Bild N] zeigen
  const IMG_PATH = /(?:Bild:\s*)?(\/[^\s"'<>]+\.(?:png|jpe?g|gif|webp|heic|heif))\b/gi;
  // Angehängte Dateien liegen in <uploads>/<Zeitstempel>/<Name>: als Dateiname zeigen, Antippen lädt sie herunter
  const FILE_PATH = /\/[^\s"'<>]*\/uploads\/\d{4}-\d\d-\d\dT[\d-]+Z(?:-\d+)?\/([^\s"'<>/]+)/;
  // Anklickbar: öffnet das Bild groß
  function imgHTML(s) {
    let out = "", last = 0, n = 0, m;
    s = String(s);
    const re = new RegExp(FILE_PATH.source + "|" + IMG_PATH.source, "gi");
    while ((m = re.exec(s))) {
      out += esc(s.slice(last, m.index));
      if (m[1]) out += '<a class="imgref fileref" href="/api/file?path=' + encodeURIComponent(m[0]) + '" download="' + esc(m[1]) + '">📎 ' + esc(m[1]) + '</a>';
      else out += '<button type="button" class="imgref" data-img="' + esc(m[2]) + '">[Bild ' + ++n + ']</button>';
      last = re.lastIndex;
    }
    return out + esc(s.slice(last));
  }
  function showImage(path) {
    $("#sheetHost").innerHTML = '<div class="lightbox" role="dialog" aria-label="Bild"><img alt="Angehängtes Bild" src="/api/image?path=' + encodeURIComponent(path) + '"><button type="button" class="lbx" data-close-btn aria-label="Schließen">✕</button></div>';
    const img = $("#sheetHost .lightbox img");
    if (img) img.onerror = () => { const l = $("#sheetHost .lightbox"); if (l) l.innerHTML = '<div class="lbmiss">Bild nicht mehr vorhanden</div><button type="button" class="lbx" data-close-btn aria-label="Schließen">✕</button>'; };
  }
  // Platzhalter [Bild N] und [Datei N] im Eingabefeld als Ganzes löschen (Backspace dahinter oder Entf davor)
  function delImgToken(ta, back) {
    const pos = ta.selectionStart;
    if (pos !== ta.selectionEnd) return false;
    const re = /\[(?:Bild|Datei) (\d+)\]/g; let m;
    while ((m = re.exec(ta.value))) {
      const a = m.index, b = a + m[0].length;
      if (back ? (pos > a && pos <= b) : (pos >= a && pos < b)) {
        let before = ta.value.slice(0, a), after = ta.value.slice(b);
        if ((!before || / $/.test(before)) && after[0] === " ") after = after.slice(1);
        else if (/ $/.test(before) && !after) before = before.slice(0, -1);
        ta.value = before + after;
        ta.setSelectionRange(before.length, before.length);
        const key = state.shell ? "s:" + state.shell : state.agent;
        if (imgs[key]) { delete imgs[key][m[1]]; store.set("imgs", imgs); }
        if (key) { drafts[key] = ta.value; store.set("drafts", drafts); }
        autoGrow(ta);
        return true;
      }
    }
    return false;
  }
  // Angehängte Bilder und Dateien im Eingabefeld: Platzhalter [Bild N] bzw. [Datei N] (eine Zählung), beim Senden durch den Pfad ersetzt
  const imgs = store.get("imgs", {});
  const uploading = {};   // Agent -> laufende Uploads
  const withPaths = (key, v) => v.replace(/\[(?:Bild|Datei) (\d+)\](?=(\S?))/g, (m, n, next) => { const p = imgs[key] && imgs[key][n]; return p ? p + (next ? " " : "") : m; });

  // Feed
  // Zeit einer Nachricht: von heute nur die Uhrzeit, sonst mit Datum; ohne Zeit (ältere Verläufe) nichts
  function msgTime(at) {
    if (!at) return "";
    const d = new Date(at), now = new Date(), o = { hour: "2-digit", minute: "2-digit" };
    if (d.toDateString() !== now.toDateString()) { o.day = "2-digit"; o.month = "2-digit"; if (d.getFullYear() !== now.getFullYear()) o.year = "numeric"; }
    return '<time class="msgtime" datetime="' + d.toISOString() + '" data-noi18n>' + esc(d.toLocaleString(I18N.locale(), o)) + '</time>';
  }
  function itemHTML(x, speakable) {
    if (x.t === "user") return '<div class="msg-user">' + imgHTML(x.v) + msgTime(x.at) + '</div>';
    if (x.t === "bash") {
      const tm = x.at ? new Date(x.at).toLocaleTimeString(I18N.locale(), { hour: "2-digit", minute: "2-digit" }) : "";
      const out = [x.out || "", x.err || ""].filter(Boolean).join("\n"), n = out ? out.split("\n").length : 0;
      const body = x.out === undefined ? '<div class="bash-run">läuft …</div>'
        : !out ? '<div class="bash-run">keine Ausgabe</div>'
        : '<details class="bash-out"' + detAttr("b" + hashStr(x.cmd + "|" + (x.at || "")), n <= 8) + '><summary>' + esc(PL(n, "Ausgabe, {n} Zeile", "Ausgabe, {n} Zeilen") + (x.more ? ", " + PL(x.more, "{n} ältere ausgeblendet", "{n} ältere ausgeblendet") : "")) + '</summary>' +
          (x.out ? '<pre>' + esc(x.out) + '</pre>' : "") + (x.err ? '<pre class="err">' + esc(x.err) + '</pre>' : "") + '</details>';
      return '<div class="msg-bash"><div class="bash-cmd"><code>' + esc(x.cmd.startsWith("!") ? x.cmd : "! " + x.cmd) + '</code>' + (tm ? '<small>' + tm + '</small>' : "") + '</div>' + body + '</div>';
    }
    if (x.t === "text") {
      // Zitieren an jeder Antwort, Vorlesen an der letzten einer Runde
      const k = hashStr(x.v); delete quoteTexts[k]; quoteTexts[k] = x.v; cap(quoteTexts, 600);
      let btns = '<button type="button" class="speakbtn quotebtn" data-quote="' + k + '" title="Zitieren und antworten (markierter Teil oder ganze Antwort)" aria-label="Zitieren" data-i18n>' + QUOTE_SVG + '</button>';
      if (speakable && SPEAK) {
        delete speakTexts[k]; speakTexts[k] = x.v; cap(speakTexts, 600);
        btns = '<button type="button" class="speakbtn' + (speaking === k ? " on" : "") + '" data-speak="' + k + '" title="' + (speaking === k ? "Vorlesen stoppen" : "Vorlesen") + '" aria-label="Vorlesen" data-i18n>' + SPEAK_SVG + '</button>' + btns;
      }
      return '<div class="msg-text" data-qk="' + k + '">' + mdText(x.v) + btns + msgTime(x.at) + '</div>';
    }
    if (x.t === "compact") return '<details class="compact"' + detAttr("c" + hashStr(x.v || ""), false) + '><summary><span>' + (x.trigger === "manual" ? "Unterhaltung komprimiert" : "Unterhaltung automatisch komprimiert") + '</span><small>Zusammenfassung</small></summary><div class="msg-text">' + mdText(x.v || "") + '</div></details>';
    const tk = x.t === "tool" ? browserTool(x.k) : null;
    if (tk) {
      return '<div class="tool btool"><span class="k">' + GLOBE_SVG + esc(BROWSER_VERB[tk] || tk) + '</span><code>' + esc(x.a) + '</code>' + (x.s === "ok" ? '<span class="ok">✓</span>' : x.s === "err" ? '<span class="err">Fehler</span>' : '<span class="run">läuft</span>') +
        (S.browser ? '<button type="button" class="blive" data-open-browser title="Browser live ansehen">Live</button>' : "") + '</div>';
    }
    if (x.t === "tool") return '<div class="tool"><span class="k">' + esc(x.k) + '</span><code>' + esc(x.a) + '</code>' + (x.s === "ok" ? '<span class="ok">✓</span>' : x.s === "err" ? '<span class="err">Fehler</span>' : '<span class="run">läuft</span>') + '</div>';
    if (x.t === "diff") return diffHTML(x, false);
    return "";
  }
  function diffHTML(x, withComment, file) {
    // Im Chat kurz und untereinander, im Tab Änderungen vollständig in der gewählten Ansicht
    const lines = withComment ? x.lines : x.lines.slice(0, 40), more = (x.more || 0) + x.lines.length - lines.length;
    return '<div class="diff"><div class="h"><span class="k" style="font-weight:600">' + (/^@@ -0,0 /.test(x.lines[0] || "") ? "Neu" : "Bearbeitet") + '</span><code>' + esc(home(x.f)) + '</code><span class="add">+' + x.add + '</span><span class="del">−' + x.del + '</span>' + (withComment ? '<button type="button" data-comment="' + esc(home(x.f)) + '">Kommentieren</button>' : "") + '</div>' +
      diffBody(lines, withComment ? diffMode() : "unified", file) + (more > 0 ? '<div class="hint gdpad">' + esc(PL(more, "… und {n} weitere Zeile", "… und {n} weitere Zeilen")) + '</div>' : "") + '</div>';
  }
  // Diff-Ansicht: "split" (vorher links, nachher rechts) oder "unified" (untereinander). Ohne Wahl: breit nebeneinander.
  const diffMode = () => store.get("diffMode", null) || (innerWidth >= 900 ? "split" : "unified");
  // Unified-Diff (git oder Sitzung) in Zeilen zerlegen: Abschnitt, Kontext, Änderung (gelöschte und neue Zeile paarweise)
  function diffRows(lines) {
    const rows = []; let o = null, n = null, del = [], add = [];
    const flush = () => { for (let i = 0; i < Math.max(del.length, add.length); i++) rows.push({ t: "c", l: del[i] || null, r: add[i] || null }); del = []; add = []; };
    for (const l of lines) {
      const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(l);
      if (h) { flush(); o = +h[1]; n = +h[2]; rows.push({ t: "h", v: h[3].trim() }); continue; }
      if (l.startsWith("\\")) continue;
      if (l[0] === "-") { del.push({ n: o != null ? o++ : null, v: l.slice(1) }); continue; }
      if (l[0] === "+") { add.push({ n: n != null ? n++ : null, v: l.slice(1) }); continue; }
      flush(); rows.push({ t: "s", l: { n: o != null ? o++ : null, v: l.slice(1) }, r: { n: n != null ? n++ : null, v: l.slice(1) } });
    }
    flush(); return rows;
  }
  // Geänderte Wörter markieren (LCS über Wörter, Leerraum und Zeichen); bei kaum Gemeinsamkeit bleibt die Zeile ohne Markierung
  function wordDiff(a, b) {
    const ta = a.match(/\w+|\s+|[^\w\s]/g) || [], tb = b.match(/\w+|\s+|[^\w\s]/g) || [], m = ta.length, n = tb.length;
    if (!m || !n || m * n > 60000) return [esc(a), esc(b)];
    const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
    for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) dp[i][j] = ta[i] === tb[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    if (dp[0][0] * 3 < Math.max(m, n)) return [esc(a), esc(b)];
    let i = 0, j = 0, A = "", B = "";
    while (i < m || j < n) {
      if (i < m && j < n && ta[i] === tb[j]) { A += esc(ta[i++]); B += esc(tb[j++]); }
      else if (j >= n || (i < m && dp[i + 1][j] >= dp[i][j + 1])) A += "<mark>" + esc(ta[i++]) + "</mark>";
      else B += "<mark>" + esc(tb[j++]) + "</mark>";
    }
    return [A.replace(/<\/mark><mark>/g, ""), B.replace(/<\/mark><mark>/g, "")];
  }
  // file: Pfad für Zeilenkommentare (Review); ohne file sind die Zeilen nicht antippbar
  function diffBody(lines, mode, file) {
    const rows = diffRows(lines), num = v => v == null ? "" : String(v);
    if (!rows.length) return "";
    const pair = r => r.l && r.r ? wordDiff(r.l.v, r.r.v) : [r.l ? esc(r.l.v) : "", r.r ? esc(r.r.v) : ""];
    // Review: Zeile antippbar machen (Art, Nummer, Inhalt) und vorhandene Kommentare darunter zeigen
    const cms = file ? reviewOf(state.agent).filter(c => c.f === file) : [];
    const hit = (k, x) => x ? cms.filter(c => c.k === k && c.n === x.n && c.line === x.v) : [];
    const rv = (k, x, extra) => file && x ? ' data-rvk="' + k + '" data-rvn="' + esc(num(x.n)) + '" data-rvl="' + esc(x.v) + '" data-rvf="' + esc(file) + '"' + (hit(k, x).length ? ' class="' + (extra ? extra + " " : "") + 'rvon"' : extra ? ' class="' + extra + '"' : "") : extra ? ' class="' + extra + '"' : "";
    const cmRows = (list, span) => list.map(c => '<tr class="rvc"><td colspan="' + span + '"><span class="rvt" data-noi18n>' + esc(c.text) + '</span><button type="button" class="rvdel" data-rvdel="' + esc(c.id) + '" data-i18n title="Kommentar löschen" aria-label="Kommentar löschen">×</button></td></tr>').join("");
    let h = "";
    if (mode === "split") {
      for (const r of rows) {
        if (r.t === "h") { h += '<tr class="hk"><td colspan="4">' + (r.v ? esc(r.v) : "⋯") + '</td></tr>'; continue; }
        if (r.t === "s") { h += '<tr' + rv(" ", r.r) + '><td class="ln">' + num(r.l.n) + '</td><td>' + esc(r.l.v) + '</td><td class="ln">' + num(r.r.n) + '</td><td>' + esc(r.r.v) + '</td></tr>' + cmRows(hit(" ", r.r), 4); continue; }
        const [A, B] = pair(r), cl = r.l ? "m" : "e", cr = r.r ? "p" : "e";
        h += '<tr><td' + rv("-", r.l, "ln " + cl) + '>' + (r.l ? num(r.l.n) : "") + '</td><td' + rv("-", r.l, cl) + '>' + A + '</td><td' + rv("+", r.r, "ln " + cr) + '>' + (r.r ? num(r.r.n) : "") + '</td><td' + rv("+", r.r, cr) + '>' + B + '</td></tr>' +
          cmRows(hit("-", r.l).concat(hit("+", r.r)), 4);
      }
      return '<div class="dwrap"><table class="dt split"><colgroup><col class="lnc"><col><col class="lnc"><col></colgroup>' + h + '</table></div>';
    }
    // Untereinander: je Änderungsblock erst alle alten, dann alle neuen Zeilen, Wortmarkierung über die Paare
    for (let k = 0; k < rows.length; k++) {
      const r = rows[k];
      if (r.t === "h") { h += '<tr class="hk"><td colspan="3">' + (r.v ? esc(r.v) : "⋯") + '</td></tr>'; continue; }
      if (r.t === "s") { h += '<tr' + rv(" ", r.r) + '><td class="ln">' + num(r.l.n) + '</td><td class="ln">' + num(r.r.n) + '</td><td> ' + esc(r.l.v) + '</td></tr>' + cmRows(hit(" ", r.r), 3); continue; }
      const blk = []; while (k < rows.length && rows[k].t === "c") blk.push(rows[k++]); k--;
      const ps = blk.map(pair);
      blk.forEach((b, i) => { if (b.l) h += '<tr' + rv("-", b.l) + '><td class="ln m">' + num(b.l.n) + '</td><td class="ln m"></td><td class="m">-' + ps[i][0] + '</td></tr>' + cmRows(hit("-", b.l), 3); });
      blk.forEach((b, i) => { if (b.r) h += '<tr' + rv("+", b.r) + '><td class="ln p"></td><td class="ln p">' + num(b.r.n) + '</td><td class="p">+' + ps[i][1] + '</td></tr>' + cmRows(hit("+", b.r), 3); });
    }
    return '<div class="dwrap"><table class="dt uni"><colgroup><col class="lnc"><col class="lnc"><col></colgroup>' + h + '</table></div>';
  }
  // Tipp des Plugins "You should know": Text, Erklärung zum Aufklappen, Knöpfe wie im Terminal (1, 2, 0 ...)
  // Von einem Plugin verworfene Nachricht (cache-tax bei kaltem Cache): Claude Code behält den Text nicht, die App schon
  function dropHTML(x) {
    return '<div class="tipcard dropcard"><div class="tiph"><span class="spark">⏸</span>' + esc(x.title) + '</div>' +
      (x.msg ? '<div class="dropq" data-noi18n>' + esc(x.msg) + '</div>' : "") + '<div class="tipt">' + esc(x.text) + '</div>' +
      (x.msg ? '<div class="btnrow"><button type="button" class="btn primary" data-dropsend>Trotzdem senden' + (x.cost ? " (≈ " + esc(x.cost) + ")" : "") + '</button><button type="button" class="btn" data-dropno>Nicht senden</button></div>'
        : '<div class="hint">Die Nachricht wurde im Terminal getippt oder ist der App nicht mehr bekannt. Schreib sie nochmal und sende, dann geht sie durch.</div><div class="btnrow"><button type="button" class="btn" data-dropno>Ausblenden</button></div>') + '</div>';
  }
  const TIP_LABEL = { "Learn more": "Mehr erfahren", "Knew this already": "Wusste ich schon", "Dismiss": "Ausblenden", "Understood": "Verstanden", "Chat in main session": "Im Chat besprechen" };
  const tipOpen = {};
  function tipHTML(t) {
    const a = byId(state.agent) || { id: "" }, opts = t.options || [];
    // "Wusste ich schon" bzw. "Verstanden" blendet den Tipp schon aus, "Ausblenden" daneben wäre doppelt
    const ack = opts.some(o => /^(Knew this already|Understood)$/i.test(o.label));
    const ex = t.explanation ? t.explanation.split("\n").map(l => l.trim()).filter(Boolean).map(l => /^[*-]\s+/.test(l) ? "<li>" + md(l.replace(/^[*-]\s+/, "")) + "</li>" : "<p>" + md(l) + "</p>").join("").replace(/(<li>.*?<\/li>)+/gs, m => "<ul>" + m + "</ul>") : "";
    return '<div class="tipcard"><div class="tiph"><span class="spark">✦</span>' + (t.tag ? '<span data-noi18n>' + esc(t.tag) + '</span>' : "Hinweis") + '</div><div class="tipt" data-noi18n>' + md(t.line) + '</div>' +
      (ex ? '<details class="tipx"' + (tipOpen[a.id] ? " open" : "") + ' data-tipx="' + esc(a.id) + '"><summary>Erklärung</summary><div data-noi18n>' + ex + '</div></details>' : "") +
      (opts.length ? '<div class="btnrow">' + opts.filter(o => !(ex && /^Learn more$/i.test(o.label)) && !(ack && /^Dismiss$/i.test(o.label))).map((o, i) => '<button type="button" class="btn' + (i === 0 ? " primary" : "") + '" data-tipkey="' + esc(o.key) + '">' + esc(TIP_LABEL[o.label] || o.label) + '</button>').join("") +
        // "Mehr erfahren" entfällt, wenn die Erklärung schon aufklappbar ist. Besprechen geht immer.
        (opts.some(o => /^Chat in main session$/i.test(o.label)) ? "" : '<button type="button" class="btn" data-tipchat>Im Chat besprechen</button>') + '</div>'
        : '<div class="hint">Lade Auswahl …</div>') + '</div>';
  }
  // MCP-Anmeldung: Link öffnen, bestätigen, danach die Adresse aus der Adresszeile hier einfügen
  function authHTML(au) {
    const href = webUrl(au.url) ? (IOS_APP ? "x-safari-" : "") + webUrl(au.url) : "#";
    return '<div class="perm authcard"><div class="q"><span data-noi18n>' + esc(T("{server} anmelden", { server: au.server })) + '</span><small>MCP-Dienst braucht eine Anmeldung im Browser</small></div>' +
      '<div class="opts"><a class="btn primary" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">Anmeldung öffnen</a></div>' +
      (au.paste ? '<ol class="authsteps"><li>Oben auf „Anmeldung öffnen“ tippen und den Zugriff bestätigen.</li><li>Danach zeigt der Browser eine Fehlerseite (localhost). Das ist normal.</li><li>Die komplette Adresse aus der Adresszeile kopieren, unten ins Eingabefeld einfügen und senden.</li></ol>' : '<div class="hint">Nach dem Bestätigen im Browser geht es hier von selbst weiter.</div>') +
      '<div class="btnrow"><button type="button" class="btn ghost" data-authcancel>Anmeldung abbrechen</button></div></div>';
  }
  // Offenes Menü im Terminal (z. B. /mcp): Inhalt zeigen und mit Tasten bedienen
  function panelHTML(p) {
    const K = [["left", "←"], ["up", "↑"], ["down", "↓"], ["right", "→"], ["enter", "Enter"], ["tab", "Tab"], ["esc", "Esc"]];
    return '<div class="perm panelcard"><div class="q">Menü im Terminal<small' + (p.footer ? " data-noi18n" : "") + '>' + esc(p.footer || "Mit den Pfeiltasten bedienen, Esc schließt") + '</small></div><pre>' + esc(p.text) + '</pre>' +
      '<div class="btnrow">' + K.map(([k, l]) => '<button type="button" class="btn" data-pkey="' + k + '">' + l + '</button>').join("") + '</div></div>';
  }
  // Countdown "wird automatisch abgelehnt": Ende einmal je Dialog merken, die Uhr läuft dann lokal, ohne neu zu zeichnen
  const autoEnd = {};
  const mmss = s => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  function autoBlockHTML(d) {
    if (d.autoBlock == null) return "";
    const end = autoEnd[d.hash] || (autoEnd[d.hash] = Date.now() + d.autoBlock * 1000);
    cap(autoEnd, 100);
    const left = Math.max(0, Math.round((end - Date.now()) / 1000));
    const [pre, post] = T("⚠ Wird in {zeit} automatisch abgelehnt").split("{zeit}");
    return '<div class="autoblock" data-noi18n>' + esc(pre) + '<span class="cd" data-end="' + Number(end) + '">' + mmss(left) + '</span>' + esc(post || "") + '</div>';
  }
  function dialogHTML(d, a) {
    if (d.kind === "trust") {
      // Erster Start in einem Ordner: der Agent fragt, ob er dem Ordner vertrauen darf
      return '<div class="perm trust"><div class="q">Diesem Ordner vertrauen?<small data-noi18n>' + esc(T("{agent} darf hier Dateien lesen, ändern und Befehle ausführen", { agent: kindName(a) })) + '</small></div>' + (d.detail ? '<code>' + esc(d.detail) + '</code>' : "") +
        '<div class="opts"><button type="button" class="primary" data-opt="2" data-hash="' + esc(d.hash) + '">Ja, vertrauen</button><button type="button" data-opt="1" data-hash="' + esc(d.hash) + '">Nein, beenden</button></div></div>';
    }
    if (d.kind === "question") {
      // Mehrfachauswahl: Freitext-Zeile nur verstecken, solange dort noch kein eigener Text steht
      const hideFree = i => i + 1 === d.freeText && (!d.multi || /^Type something\.?$/i.test(d.options[i]));
      const opts = d.options.map((o, i) => ({ o, i, desc: (d.descs || [])[i] || "" })).filter(x => !hideFree(x.i));
      // Mehrere Teilfragen: Fortschritt und Reiter (beantwortete abgehakt), statt der rohen Reiterzeile aus dem Terminal
      const tabs = d.tabs && d.tabs.length > 1
        ? '<div class="qstep">' + esc(T("Frage {n} von {m}", { n: d.step + 1, m: d.tabs.length })) + '</div><div class="qtabs" data-noi18n>' + d.tabs.map((t, i) => '<span class="' + (i === d.step ? "cur" : t.done ? "done" : "") + '">' + (t.done && i !== d.step ? "✓ " : "") + esc(t.label) + '</span>').join("") + '</div>'
        : "";
      return '<div class="perm ask-q">' + tabs + '<div class="q">' + (d.question ? '<span data-noi18n>' + esc(d.question) + '</span>' : "Frage") + (d.title && !tabs ? '<small data-noi18n>' + esc(d.title) + '</small>' : "") + '</div>' +
        '<div class="opts' + (d.multi ? ' multi' : "") + '">' + opts.map(x => {
          const box = d.multi && d.checked && x.i + 1 <= (d.submitAt || d.options.length);
          const on = box && d.checked[x.i];
          return '<button type="button" class="' + (on ? "on" : "") + '" data-opt="' + (x.i + 1) + '" data-hash="' + esc(d.hash) + '"' + (box ? ' aria-pressed="' + on + '"' : "") + '><kbd>' + (box ? (on ? "☑" : "☐") : x.i + 1) + '</kbd><span class="ot" data-noi18n>' + esc(x.o) + (x.desc ? '<small>' + esc(x.desc) + '</small>' : "") + '</span></button>';
        }).join("") + '</div>' +
        (d.multi ? '<div class="opts"><button type="button" class="primary" data-opt="submit" data-hash="' + esc(d.hash) + '">' + (d.tabs && d.step < d.tabs.length - 1 ? "Weiter zur nächsten Frage" : "Auswahl absenden") + '</button></div>' : "") +
        (d.freeText ? '<div class="hint">' + (d.multi ? "Mehrere antippen, dann absenden. Eigene Antwort unten ins Eingabefeld schreiben und senden, sie wird mit angehakt." : "Oder eigene Antwort unten ins Eingabefeld schreiben und senden.") + '</div>' : "") + '</div>';
    }
    return '<div class="perm"><div class="q">' + (d.question ? '<span data-noi18n>' + esc(d.question) + '</span>' : "Freigabe nötig") + (d.title ? '<small data-noi18n>' + esc(d.title) + '</small>' : "") + '</div>' + (d.detail ? '<code>' + esc(d.detail) + '</code>' : "") + autoBlockHTML(d) +
      '<div class="opts">' + d.options.map((o, i) => '<button type="button" data-opt="' + (i + 1) + '" data-hash="' + esc(d.hash) + '"><kbd>' + (i + 1) + '</kbd><span data-noi18n>' + esc(o) + '</span></button>').join("") + '</div></div>';
  }
  function fmtDur(s) {
    s = Math.max(0, Math.floor(s));
    if (s < 60) return T("{s} s", { s });
    if (s < 3600) return T("{m} Min {s} s", { m: Math.floor(s / 60), s: s % 60 });
    return T("{h} Std {m} Min", { h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60) });
  }
  // Laufende Runde: seit wann, wie viele Tokens, was Claude gerade tut (aus der Statuszeile im Terminal)
  function thinkingHTML(a, F) {
    const sp = F.spinner;
    const start = F.startAt || a.since || Date.now();
    const bits = [];
    if (sp && sp.tokens) bits.push(esc(T("{n} Tokens", { n: I18N.lang === "de" ? String(sp.tokens).replace(".", ",") : String(sp.tokens) })));
    if (sp && sp.note) { const th = /^thought for (\d+)s$/.exec(sp.note); bits.push(esc(sp.note === "thinking" ? T("denkt nach") : th ? T("hat {n} s nachgedacht", { n: Number(th[1]) }) : sp.note)); }
    const [pre, post] = T("Arbeitet seit {dauer}").split("{dauer}");
    return '<div class="thinking" data-noi18n><i></i><i></i><i></i><span>' + esc(pre) + '<span class="dur" data-start="' + Number(start) + '">' + fmtDur((Date.now() - start) / 1000) + '</span>' + esc(post || "") + '</span>' +
      (bits.length ? '<small>' + bits.join(" · ") + '</small>' : "") +
      (usesBrowser(a) && S.browser ? '<button type="button" class="btn blivebtn" data-open-browser>' + GLOBE_SVG + esc(T("Browser live ansehen")) + '</button>' : "") + '</div>';
  }
  // Neue Claude-Sitzung ohne Nachricht: Startkarte statt des rohen Terminals (das bleibt im Tab Terminal)
  function welcomeHTML(a) {
    const w = a.welcome;
    return '<div class="welcomecard">' +
      '<b data-noi18n>' + esc(a.project) + '</b><small data-noi18n>' + esc(home(a.cwd)) + '</small>' +
      '<div class="wmeta"><span data-noi18n>' + esc(w.model) + '</span>' + (w.effort ? '<span>' + esc(EFF[w.effort] || w.effort) + '</span>' : "") + '<span>' + esc((MODE[a.mode] || MODE.default).s) + '</span></div>' +
      '<p data-noi18n>' + esc(T("Bereit. Schreib die erste Nachricht, dann legt {agent} los.", { agent: kindName(a) })) + '</p>' +
      '<small class="wver" data-noi18n>' + esc(KIND_CHIP[a.kind] || "Claude Code") + ' ' + esc(w.version) + (w.plan ? ' · ' + esc(w.plan) : "") + '</small></div>';
  }
  // Schnellantwort: endet die letzte Antwort mit einer Ja/Nein-Frage ("Soll ich …?"), Knöpfe Ja und Nein darunter
  const YESNO = /^(soll|sollen|möchtest|willst|darf|dürfen|kann|können|passt|ist|sind|machen|mache|nehme|nehmen|lege|legen|starte|starten|baue|bauen|räume|übernehme|wollen|magst|hast|habe|gibt|klingt)\b/i;
  function quickQuestion(v) {
    const lines = String(v || "").trim().split("\n").map(l => l.trim()).filter(Boolean);
    const last = (lines[lines.length - 1] || "").replace(/[*_`]/g, "");
    if (!/\?$/.test(last) || last.length > 240) return null;
    const q = last.split(/(?<=[.!:])\s+/).pop();
    return YESNO.test(q) ? q : null;
  }
  // opts: [{label, text}] aus dem antworten-Block der Antwort; sonst Ja/Nein mit der Frage als Zusammenhang
  function quickHTML(opts) {
    return '<div class="quick" data-noi18n>' + opts.map((o, i) => '<button type="button" class="btn' + (i === 0 ? " primary" : "") + '" data-quick="' + esc(o.text) + '" data-qlabel="' + esc(o.label) + '" title="' + esc(o.text) + '">' + esc(o.label) + '</button>').join("") + '</div>';
  }
  const yesNo = q => [{ label: T("Ja"), text: T("Ja (zu: „{q}“)", { q }) }, { label: T("Nein"), text: T("Nein (zu: „{q}“)", { q }) }];
  function feedHTML(a) {
    const F = feeds[a.id];
    if (!F) return '<div class="loading">Lade Verlauf …</div>';
    let h = "", grp = [];
    const seenGk = {};
    const flush = (live) => {
      if (!grp.length) return;
      if (grp.length === 1) { h += itemHTML(grp[0]); grp = []; return; }
      const run = live || grp.some(x => x.s === "run");
      const nd = grp.filter(x => x.t === "diff").length;
      const g0 = grp[0], gk = "w" + hashStr([g0.t, g0.k, g0.a, g0.f].join("|")), gn = (seenGk[gk] = (seenGk[gk] || 0) + 1);
      h += '<details class="work"' + detAttr(gk + "." + gn, run) + '><summary><b>' + (run ? "Arbeitet gerade" : "Hat gearbeitet") + '</b>' + esc(PL(grp.length, "{n} Schritt", "{n} Schritte") + (nd ? " · " + PL(nd, "{n} Datei geändert", "{n} Dateien geändert") : "")) + CHEV + '</summary><div>' + grp.map(itemHTML).join("") + '</div></details>';
      grp = [];
    };
    if (!F.feed.length && a.welcome) h += welcomeHTML(a);
    else if (!F.feed.length && F.screen) h += '<div class="screenfeed">' + esc(F.screen) + '</div>';
    if (!F.feed.length && !F.screen) h += '<div class="empty">Noch kein Verlauf. Schreib die erste Nachricht.</div>';
    // Vorlese-Knopf an der letzten Antwort jeder Runde (danach kommt deine nächste Nachricht oder nichts mehr)
    const endsTurn = i => { for (let j = i + 1; j < F.feed.length; j++) { const t = F.feed[j].t; if (t === "user" || t === "compact") return true; if (t === "text") return false; } return a.status !== "working"; };
    F.feed.forEach((x, i) => { if (x.t === "tool" || x.t === "diff") grp.push(x); else { flush(); h += itemHTML(x, x.t === "text" && endsTurn(i)); } });
    // Die letzte Gruppe gehört zur laufenden Runde, auch wenn gerade kein Werkzeug läuft (Claude denkt zwischen zwei Schritten)
    flush(a.status === "working" && F.feed.length && (F.feed[F.feed.length - 1].t === "tool" || F.feed[F.feed.length - 1].t === "diff"));
    if (a.status === "working") h += thinkingHTML(a, F);
    const lastIt = F.feed[F.feed.length - 1];
    if (lastIt && lastIt.t === "text" && a.status !== "working" && a.status !== "blocked" && !(F.pending || []).length && !(a.queue || []).length) {
      if (lastIt.opts && lastIt.opts.length) h += quickHTML(lastIt.opts);
      else { const q = quickQuestion(lastIt.v); if (q) h += quickHTML(yesNo(q)); }
    }
    // Während der Arbeit geschickt: Claude Code hat sie eingereiht und nimmt sie nach dem laufenden Schritt auf
    (F.pending || []).forEach(v => { h += '<div class="msg-user pending">' + imgHTML(v) + '<small data-i18n>' + esc(T("wartet, {agent} liest sie nach dem laufenden Schritt", { agent: kindName(a) })) + '</small></div>'; });
    if (a.status === "blocked" && a.dialog) h += dialogHTML(a.dialog, a);
    if (F.auth) h += authHTML(F.auth);
    if (F.panel) h += panelHTML(F.panel);
    if (F.tip) h += tipHTML(F.tip);
    if (F.dropped && a.status !== "working") h += dropHTML(F.dropped);
    h += (a.queue || []).map(q => '<div class="queued"><div data-noi18n>' + esc(q.text) + '</div><small>' + (q.at ? esc(T("Wird um {zeit} gesendet", { zeit: whenShort(q.at) })) : esc(T("Wird nach diesem Zug gesendet"))) + '<button type="button" data-qnow="' + esc(q.id) + '">Jetzt senden</button><button type="button" data-qdel="' + esc(q.id) + '">Verwerfen</button></small></div>').join("");
    return h;
  }
  function changesHTML(a) {
    const d = changes[a.id];
    const dm = diffMode();
    let h = '<div class="changes' + (dm === "split" ? " wide" : "") + '"><div class="segw dmode"><button type="button" data-diffmode="split" aria-pressed="' + (dm === "split") + '">Nebeneinander</button><button type="button" data-diffmode="unified" aria-pressed="' + (dm === "unified") + '">Untereinander</button></div>' + reviewBarHTML(a) + gitHTML(a) + '<div class="gsec">In dieser Sitzung</div>';
    if (!d) return h + '<div class="loading">Lade …</div></div>';
    if (!d.length) return h + '<div class="empty">Seit Beginn der Sitzung hat dieser Agent keine Dateien geändert.</div></div>';
    const add = d.reduce((n, x) => n + x.add, 0), del = d.reduce((n, x) => n + x.del, 0);
    return h + '<div class="sum"><b>' + esc(PL(d.length, "{n} Datei", "{n} Dateien")) + '</b><span style="color:var(--done);font-weight:600">+' + add + '</span><span style="color:#d14343;font-weight:600">−' + del + '</span><span class="hint">Bearbeitungen von Claude, nur lesen</span></div>' +
      d.map(x => diffHTML(x, true, relPath(a, x.f))).join("") + '</div>';
  }
  // Review mit Zeilenkommentaren: pro Agent gesammelt (auch über Dateien und Neustarts der App), bis zum Senden
  // Eintrag: { id, f: Datei, k: "+" | "-" | " ", n: Zeilennummer (neuer Stand, bei "-" alter Stand), line: Inhalt, text,
  // home: fester Ordner des Agents, at: angelegt }. Die Pane-ID allein reicht nicht: ein neuer Agent kann dieselbe bekommen.
  const RV_LINE = 500, RV_TEXT = 4000, RV_MAX = 200, RV_KEEP = 7 * 86_400_000;
  const reviews = (() => { const r = store.get("reviews", {}); return r && typeof r === "object" && !Array.isArray(r) ? r : {}; })();
  // Fester Ordner der Pane (cwd wandert mit dem laufenden Befehl); ältere Server kennen nur cwd
  const paneHome = a => (a && (a.home || a.cwd)) || "";
  const reviewOf = id => { const a = id && byId(id), h = paneHome(a); return a && h && Array.isArray(reviews[id]) ? reviews[id].filter(c => c.home === h) : []; };
  const reviewCount = () => Object.values(reviews).reduce((n, l) => n + (Array.isArray(l) ? l.length : 0), 0);
  const relPath = (a, f) => { const h = paneHome(a); return h && f.startsWith(h + "/") ? f.slice(h.length + 1) : home(f); };
  // list: die Kommentare, die zum jetzigen Agent der Pane gehören; die übrigen Einträge der Pane bleiben unberührt
  function saveReviews(id, list) {
    const h = paneHome(byId(id));
    const rest = (Array.isArray(reviews[id]) ? reviews[id] : []).filter(c => c.home !== h);
    const all = rest.concat(list);
    if (all.length) reviews[id] = all; else delete reviews[id];
    store.set("reviews", reviews);
  }
  // Bei jedem Zustand: Kommentare an Panes, auf denen jetzt ein Agent mit anderem Ordner läuft, verwerfen.
  // Panes ohne Agent nur nach 7 Tagen, und nie bei leerem Zustand oder ohne Verbindung zu herdr.
  function pruneReviews(next) {
    if (!next || next.ok === false || !Array.isArray(next.agents) || !next.agents.length) return;
    let changed = false;
    for (const id of Object.keys(reviews)) {
      const list = Array.isArray(reviews[id]) ? reviews[id] : [];
      const a = next.agents.find(x => x.id === id), h = paneHome(a);
      // Einträge einer älteren App ohne Ordner gehören dem Agent, der jetzt auf der Pane läuft
      if (h) list.forEach(c => { if (!c.home) { c.home = h; changed = true; } });
      const keep = list.filter(c => c && (h ? c.home === h : Date.now() - (Number(c.at) || Date.now()) < RV_KEEP));
      if (keep.length !== list.length || !Array.isArray(reviews[id])) changed = true;
      if (keep.length) reviews[id] = keep; else delete reviews[id];
    }
    if (changed) store.set("reviews", reviews);
  }
  function reviewBarHTML(a) {
    const list = reviewOf(a.id);
    if (!list.length) return "";
    return '<div class="rvbar"><div class="rvhint">' + esc(PL(list.length, "{n} Kommentar zu Zeilen", "{n} Kommentare zu Zeilen")) + '</div>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-rv-send>' + esc(T("Review senden ({n})", { n: list.length })) + '</button><button type="button" class="btn ghost" data-rv-clear>Alle verwerfen</button></div></div>';
  }
  // Nachricht an den Agent: je Kommentar Ort, die Diff-Zeile als Zitat und der Kommentar
  function reviewText(list) {
    const loc = c => !c.n ? c.f : c.k === "-" ? T("{datei}, entfernte Zeile {zeile} (alter Stand)", { datei: c.f, zeile: String(c.n) }) : c.f + ":" + c.n;
    return T("Review deiner Änderungen:") + "\n\n" + list.map(c => loc(c) + "\n> " + (c.k === " " ? "" : c.k) + c.line + "\n" + c.text).join("\n\n") + "\n\n" + T("Bitte arbeite die Punkte ab.");
  }
  let rvTarget = null;
  function reviewSheet(t) {
    rvTarget = { agent: state.agent, f: t.dataset.rvf, k: t.dataset.rvk, n: t.dataset.rvn ? Number(t.dataset.rvn) : null, line: t.dataset.rvl };
    const where = rvTarget.n ? (rvTarget.k === "-" ? T("{datei}, entfernte Zeile {zeile} (alter Stand)", { datei: rvTarget.f, zeile: String(rvTarget.n) }) : rvTarget.f + ":" + rvTarget.n) : rvTarget.f;
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter" role="dialog" aria-label="Kommentar zur Zeile"><div class="grab"></div><h2>Kommentar zur Zeile</h2>' +
      '<div class="hint" data-noi18n><code>' + esc(where) + '</code></div>' +
      '<pre class="rvline" data-noi18n>' + esc((rvTarget.k === " " ? " " : rvTarget.k) + rvTarget.line) + '</pre>' +
      '<div class="field"><label for="rvText">Kommentar</label><textarea id="rvText" rows="3" maxlength="4000" placeholder="Was soll der Agent hier ändern?"></textarea></div>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-rv-save style="flex:1">Merken</button><button type="button" class="btn" data-close-btn>Abbrechen</button></div></div></div>';
    const ta = $("#rvText"); if (ta) try { ta.focus(); } catch (_) {}
  }
  function reviewSave() {
    const ta = $("#rvText"), r = rvTarget; if (!ta || !r) return;
    const text = ta.value.trim().slice(0, RV_TEXT), h = paneHome(byId(r.agent));
    if (!text) { toast("Bitte einen Kommentar eintippen"); return; }
    if (!h) { rvTarget = null; closeSheet(); return; }
    if (reviewCount() >= RV_MAX) { toast("Höchstens 200 Kommentare, bitte erst senden oder verwerfen"); return; }
    saveReviews(r.agent, reviewOf(r.agent).concat([{ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), f: r.f, k: r.k, n: r.n, line: String(r.line || "").slice(0, RV_LINE), text, home: h, at: Date.now() }]));
    rvTarget = null; closeSheet(); renderMain();
  }
  function reviewSend() {
    const id = state.agent, list = reviewOf(id); if (!id || !list.length) return;
    act(() => API.post("/api/agents/" + enc(id) + "/prompt", { text: reviewText(list) }), "Review gesendet")
      .then(() => { saveReviews(id, reviewOf(id).filter(c => !list.includes(c))); state.view = "chat"; renderMain(); loadFeed(id); }).catch(() => {});
  }
  // Tippen auf eine Diff-Zeile im Tab Änderungen: Kommentar dazu (nicht beim Markieren von Text)
  document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest(".changes [data-rvk]");
    if (!t || e.target.closest("button, a")) return;
    const sel = window.getSelection && window.getSelection();
    if (sel && !sel.isCollapsed && String(sel).trim()) return;
    reviewSheet(t);
  });
  // Git-Stand des Agent-Ordners (Tab Änderungen): Branch, Push, PR mit CI, geänderte Dateien mit Diff, letzte Commits
  const gits = {};          // pane -> Antwort von /git oder { error }
  const gdiff = {};         // pane + "\0" + Pfad -> { lines, more, binary } | "load" | { error }
  const gitAt = {};
  const BRANCH_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="6" cy="5" r="2.2"/><circle cx="6" cy="19" r="2.2"/><circle cx="18" cy="7" r="2.2"/><path d="M6 7.2v9.6M18 9.2c0 5-7 4-11.2 7.8"/></svg>';
  const PR_STATE = { OPEN: "offen", MERGED: "gemergt", CLOSED: "geschlossen" };
  const KIND_CLS = { neu: "add", unverfolgt: "add", "gelöscht": "del", konflikt: "warn" };
  const COMMIT_PROMPT = "Bitte committe die aktuellen Änderungen in sinnvollen Commits mit passenden Commit-Nachrichten. Noch nicht pushen.";
  const PR_PROMPT = "Bitte pushe den aktuellen Branch und erstelle mit gh einen Pull Request mit passendem Titel und kurzer Beschreibung.";
  async function loadGit(id, force) {
    if (!force && gitAt[id] && Date.now() - gitAt[id] < 3000) return;
    gitAt[id] = Date.now();
    try { gits[id] = await API.get("/api/agents/" + enc(id) + "/git"); } catch (e) { gits[id] = { error: e.message || "Git ging nicht" }; }
    const g = gits[id];
    // Offene Diffs nachladen, verschwundene Dateien zuklappen
    Object.keys(gdiff).filter(k => k.startsWith(id + "\0")).forEach(k => {
      const path = k.slice(id.length + 1);
      if (!g.repo || !g.status.files.some(f => f.path === path)) delete gdiff[k];
      else if (force) loadDiff(id, path, true);
    });
    if (state.agent === id && state.view === "changes") renderMain();
  }
  async function loadDiff(id, path, quiet) {
    const k = id + "\0" + path;
    if (!quiet) { gdiff[k] = "load"; renderMain(); }
    try { gdiff[k] = await API.get("/api/agents/" + enc(id) + "/git/diff?path=" + enc(path)); } catch (e) { gdiff[k] = { error: e.message }; }
    if (state.agent === id && state.view === "changes") renderMain();
  }
  function gdiffHTML(d, path) {
    if (d === "load") return '<div class="loading">Lade Diff …</div>';
    if (d.error) return '<div class="hint gdpad" data-noi18n>' + esc(T(d.error)) + '</div>';
    if (d.binary) return '<div class="hint gdpad">Binärdatei, kein Text-Diff.</div>';
    if (!d.lines.length) return '<div class="hint gdpad">Keine Unterschiede im Inhalt (nur Rechte oder Leerzeichen).</div>';
    return diffBody(d.lines, diffMode(), path) +
      (d.more ? '<div class="hint gdpad">' + esc(PL(d.more, "… und {n} weitere Zeile", "… und {n} weitere Zeilen")) + '</div>' : "");
  }
  function gitHTML(a) {
    const g = gits[a.id];
    if (!g) return '<div class="gitcard"><div class="loading">Lade Git …</div></div>';
    if (g.error) return '<div class="gitcard"><div class="hint" data-noi18n>' + esc(T(g.error)) + '</div></div>';
    if (!g.repo) return '<div class="gitcard"><div class="hint" data-noi18n>' + esc(T("Kein Git-Repository in {ordner}.", { ordner: home(paneHome(a)) })) + '</div></div>';
    const s = g.status, pr = g.pr, ck = pr ? pr.checks : [];
    const canPush = !!s.branch && !s.behind && (s.upstream ? s.ahead > 0 : g.commits.length > 0);
    const cnt = st => ck.filter(c => c.state === st).length;
    let h = '<div class="gitcard"><div class="ghead"><span class="branch">' + BRANCH_SVG + '<b' + (s.branch ? " data-noi18n" : "") + '>' + esc(s.branch || "kein Branch") + '</b></span>' +
      (s.upstream ? (s.ahead ? '<span class="pill working">' + esc(T("{n} zum Pushen", { n: Number(s.ahead) })) + '</span>' : "") + (s.behind ? '<span class="pill blocked">' + esc(T("{n} hinterher", { n: Number(s.behind) })) + '</span>' : "") + (!s.ahead && !s.behind ? '<span class="pill done">aktuell</span>' : "")
        : '<span class="pill">ohne Upstream</span>') +
      '<button type="button" class="iconbtn greload" data-git-reload title="Neu laden"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg></button></div>';
    if (pr) h += (webUrl(pr.url) ? '<a class="prrow" href="' + (IOS_APP ? "x-safari-" : "") + esc(webUrl(pr.url)) + '" target="_blank" rel="noopener noreferrer">' : '<div class="prrow">') + '<span class="prn">#' + esc(pr.number) + '</span><span class="prt">' + esc(pr.title) + '</span>' +
      '<span class="pill' + (pr.state === "OPEN" ? " working" : pr.state === "MERGED" ? " done" : "") + '">' + esc(T(PR_STATE[pr.state] || pr.state) + (pr.draft ? " · " + T("Entwurf") : "")) + '</span>' +
      (ck.length ? '<span class="checks" title="CI-Checks">' + (cnt("fail") ? '<span class="cf">✗ ' + cnt("fail") + '</span>' : "") + (cnt("run") ? '<span class="cr">● ' + cnt("run") + '</span>' : "") + (cnt("ok") ? '<span class="co">✓ ' + cnt("ok") + '</span>' : "") + '</span>' : "") + (webUrl(pr.url) ? '</a>' : '</div>');
    const btns = [];
    if (s.files.length) btns.push('<button type="button" class="btn" data-git-commit>Commit lassen</button>', '<button type="button" class="btn" data-git-selfcommit>Selbst committen</button>');
    if (canPush) btns.push('<button type="button" class="btn primary" data-git-push>Push' + (s.upstream ? " (" + Number(s.ahead) + ")" : "") + '</button>');
    if (g.gh && !pr && s.branch && !/^(main|master)$/.test(s.branch)) btns.push('<button type="button" class="btn" data-git-pr>PR erstellen lassen</button>');
    if (btns.length) h += '<div class="btnrow gbtns">' + btns.join("") + '</div>';
    h += '<div class="gsec">' + esc(s.files.length ? PL(s.files.length, "{n} Datei geändert", "{n} Dateien geändert") : T("Keine offenen Änderungen")) + '</div>';
    h += s.files.map(f => {
      const d = gdiff[a.id + "\0" + f.path];
      return '<div class="gfile' + (d ? " open" : "") + '"><button type="button" data-gfile="' + esc(f.path) + '"><span class="gk ' + (KIND_CLS[f.kind] || "") + '">' + esc(T(f.kind)) + '</span><code>' + esc(f.path) + '</code>' + (f.staged ? '<small>' + esc(T("vorgemerkt")) + '</small>' : "") + CHEV + '</button>' +
        (d ? '<div class="diff gdiff">' + gdiffHTML(d, f.path) + '</div><div class="gdact"><button type="button" class="btn ghost danger" data-gdiscard="' + esc(f.path) + '">Verwerfen</button></div>' : "") + '</div>';
    }).join("");
    if (g.commits.length) h += '<div class="gsec">Letzte Commits</div><div class="gcommits">' + g.commits.map(c => '<div class="gcommit"><code>' + esc(c.hash.slice(0, 7)) + '</code><span data-noi18n>' + esc(c.subject) + '</span><small>' + (c.pushed ? "" : '<b title="Noch nicht gepusht">↑ </b>') + esc(ago(c.at)) + '</small></div>').join("") + '</div>';
    return h + '</div>';
  }
  // Selbst committen: eigene Nachricht, Dateien wählbar (Vorgabe alle). Ohne paths committet der Server alles Geänderte.
  let gcBusy = false;
  function gitCommitSheet(id) {
    const g = gits[id]; if (!g || !g.repo) return;
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter gcsheet" role="dialog" aria-label="Selbst committen"><div class="grab"></div><h2>Selbst committen</h2>' +
      '<div class="hint">Direkt im Repository, ohne den Agent. Hooks laufen wie bei einem normalen Commit.</div>' +
      '<div class="field"><label for="gcMsg">Nachricht</label><textarea id="gcMsg" rows="3" maxlength="2000" placeholder="Was wurde geändert?"></textarea></div>' +
      '<div class="field" role="group" aria-labelledby="gcFilesL"><label id="gcFilesL">Dateien</label><div class="gcfiles">' +
        g.status.files.map(f => '<label class="gcf"><input type="checkbox" data-gc-path="' + esc(f.path) + '" checked><span class="gk ' + (KIND_CLS[f.kind] || "") + '">' + esc(T(f.kind)) + '</span><code data-noi18n>' + esc(f.path) + '</code></label>').join("") +
      '</div></div>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-gc-send style="flex:1">Committen</button><button type="button" class="btn" data-close-btn>Abbrechen</button></div></div></div>';
  }
  async function gitCommitSend(btn) {
    const id = state.agent; if (!id || gcBusy) return;
    const msg = $("#gcMsg").value.trim();
    if (!msg) { toast("Bitte eine Nachricht für den Commit angeben"); return; }
    const all = [...document.querySelectorAll("#sheetHost [data-gc-path]")], on = all.filter(b => b.checked);
    if (!on.length) { toast("Keine Datei gewählt"); return; }
    const body = { message: msg };
    if (on.length < all.length) body.paths = on.map(b => b.dataset.gcPath);
    gcBusy = true; btn.disabled = true; btn.textContent = T("Committe …");
    try {
      await API.post("/api/agents/" + enc(id) + "/git/commit", body);
      closeSheet(); toast("Committet");
      loadGit(id, true);
    } catch (e) { toast(e.message || "Commit ging nicht"); if (btn.isConnected) { btn.disabled = false; btn.textContent = T("Committen"); } }
    finally { gcBusy = false; }
  }
  // Vorlagen (Snippets): auf dem Server gespeichert, auf jedem Gerät gleich. Tippen fügt den Text ins Eingabefeld ein,
  // an der Cursorposition, wenn das Feld beim Öffnen den Fokus hatte, sonst hinten an.
  let snips = null, snipEdit = null, snipAt = null, snipBusy = false;
  document.addEventListener("pointerdown", e => {
    if (!e.target.closest || !e.target.closest("[data-snippets]")) return;
    const ta = $("#msg");
    snipAt = ta && document.activeElement === ta ? [ta.selectionStart, ta.selectionEnd] : null;
  }, true);
  function snipHTML() {
    const e = snipEdit;
    if (e) return '<div class="sheet-wrap" data-close><div class="sheet gutter snsheet" role="dialog" aria-label="Vorlage"><div class="grab"></div><h2>' + (e.id ? "Vorlage bearbeiten" : "Neue Vorlage") + '</h2>' +
      '<div class="field"><label for="snTitle">Titel</label><input id="snTitle" maxlength="60" autocomplete="off" placeholder="Leer: Anfang des Textes" value="' + esc(e.title) + '"></div>' +
      '<div class="field"><label for="snText">Text</label><textarea id="snText" rows="7" maxlength="8000">' + esc(e.text) + '</textarea></div>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-snip-save style="flex:1">Speichern</button>' + (e.id ? '<button type="button" class="btn danger" data-snip-del>Löschen</button>' : "") + '<button type="button" class="btn" data-snip-back>Zurück</button></div></div></div>';
    const list = snips || [];
    return '<div class="sheet-wrap" data-close><div class="sheet gutter snsheet" role="dialog" aria-label="Vorlagen"><div class="grab"></div><h2>Vorlagen</h2>' +
      (!snips ? '<div class="loading">Lade …</div>' : !list.length ? '<div class="hint">Noch keine Vorlagen. Häufige Aufträge einmal speichern und dann mit einem Tippen einfügen.</div>'
        : '<div class="snlist">' + list.map(x => '<div class="snrow"><button type="button" class="snuse" data-snip-use="' + esc(x.id) + '"><b data-noi18n>' + esc(x.title) + '</b><small data-noi18n>' + esc(x.text.replace(/\s+/g, " ").slice(0, 140)) + '</small></button>' +
          '<button type="button" class="iconbtn" data-snip-edit="' + esc(x.id) + '" title="Bearbeiten" aria-label="Bearbeiten"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg></button></div>').join("") + '</div>') +
      '<div class="stack"><button type="button" class="btn" data-snip-new>+ Neue Vorlage</button><button type="button" class="btn" data-snip-draft>Entwurf als Vorlage speichern</button><button type="button" class="btn" data-close-btn>Schließen</button></div></div></div>';
  }
  // Nur neu zeichnen, solange das Sheet offen ist (eine späte Antwort öffnet es nicht wieder)
  const paintSnips = force => { const h = $("#sheetHost"); if (force || h.querySelector(".snsheet")) h.innerHTML = snipHTML(); };
  function openSnippets() {
    snipEdit = null; paintSnips(true);
    API.get("/api/snippets").then(r => { snips = r.snippets || []; if (!snipEdit) paintSnips(); }).catch(e => { snips = snips || []; toast(e.message); paintSnips(); });
  }
  function snipInsert(text) {
    const ta = $("#msg"); if (!ta) return;
    const v = ta.value, at = snipAt;
    let pos;
    if (at) { ta.value = v.slice(0, at[0]) + text + v.slice(at[1]); pos = at[0] + text.length; }
    else { ta.value = v.trim() ? v.replace(/\s+$/, "") + "\n" + text : text; pos = ta.value.length; }
    snipAt = null;
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    try { ta.focus(); ta.setSelectionRange(pos, pos); } catch (_) {}
  }
  async function snipSave(list, okText) {
    if (snipBusy) return false;
    snipBusy = true;
    try { snips = (await API.put("/api/snippets", { snippets: list })).snippets || []; if (okText) toast(okText); return true; }
    catch (e) { toast(e.message || "Speichern ging nicht"); return false; }
    finally { snipBusy = false; }
  }
  function snipClick(t) {
    if (t.hasAttribute("data-snippets")) { openSnippets(); return true; }
    if (t.dataset.snipUse) { const x = (snips || []).find(y => y.id === t.dataset.snipUse); closeSheet(); if (x) snipInsert(x.text); return true; }
    if (t.dataset.snipEdit) { const x = (snips || []).find(y => y.id === t.dataset.snipEdit); if (x) { snipEdit = { ...x }; paintSnips(); } return true; }
    if (t.hasAttribute("data-snip-new")) { snipEdit = { id: "", title: "", text: "" }; paintSnips(); return true; }
    if (t.hasAttribute("data-snip-draft")) {
      const ta = $("#msg"), v = ta ? ta.value.trim() : "";
      if (!v) { toast("Das Eingabefeld ist leer"); return true; }
      snipEdit = { id: "", title: "", text: v }; paintSnips(); return true;
    }
    if (t.hasAttribute("data-snip-back")) { snipEdit = null; paintSnips(); return true; }
    if (t.hasAttribute("data-snip-save")) {
      const title = $("#snTitle").value.trim(), text = $("#snText").value;
      if (!text.trim()) { toast("Bitte einen Text für die Vorlage angeben"); return true; }
      const cur = snips || [], e = snipEdit;
      const list = e.id ? cur.map(x => x.id === e.id ? { id: x.id, title, text } : x) : [...cur, { id: "n" + Date.now().toString(36), title, text }];
      snipSave(list, "Vorlage gespeichert").then(ok => { if (ok) { snipEdit = null; paintSnips(); } });
      return true;
    }
    if (t.hasAttribute("data-snip-del")) {
      const id = snipEdit && snipEdit.id; if (!id) return true;
      snipSave((snips || []).filter(x => x.id !== id), "Vorlage gelöscht").then(ok => { if (ok) { snipEdit = null; paintSnips(); } });
      return true;
    }
    return false;
  }
  // Verlauf als Markdown (kopieren, teilen): Kopf mit Projekt, Agent und Datum, dann die Nachrichten im Wechsel,
  // Werkzeuge, Befehle und Dateiänderungen knapp als Zeile
  const chatTitle = a => a.project + (a.title && a.title !== a.project ? ": " + a.title : "");
  // Naheliegende Geheimnisse maskieren, bevor der Verlauf das Gerät verlässt (dieselben Regeln wie redact() in server/bugreport.ts;
  // Werte nach token= u. Ä. enden zusätzlich am &, damit der Rest einer URL lesbar bleibt)
  const SECRET_RULES = [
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
    [/\b(Authorization["']?\s*[:=]\s*["']?)(?!(?:Bearer|Basic|token)\s)[^\s"',;<]{6,}/gi, "$1<geheim>"],
    [/\b((?:api[_-]?key|secret|token|password|passwort|pwd|auth)["']?\s*[:=]\s*["']?)[^\s"',;&<]{6,}/gi, "$1<geheim>"],
    [/(https?:\/\/)[^\s/:@]+:[^\s/@]+@/g, "$1<zugang>@"],
  ];
  const redactSecrets = t => SECRET_RULES.reduce((s, [re, rep]) => s.replace(re, rep), String(t));
  // Farb- und Steuercodes aus dem Terminal raus, Zeilenumbruch und Tab bleiben
  const stripCtl = t => String(t).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
  async function chatMarkdown(a) {
    if (!feeds[a.id]) await loadFeed(a.id);
    const F = feeds[a.id] || {}, feed = F.feed || [];
    // Der Server schickt nur das Ende des Verlaufs: ausdrücklich (truncated) oder erkennbar an voller Länge bzw. einem Anfang ohne deine Nachricht
    const cut = typeof F.truncated === "boolean" ? F.truncated : feed.length >= 300 || (feed.length > 0 && feed[0].t !== "user" && feed[0].t !== "bash");
    const code = v => { let s = String(v || "").replace(/\s+/g, " ").trim(); if (s.length > 200) s = s.slice(0, 199) + "…"; return s.includes("`") ? "`` " + s + " ``" : "`" + s + "`"; };
    const who = kindName(a), model = a.model ? (isClaude(a) ? modelName(a.model) : engModelName(a.kind, a.model)) : "";
    const out = ["# " + chatTitle(a), "", "- " + T("Agent") + ": " + who + (model ? " (" + model + ")" : ""), "- " + T("Ordner") + ": " + home(paneHome(a)), "- " + T("Datum") + ": " + new Date().toLocaleString(I18N.locale())];
    if (cut) out.push("", T("(Ältere Nachrichten sind nicht enthalten.)"));
    let role = null;
    const say = (r, text) => { if (r !== role) { out.push("", "## " + (r === "user" ? T("Du") : who)); role = r; } out.push("", text); };
    for (const x of feed) {
      if (x.t === "user") say("user", String(x.v || "").trim());
      else if (x.t === "text") say("agent", String(x.v || "").trim());
      else if (x.t === "tool") say("agent", "- " + T("Werkzeug") + " " + x.k + ": " + code(x.a));
      else if (x.t === "bash") say("user", "- " + T("Befehl") + ": " + code(x.cmd));
      else if (x.t === "diff") say("agent", "- " + T(/^@@ -0,0 /.test((x.lines || [])[0] || "") ? "Neu" : "Bearbeitet") + ": " + relPath(a, x.f) + " (+" + x.add + " −" + x.del + ")");
      else if (x.t === "compact") say("agent", "- " + T("Verlauf zusammengefasst"));
    }
    return redactSecrets(stripCtl(out.join("\n"))).replace(/\n{3,}/g, "\n\n") + "\n";
  }
  function gitPrompt(text, label) {
    const id = state.agent; if (!id) return;
    act(() => API.post("/api/agents/" + enc(id) + "/prompt", { text }), label).then(() => { state.view = "chat"; renderMain(); loadFeed(id); }).catch(() => {});
  }

  // Vorschau der Dev-Server: Ports, die ein Prozess im Projektordner des Agents öffnet, hinter derselben Anmeldung
  const previewsOf = a => (S.previews || []).filter(p => p.cwd === a.cwd);
  function previewBtns(a) {
    return previewsOf(a).map(p => '<button type="button" class="cfg prev" data-preview="' + Number(p.port) + '" title="Dev-Server ansehen"><span class="k">Vorschau</span>:' + Number(p.port) + '</button>').join("");
  }
  function openPreview(port) {
    const p = (S.previews || []).find(x => x.port === port);
    $("#sheetHost").innerHTML = '<div class="pview" role="dialog" aria-label="Vorschau"><div class="pvhead gutter">' +
      '<div class="t"><b>Vorschau</b><small data-noi18n>' + esc((p ? p.cwd.split("/").pop() + " · " + p.name + " · " : "") + T("Port {port}", { port: String(port) })) + '</small></div>' +
      '<button type="button" class="iconbtn" data-pv-reload title="Neu laden"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg></button>' +
      '<a class="iconbtn" href="' + esc((S.previewOrigin || "") + "/preview/" + port + "/") + '" target="_blank" rel="noopener" title="In neuem Tab öffnen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg></a>' +
      '<button type="button" class="iconbtn" data-pv-close title="Schließen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>' +
      (S.previewOrigin ? '<div class="pvbody" data-port="' + Number(port) + '"></div>' : '<iframe src="/preview/' + port + '/" title="' + esc(T("Vorschau Port {port}", { port: String(port) })) + '" data-noi18n></iframe>') + '</div>';
    if (S.previewOrigin) previewLogin();
  }
  // Eigener Vorschau-Host: erst nachsehen, ob er erreichbar ist (Cloudflare Access lässt sich nicht im Rahmen anmelden),
  // dann meldet sich der Rahmen dort mit einem Einmal-Link aus der App an
  const previewFrame = (port, url) => '<iframe src="' + esc(url) + '" title="' + esc(T("Vorschau Port {port}", { port: String(port) })) + '" data-noi18n></iframe>';
  async function previewLogin() {
    const box = $(".pview .pvbody"); if (!box) return;
    const port = Number(box.dataset.port);
    let ok = false;
    try { ok = (await fetch(S.previewOrigin + "/__herdr/ping", { credentials: "include", cache: "no-store" })).ok; } catch {}
    if (!box.isConnected) return;
    if (!ok) {
      box.innerHTML = '<div class="pvsignin"><p>' + esc(T("Die Vorschau läuft unter einer eigenen Adresse. Dort einmal anmelden, danach erscheint sie hier.")) + '</p>' +
        '<button type="button" class="btn primary" data-pv-signin>' + esc(T("Vorschau anmelden")) + '</button></div>';
      return;
    }
    try { const r = await API.post("/api/preview/ticket", { port }); if (box.isConnected) box.innerHTML = previewFrame(port, r.url); }
    catch (e) { toast(e.message || T("Vorschau nicht erreichbar")); }
  }
  // Anmelden im neuen Tab: Fenster sofort öffnen (sonst blockt der Browser), Adresse mit frischem Ticket danach
  async function previewSignin() {
    const box = $(".pview .pvbody"); if (!box) return;
    const win = window.open("about:blank", "_blank");
    try { const r = await API.post("/api/preview/ticket", { port: Number(box.dataset.port) }); if (win) { win.opener = null; win.location.href = r.url; } }
    catch (e) { if (win) win.close(); toast(e.message || T("Vorschau nicht erreichbar")); }
  }
  window.addEventListener("focus", () => { if ($(".pview [data-pv-signin]")) previewLogin(); });
  function closePreview() { closeSheet(); API.del("/api/preview").catch(() => {}); }

  // Zusammenfassung oben in der Liste: was seit dem letzten "Gelesen" passiert ist, auf Wunsch von Haiku in zwei Sätzen
  let brief = null, briefBusy = false, briefT = 0;
  async function loadBrief() {
    try { brief = await API.get("/api/brief"); } catch (_) { return; }
    if (isListTab(state.tab)) renderList();
  }
  const plain = s => String(s || "").replace(/```[\s\S]*?```/g, " ").replace(/[*#`>|]/g, "").replace(/\s+/g, " ").trim();
  function briefHTML() {
    if (!brief || !brief.items || !brief.items.length || state.filter || state.q) return "";
    const it = brief.items, open = store.get("briefOpen", true);
    const sum = f => it.reduce((n, x) => n + f(x), 0);
    const commits = sum(x => x.commits.length), files = sum(x => x.files.length), cost = sum(x => x.cost);
    const d = new Date(brief.since), today = new Date().toDateString() === d.toDateString();
    const when = (today ? "" : d.toLocaleDateString(I18N.locale(), { weekday: "short" }) + " ") + d.toLocaleTimeString(I18N.locale(), { hour: "2-digit", minute: "2-digit" });
    const stats = [PL(it.length, "{n} Agent", "{n} Agents"), commits ? PL(commits, "{n} Commit", "{n} Commits") : "", files ? PL(files, "{n} Datei", "{n} Dateien") : "", cost >= 0.01 ? usd(cost) : ""].filter(Boolean).join(" · ");
    let h = '<div class="brief' + (open ? " open" : "") + '"><button type="button" class="bhd" data-brief-toggle aria-expanded="' + open + '"><span class="bt">' + esc(T("Seit {zeit}", { zeit: when })) + '</span><span class="bs">' + esc(stats) + '</span>' + CHEV + '</button>';
    if (open) {
      h += '<div class="bitems">' + it.map(x => {
        const st = x.sleeping ? "sleep" : x.status === "done" ? "done" : x.status;
        const bits = [x.prompts ? PL(x.prompts, "{n} Nachricht", "{n} Nachrichten") : "", x.steps ? PL(x.steps, "{n} Schritt", "{n} Schritte") : "", x.files.length ? PL(x.files.length, "{n} Datei", "{n} Dateien") : "", x.commits.length ? PL(x.commits.length, "{n} Commit", "{n} Commits") : ""].filter(Boolean).join(" · ");
        const txt = x.summary || plain(x.lastText).slice(0, 220) + (plain(x.lastText).length > 220 ? " …" : "");
        return '<button type="button" class="bitem" ' + (x.pane ? 'data-brief-open="' + esc(x.pane) + '"' : 'data-wake="' + esc(x.sessionId) + '"') + '>' +
          '<span class="dot ' + esc(st) + '"></span><span class="bp" data-noi18n><b>' + esc(x.project) + '</b> · ' + esc(x.title) + '</span><span class="bw">' + esc(ago(x.lastAt)) + '</span>' +
          '<span class="bm">' + esc(bits) + '</span>' + (txt ? '<span class="bx' + (x.summary ? " ai" : "") + '" data-noi18n>' + esc(txt) + '</span>' : "") +
          (x.commits.length ? '<span class="bc" data-noi18n>' + x.commits.slice(0, 3).map(c => '<span>' + esc(c) + '</span>').join("") + '</span>' : "") + '</button>';
      }).join("") + '</div><div class="btnrow bbtns">' +
        (hasAi() && it.some(x => !x.summary) ? '<button type="button" class="btn" data-brief-sum' + (briefBusy ? " disabled" : "") + '>' + (briefBusy ? "Fasst zusammen …" : "Kurz zusammenfassen") + '</button>' : "") +
        '<button type="button" class="btn primary" data-brief-seen>Gelesen</button></div>';
    }
    return h + '</div>';
  }
  async function briefSummarize() {
    if (briefBusy) return; briefBusy = true; renderList();
    try { const r = await API.post("/api/brief/summarize"); brief = r; if (r.errors && r.errors.length) toast(T("Nicht alles ging: {fehler}", { fehler: r.errors[0] })); }
    catch (e) { toast(e.message || "Zusammenfassen ging nicht"); }
    briefBusy = false; renderList();
  }

  // Volltextsuche über alle Verläufe (auch beendete): Treffer öffnet den Chat, weckt auf oder setzt die Sitzung fort
  const tsearch = { q: "", busy: false, res: null, err: "" };
  async function runSearch() {
    const q = state.q.trim(); if (!feat().search || q.length < 3 || (tsearch.busy && tsearch.q === q)) return;
    Object.assign(tsearch, { q, busy: true, res: null, err: "" }); renderList();
    try { const r = await API.get("/api/search?q=" + enc(q)); if (tsearch.q === q) tsearch.res = r; }
    catch (e) { if (tsearch.q === q) tsearch.err = e.message || "Suche ging nicht"; }
    if (tsearch.q === q) { tsearch.busy = false; renderList(); }
  }
  const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const markQ = (s, q) => esc(s).replace(new RegExp(reEsc(esc(q)), "gi"), m => "<mark>" + m + "</mark>");
  function tsearchHTML() {
    if (!feat().search) return "";
    const q = state.q.trim();
    if (state.list !== "agents" || q.length < 3) return "";
    const SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
    if (tsearch.q !== q) return '<button type="button" class="btn tsbtn" data-tsearch>' + SVG + '<span data-noi18n>' + esc(T("„{q}“ in allen Verläufen suchen", { q })) + '</span></button>';
    if (tsearch.busy) return '<div class="loading">Durchsuche alle Verläufe …</div>';
    if (tsearch.err) return '<div class="empty">' + esc(tsearch.err) + '</div>';
    const ss = (tsearch.res && tsearch.res.sessions) || [];
    let h = '<div class="section-h"><span>In Verläufen</span><span class="tsn">' + (ss.length ? esc(PL(ss.length, "{n} Sitzung", "{n} Sitzungen")) : "") + '</span></div>';
    if (!ss.length) return h + '<div class="empty" data-noi18n>' + esc(T("Kein Verlauf enthält „{q}“.", { q })) + '</div>';
    h += '<div class="list">' + ss.map(s => {
      const st = s.pane ? '<span class="pill working">läuft</span>' : s.sleeping ? '<span class="pill">schläft</span>' : '<span class="pill">beendet</span>';
      return '<button type="button" class="card tshit" data-ts-open="' + esc(s.sessionId) + '"><span class="proj" data-noi18n>' + esc(s.project) + '</span>' +
        '<span class="tsh">' + st + '<span class="tsd">' + esc(new Date(s.last).toLocaleDateString(I18N.locale(), { day: "numeric", month: "short", year: new Date(s.last).getFullYear() === new Date().getFullYear() ? undefined : "numeric" })) + '</span></span>' +
        s.hits.map(x => '<span class="tsx"><b>' + esc(x.role === "du" ? T("Du") : s.kind === "codex" ? "Codex" : s.kind === "opencode" ? "opencode" : "Claude") + ':</b> <span data-noi18n>' + markQ(x.snippet, q) + '</span></span>').join("") + '</button>';
    }).join("") + '</div>';
    if (tsearch.res.truncated) h += '<div class="hint">Sehr viele Treffer, nicht alle durchsucht. Genauer suchen hilft.</div>';
    return h;
  }
  function openHit(sid) {
    const s = ((tsearch.res && tsearch.res.sessions) || []).find(x => x.sessionId === sid);
    if (s) openSession(s);
  }
  // Sitzung aus Suche oder Kostenübersicht: laufend öffnen, schlafend aufwecken, sonst nach Rückfrage fortsetzen
  async function openSession(s) {
    const sid = s.sessionId;
    if (s.pane && byId(s.pane)) { openAgent(s.pane); return; }
    if (s.sleeping) { wake(sid, null); return; }
    const how = s.kind === "codex" ? "codex resume" : s.kind === "opencode" ? "opencode --session" : "claude --resume";
    confirmSheet("Sitzung fortsetzen?", T(s.kind && s.kind !== "claude" ? "{projekt}: startet {befehl} in {ordner}." : "{projekt}: startet {befehl} in {ordner}, mit dem Modell und Modus von damals.", { projekt: s.project, befehl: how, ordner: home(s.cwd) }), [
      { l: "Fortsetzen", kind: "primary", act: async () => {
        try {
          const r = await API.post("/api/sessions/" + enc(sid) + "/resume", { cwd: s.cwd, kind: s.kind || "claude" });
          toast("Wird fortgesetzt …");
          for (let i = 0; i < 40 && !byId(r.pane); i++) { if (i % 4 === 3) refreshState(); await waitMs(250); }
          if (byId(r.pane)) openAgent(r.pane); else toast("Fortgesetzt, erscheint gleich in der Liste");
        } catch (e) { toast(e.message || "Fortsetzen ging nicht"); }
      } }, { l: "Abbrechen" }]);
  }

  // Vorlesen mit der Sprachausgabe des Browsers: Knopf an jeder Antwort, auf Wunsch automatisch, wenn der Agent fertig ist
  const SPEAK = "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
  const SPEAK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>';
  let speaking = null;
  const speakTexts = {};
  // Merklisten für Texte am Feed: nur die jüngsten behalten (Objekte behalten die Einfügereihenfolge)
  const cap = (o, max) => { const ks = Object.keys(o); if (ks.length > max) for (const k of ks.slice(0, ks.length - max)) delete o[k]; };
  const autoRead = store.get("autoRead", {});
  const readKey = a => a.sessionId || a.id;
  const hashStr = s => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return "t" + (h >>> 0).toString(36); };
  function speechText(s) {
    return String(s || "")
      .replace(/```[\s\S]*?```/g, " " + T("Codeblock") + ". ")
      .split("\n").filter(l => !/^\s*\|/.test(l)).join("\n")
      .replace(/https?:\/\/\S+/g, T("Link"))
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*|[*#>]/g, "")
      .replace(/^\s*[-•]\s+/gm, "")
      .replace(/\s*[\u2013\u2014]\s*/g, ", ")
      .replace(/\n{2,}/g, ". ").replace(/\s+/g, " ").replace(/\.\s*\./g, ".").trim().slice(0, 6000);
  }
  // Stimme passend zur Sprache der App (Englisch: en-US, sonst irgendeine englische)
  function appVoice() {
    const v = speechSynthesis.getVoices(), en = I18N.lang === "en";
    const full = en ? /^en[-_]US/i : /^de[-_]DE/i, any = en ? /^en/i : /^de/i;
    return v.find(x => full.test(x.lang) && x.localService) || v.find(x => full.test(x.lang)) || v.find(x => any.test(x.lang)) || null;
  }
  // Safari bricht lange Äußerungen ab: in Stücke bis etwa 220 Zeichen an Satzgrenzen teilen
  function chunks(t) {
    const out = []; let cur = "";
    for (const s of t.match(/[^.!?;:]+[.!?;:]*\s*/g) || [t]) {
      if ((cur + s).length > 220 && cur) { out.push(cur.trim()); cur = ""; }
      cur += s;
      while (cur.length > 260) { out.push(cur.slice(0, 220)); cur = cur.slice(220); }
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  function speak(text, key) {
    if (!SPEAK) { toast("Vorlesen geht in diesem Browser nicht"); return; }
    speechSynthesis.cancel();
    const parts = chunks(speechText(text));
    if (!parts.length) return;
    speaking = key; markSpeak();
    const v = appVoice();
    parts.forEach((c, i) => {
      const u = new SpeechSynthesisUtterance(c);
      u.lang = I18N.locale(); if (v) u.voice = v; u.rate = 1.05;
      if (i === parts.length - 1) u.onend = u.onerror = () => { if (speaking === key) { speaking = null; markSpeak(); } };
      speechSynthesis.speak(u);
    });
  }
  function stopSpeak() { if (SPEAK) speechSynthesis.cancel(); speaking = null; markSpeak(); }
  // Zitieren: markierten Teil (sonst die Antwort, lang gekürzt) als Markdown-Zitat ins Eingabefeld, dahinter weiterschreiben.
  // Die Markierung wird schon beim Drücken gemerkt, weil das Tippen auf den Knopf sie am Handy aufhebt.
  const quoteTexts = {};
  const QUOTE_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 18v-4.5C4 9.4 6.1 7 9.5 6l.8 1.6C8.3 8.4 7.4 9.7 7.3 11.5H10V18H4Zm10 0v-4.5c0-4.1 2.1-6.5 5.5-7.5l.8 1.6c-2 .8-2.9 2.1-3 3.9H20V18h-6Z"/></svg>';
  let quoteSel = { k: "", text: "", at: 0 };
  function selectionIn(k) {
    const sel = window.getSelection && window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return "";
    const box = document.querySelector('.msg-text[data-qk="' + k + '"]');
    const n = sel.getRangeAt(0).commonAncestorContainer;
    return box && box.contains(n.nodeType === 1 ? n : n.parentNode) ? sel.toString().trim() : "";
  }
  function quoteInto(k) {
    const ta = $("#msg"); if (!ta) return;
    let t = (quoteSel.k === k && Date.now() - quoteSel.at < 5000 && quoteSel.text) || selectionIn(k);
    if (!t) { t = (quoteTexts[k] || "").trim(); if (t.length > 600) { const c = t.slice(0, 500), sp = c.search(/\s\S*$/); t = (sp > 420 ? c.slice(0, sp) : c) + " …"; } }
    if (!t) return;
    const q = t.split("\n").map(l => "> " + l).join("\n") + "\n\n";
    ta.value = ta.value.trim() ? ta.value.replace(/\s+$/, "") + "\n\n" + q : q;
    quoteSel = { k: "", text: "", at: 0 };
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    toast("Zitat eingefügt, schreib deine Antwort dahinter");
  }
  document.addEventListener("pointerdown", e => {
    const b = e.target.closest && e.target.closest("[data-quote]");
    if (b) quoteSel = { k: b.dataset.quote, text: selectionIn(b.dataset.quote), at: Date.now() };
  }, true);
  function markSpeak() { document.querySelectorAll("[data-speak]").forEach(b => { b.classList.toggle("on", b.dataset.speak === speaking); b.title = T(b.dataset.speak === speaking ? "Vorlesen stoppen" : "Vorlesen"); }); }
  // Ein Agent hört auf zu arbeiten: letzte Antwort bzw. die Frage vorlesen, wenn für ihn eingeschaltet und die App offen ist
  function autoSpeak(prev) {
    if (!SPEAK || document.visibilityState !== "visible") return;
    S.agents.forEach(a => {
      if (!autoRead[readKey(a)]) return;
      const o = prev.agents.find(x => x.id === a.id);
      if (!o || o.status !== "working" || a.status === "working") return;
      if (a.status === "blocked" && a.dialog) {
        const d = a.dialog;
        speak(d.kind === "question" ? T("{projekt} fragt: {frage}.", { projekt: a.project, frage: d.question }) + " " + (d.options || []).map((x, i) => (i + 1) + ": " + x).join(". ") : T("{projekt} wartet auf Freigabe: {was}", { projekt: a.project, was: d.detail || d.question }), "auto:" + a.id);
        return;
      }
      API.get("/api/agents/" + enc(a.id) + "/feed").then(F => {
        const t = [...(F.feed || [])].reverse().find(x => x.t === "text");
        if (t) speak(a.project + ". " + t.v, hashStr(t.v));
      }).catch(() => {});
    });
  }

  function ringSVG(p) {
    const r = 7, c = 2 * Math.PI * r;
    return '<svg viewBox="0 0 18 18"><circle cx="9" cy="9" r="' + r + '" fill="none" stroke="var(--surface-2)" stroke-width="3"/><circle cx="9" cy="9" r="' + r + '" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-dasharray="' + (c * p / 100).toFixed(1) + ' ' + c.toFixed(1) + '" transform="rotate(-90 9 9)"/></svg>';
  }
  function planHTML(a) {
    const p = a.plan || [];
    if (!p.length && !a.subs) return "";
    const done = p.filter(x => x[1] === "done").length, cur = (p.find(x => x[1] === "run") || [""])[0];
    return '<div class="planbar gutter"><button type="button" data-plan aria-expanded="' + !!state.planOpen + '">' +
      (p.length ? '<span class="lbl">Plan ' + done + '/' + p.length + '</span><span class="cur" data-noi18n>' + esc(cur) + '</span>' : '<span class="cur"></span>') +
      (a.subs ? '<span class="pill working subs">' + esc(PL(Number(a.subs), "{n} Subagent", "{n} Subagents")) + '</span>' : "") + (p.length ? CHEV : "") + '</button>' +
      (p.length ? '<div class="bar"><i style="width:' + Math.round(done / p.length * 100) + '%"></i></div>' : "") +
      (state.planOpen && p.length ? '<ol data-noi18n>' + p.map(x => '<li class="' + esc(x[1]) + '"><span class="m">' + (x[1] === "done" ? "✓" : x[1] === "run" ? "●" : "○") + '</span>' + esc(x[0]) + '</li>').join("") + '</ol>' : "") + '</div>';
  }

  // Hauptbereich
  // Neu zeichnen, ohne das Eingabefeld anzufassen: wird es ersetzt, schließt iOS die Tastatur und öffnet sie wieder.
  // Gleicher Agent (bzw. gleiche Shell) und gleiche Knöpfe neben dem Feld: alles außer der Eingabezeile wird getauscht,
  // in der Eingabezeile nur die Tastenleiste und der Platzhalter. Liefert true, wenn das alte Feld geblieben ist.
  const rowSig = c => { const r = c.querySelector(".inrow"); return r ? [...r.children].map(e => e.tagName + "|" + [...e.attributes].filter(x => x.name.startsWith("data-")).map(x => x.name).join(",")).join(";") : ""; };
  function patchMain(m, html, key) {
    const comp = el => [...el.children].find(c => c.classList.contains("composer"));
    const old = comp(m);
    const tpl = document.createElement("div"); tpl.innerHTML = html;
    const nc = comp(tpl);
    if (nc) nc.dataset.key = key;
    if (!old || !nc || old.dataset.key !== key || rowSig(old) !== rowSig(nc)) { m.replaceChildren(...tpl.childNodes); return false; }
    [...m.childNodes].forEach(n => { if (n !== old) n.remove(); });
    let after = false;
    [...tpl.childNodes].forEach(n => { if (n === nc) { after = true; return; } if (after) m.appendChild(n); else m.insertBefore(n, old); });
    const ok = old.querySelector(".keys"), nk = nc.querySelector(".keys");
    if (ok && nk && ok.innerHTML !== nk.innerHTML) ok.innerHTML = nk.innerHTML;
    const ota = old.querySelector("#msg"), nta = nc.querySelector("#msg");
    if (ota && nta) { ota.dataset.ph = nta.placeholder; if (!voice && !voiceBusy) ota.placeholder = nta.placeholder; }
    return true;
  }
  // Scrollstand des Chats merken, solange er sichtbar ist. Ein ausgeblendeter Chat (z. B. hinter dem Browser-Tab)
  // meldet Höhe und Position 0, dann gilt der zuletzt gemerkte Stand.
  let feedStick = true, feedTop = 0;
  const feedVisible = fs => fs && fs.clientHeight > 0;
  document.addEventListener("scroll", e => {
    const fs = e.target;
    if (!fs || fs.id !== "feedScroll" || !feedVisible(fs)) return;
    feedStick = fs.scrollHeight - fs.scrollTop - fs.clientHeight < 60; feedTop = fs.scrollTop;
  }, true);
  function applyFeedScroll(atBottom, top) {
    const nfs = $("#feedScroll"); if (!nfs) return;
    if (feedVisible(nfs)) { nfs.scrollTop = atBottom ? nfs.scrollHeight : top; feedStick = atBottom; feedTop = nfs.scrollTop; }
    else requestAnimationFrame(() => { const f = $("#feedScroll"); if (feedVisible(f)) f.scrollTop = atBottom ? f.scrollHeight : top; });
  }
  // Fokus über ein Neuzeichnen retten: Element über sein erstes data-Attribut (sonst die id) wiederfinden
  function focusSel(el) {
    if (!el || !el.attributes) return null;
    const q = v => '"' + String(v).replace(/["\\]/g, "\\$&") + '"';
    for (const a of el.attributes) if (a.name.startsWith("data-") && a.name !== "data-noi18n") return el.tagName.toLowerCase() + "[" + a.name + "=" + q(a.value) + "]";
    return el.id ? "#" + el.id.replace(/[^\w-]/g, "\\$&") : null;
  }
  function keepFocus(box, fn) {
    const ae = document.activeElement;
    const sel = box && ae && ae !== document.body && box.contains(ae) ? focusSel(ae) : null;
    const r = fn();
    if (sel && !box.contains(document.activeElement)) { const n = box.querySelector(sel); if (n) try { n.focus({ preventScroll: true }); } catch (_) {} }
    return r;
  }
  // Auf- und zugeklappte Abschnitte im Chat (Arbeitsschritte, Ausgaben, Zusammenfassungen) je Agent merken, wenn man sie selbst
  // umschaltet; sonst gilt die Vorgabe (laufende Schritte offen)
  const detOpen = {};
  const detAttr = (dk, def) => { const m = detOpen[state.agent]; const on = m && dk in m ? m[dk] : def; return ' data-dk="' + esc(dk) + '"' + (on ? " open" : ""); };
  document.addEventListener("click", e => {
    const sm = e.target.closest && e.target.closest("summary"), d = sm && sm.parentElement;
    if (!d || !d.dataset || !d.dataset.dk || !state.agent) return;
    (detOpen[state.agent] || (detOpen[state.agent] = {}))[d.dataset.dk] = !d.open;
  }, true);
  // Markierter Text im Chat (zum Zitieren oder Kopieren): Neuzeichnen kurz aufschieben, höchstens 20 s
  let feedHold = 0, feedHeld = false;
  function feedSelected() {
    const sel = window.getSelection && window.getSelection(), fs = $("#feedScroll");
    if (!sel || sel.isCollapsed || !sel.rangeCount || !fs) return false;
    const n = sel.getRangeAt(0).commonAncestorContainer;
    return fs.contains(n.nodeType === 1 ? n : n.parentNode);
  }
  document.addEventListener("selectionchange", () => { if (feedHeld && !feedSelected()) { feedHeld = false; feedHold = 0; renderMain(); } });
  function keepComposer(fn) {
    const m = $("#p-main");
    const ae = document.activeElement;
    const fsel = ae && ae.id !== "msg" && m.contains(ae) ? focusSel(ae) : null;
    const sc = [...m.querySelectorAll(".scroll")].find(x => x.id !== "feedScroll");
    const scTop = sc ? sc.scrollTop : 0;
    const ta = $("#msg");
    const hadFocus = ta && document.activeElement === ta;
    const sel = ta ? [ta.selectionStart, ta.selectionEnd] : null;
    const fs = $("#feedScroll");
    const vis = feedVisible(fs);
    const atBottom = !fs || (vis ? fs.scrollHeight - fs.scrollTop - fs.clientHeight < 60 : feedStick);
    const top = fs ? (vis ? fs.scrollTop : feedTop) : 0;
    const kept = fn() === true;
    const nt = $("#msg");
    const key = state.shell ? "s:" + state.shell : state.agent;
    const mic = document.querySelector("[data-mic]"); if (mic) mic.classList.toggle("rec", !!(rec || voice));
    if (voice || voiceBusy) markVoice();
    if (nt && key && !kept) { nt.value = drafts[key] || ""; autoGrow(nt); if (hadFocus) { nt.focus(); try { nt.setSelectionRange(sel[0], sel[1]); } catch (_) {} } }
    applyFeedScroll(atBottom, top);
    const nsc = sc && [...m.querySelectorAll(".scroll")].find(x => x.id !== "feedScroll");
    if (nsc && nsc !== sc && nsc.className === sc.className) nsc.scrollTop = scTop;
    if (fsel && !m.contains(document.activeElement)) { const n = m.querySelector(fsel); if (n) try { n.focus({ preventScroll: true }); } catch (_) {} }
  }
  function syncClear() { const t = $("#msg"), b = document.querySelector("[data-clear-msg]"); if (t && b) b.hidden = !t.value; }
  function autoGrow(t) { setTimeout(syncClear, 0); t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 140) + "px"; }

  function renderMain() {
    const m = $("#p-main");
    const was = m.dataset.pane; m.dataset.pane = state.tab;
    if (state.tab === "browser") return;
    if (state.tab === "activity") { m.innerHTML = activityPane(); return; }
    if (state.tab === "settings") {
      // Nur beim Öffnen bauen. Neue Chat-Nachrichten oder Zustände (laufend, solange ein Agent arbeitet) rufen
      // renderMain auch auf; ein Neuaufbau ließe die Seite nach oben springen und Eingaben in Feldern verschwinden.
      // Klicks in den Einstellungen aktualisieren ihre Elemente selbst.
      if (was === "settings" && m.querySelector(".set")) return;
      m.innerHTML = settingsPane(); refreshPushStatus(); loadInteg(); return;
    }
    if (state.tab === "jobs") { m.innerHTML = window.HerdrJobs ? window.HerdrJobs.html() : ""; return; }
    if (state.shell) {
      const x = shellById(state.shell);
      if (x) { keepComposer(() => patchMain(m, shellPane(x), "s:" + x.id)); scrollTerm(); return; }
      state.shell = null;
    }
    let a = byId(state.agent);
    if (!a && isDesk() && S.agents.length) { a = [...S.agents].sort((x, y) => RANK[shown(x)] - RANK[shown(y)])[0]; state.agent = a.id; loadFeed(a.id); }
    if (!a) {
      if (state.agent && !isDesk()) { state.agent = null; app.dataset.mview = "list"; }
      m.innerHTML = isDesk() ? '<div class="empty">Wähle links einen Agent.</div>' : "";
      return;
    }
    const oc = m.querySelector(".composer");
    if (state.view === "chat" && was === state.tab && oc && oc.dataset.key === a.id && feedSelected()) {
      if (!feedHold) feedHold = Date.now();
      if (Date.now() - feedHold < 20000) { feedHeld = true; return; }
    }
    feedHold = 0; feedHeld = false;
    const mode = MODE[a.mode] || MODE.default;
    keepComposer(() => patchMain(m,
        '<div class="dhead gutter">' + BACK +
          '<span class="dot ' + esc(shown(a)) + '" style="margin-top:0"></span>' +
          '<div class="t"><b data-noi18n>' + esc(a.title || a.project) + '</b><small data-noi18n>' + esc(home(a.cwd)) + '</small></div>' +
          (a.status === "working" ? '<button type="button" class="btn danger stopbtn" data-stop title="Agent unterbrechen">Stopp</button>' : "") +
          (hasChat(a) && hasAi() ? '<button type="button" class="iconbtn" data-talk title="Live-Gespräch über diesen Agent" aria-label="Live-Gespräch"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/></svg></button>' : "") +
          (SPEAK && hasChat(a) ? '<button type="button" class="iconbtn readtg" data-autoread aria-pressed="' + !!autoRead[readKey(a)] + '" title="Antworten automatisch vorlesen">' + SPEAK_SVG + '</button>' : "") +
          '<button type="button" class="iconbtn" data-agent-menu title="Mehr"><svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg></button>' +
        '</div>' +
        '<div class="gutter" style="padding-block:8px 0;background:var(--bg)"><div class="segw"><button type="button" data-view="chat" aria-pressed="' + (state.view === "chat") + '">Chat</button><button type="button" data-view="changes" aria-pressed="' + (state.view === "changes") + '">Änderungen</button><button type="button" data-view="term" aria-pressed="' + (state.view === "term") + '">Terminal</button></div></div>' +
        (!isClaude(a) ? '<div class="cfgrow gutter"><span class="cfg kind-' + esc(a.kind) + '">' + esc(KIND_LONG[a.kind] || a.kind) + '</span>' + previewBtns(a) +
          (canCfg(a) ? (MC ? "" : (loadModels(), "")) + '<button type="button" class="cfg" data-cfg><span class="k">Modell</span><span data-noi18n>' + esc(engModelName(a.kind, a.model)) + '</span>' + CHEV + '</button>' +
            ((catOf(a.kind) && (catOf(a.kind).models.find(x => x.id === a.model) || {}).efforts || []).length || (a.effort && a.kind === "codex") ? '<button type="button" class="cfg" data-cfg><span class="k">Effort</span>' + esc(EFF[a.effort] || a.effort || "?") + CHEV + '</button>' : "") : "") + '</div>' : '<div class="cfgrow gutter">' + previewBtns(a) +
          '<button type="button" class="cfg ctx' + (a.ctx >= 80 ? " hot" : "") + '" data-ctx title="Kontext-Füllstand">' + ringSVG(Number(a.ctx) || 0) + (Number(a.ctx) || 0) + ' %</button>' +
          (a.usage && a.usage.msgs ? '<button type="button" class="cfg" data-usage title="Token-Verbrauch und Kosten zu API-Preisen"><span class="k">API</span>' + usd(a.usage.cost) + '</button>' : "") +
          '<button type="button" class="cfg mode-' + esc(a.mode === "acceptEdits" ? "edits" : a.mode) + '" data-cfg><span class="k">Modus</span>' + esc(mode.s) + CHEV + '</button>' +
          '<button type="button" class="cfg" data-cfg><span class="k">Modell</span>' + esc(modelName(a.model)) + CHEV + '</button>' +
          '<button type="button" class="cfg" data-cfg><span class="k">Effort</span>' + esc(EFF[a.effort] || a.effort || "?") + CHEV + '</button>' +
        '</div>') +
        planHTML(a) +
        (state.view === "chat"
          ? '<div class="scroll gutter" id="feedScroll"><div class="feed">' + feedHTML(a) + '</div></div>'
          : state.view === "changes"
          ? '<div class="scroll gutter">' + changesHTML(a) + '</div>'
          : '<pre class="term" id="term">' + esc(screens[a.id] || "Lade …") + '</pre>') +
        '<div class="composer gutter">' +
          '<div class="keys">' +
            (a.status === "blocked" && a.dialog && a.dialog.kind !== "trust" ? a.dialog.options.map((o, i) => i + 1 === a.dialog.freeText ? "" : '<button type="button" data-opt="' + (i + 1) + '" data-hash="' + esc(a.dialog.hash) + '" data-noi18n>' + (i + 1) + ' ' + esc(o.split(/[ ,]/)[0]) + '</button>').join("") + (a.dialog.multi ? '<button type="button" data-opt="submit" data-hash="' + esc(a.dialog.hash) + '">✓ Absenden</button>' : "") : "") +
            '<button type="button" data-snippets title="Gespeicherte Vorlagen einfügen">Vorlagen</button>' +
            (!hasAi() ? "" : '<button type="button" class="opt" data-optimize' + (optBusy === a.id ? " disabled" : "") + ' title="Nachricht von der KI verbessern lassen">' + (optBusy === a.id ? "Verbessere …" : "✨ Optimieren") + '</button>') +
            optSelect("", optBusy === a.id) +
            (optUndo && optUndo.key === a.id && optBusy !== a.id ? '<button type="button" data-optimize-undo>↶ Rückgängig</button>' : "") +
            '<button type="button" data-key="Enter">⏎ Enter</button><button type="button" data-key="Esc">Esc</button><button type="button" data-key="/compact">/compact</button><button type="button" data-key="/clear">/clear</button>' +
            // Pfeile wirken nur im Terminal sichtbar (Verlauf, Menüs), im Chat passiert scheinbar nichts
            (state.view === "term" ? '<button type="button" data-key="↑">↑</button><button type="button" data-key="↓">↓</button>' : "") +
            '<button type="button" class="warn" data-key="Strg+C">Strg+C</button>' +
          '</div>' +
          '<div class="inrow">' +
            '<button type="button" class="round" data-photo title="Bild oder Datei anhängen" aria-label="Bild oder Datei anhängen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m21 11.5-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9"/></svg></button>' +
            '<div class="msgwrap"><textarea id="msg" rows="1" placeholder="' + (a.status === "blocked" && a.dialog && a.dialog.freeText ? "Eigene Antwort" : "Nachricht") + '"></textarea>' + CLEARX + '</div>' +
            (IOS_APP && !S.voice ? "" : '<button type="button" class="round" data-mic title="' + (S.voice ? "Sprachnachricht" : "Diktieren") + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>') +
            SEND +
          '</div>' +
        '</div>', a.id));
    if (state.view === "term") scrollTerm();
  }
  function scrollTerm() { const t = $("#term"); if (t) t.scrollTop = t.scrollHeight; }

  function shellPane(x) {
    return '<div class="dhead gutter">' + BACK +
        '<span class="sh-ic">' + TERM_SVG + '</span>' +
        '<div class="t"><b>Shell</b><small data-noi18n>' + esc(home(x.cwd)) + '</small></div>' +
        '<button type="button" class="btn primary" data-agent-here="' + esc(x.id) + '" style="padding:7px 12px;font-size:13.5px">' + esc(hereLabel(false)) + '</button>' +
      '</div>' +
      '<pre class="term" id="term">' + esc(screens[x.id] || "Lade …") + '</pre>' +
      '<div class="composer gutter">' +
        '<div class="keys"><button type="button" data-key="Tab">Tab</button><button type="button" data-key="↑">↑</button><button type="button" data-key="↓">↓</button><button type="button" data-key="Esc">Esc</button><button type="button" class="warn" data-key="Strg+C">Strg+C</button><button type="button" data-key="Strg+D">Strg+D</button><button type="button" class="warn" data-close-shell="' + esc(x.id) + '">Schließen</button></div>' +
        '<div class="inrow"><div class="msgwrap"><textarea id="msg" rows="1" placeholder="Befehl an die Shell" style="font-family:var(--font-mono);font-size:14px"></textarea>' + CLEARX + '</div>' + SEND + '</div>' +
      '</div>';
  }

  const TL_DOT = { blocked: "blocked", done: "done", working: "working", idle: "idle", end: "idle", sleep: "idle", push: "done", update: "done", commit: "done", notify: "working", answer: "blocked" };
  function tlHTML() {
    if (!activity.length) return '<div class="empty">Noch keine Aktivität seit dem Start der App.</div>';
    // Farbe je Art: wie verwandte Einträge, Unbekanntes grau. Bei „Beantwortet“ ist d ein App-Text (übersetzen), sonst Inhalt.
    return activity.map(e => '<button type="button" class="tl-item" data-agent="' + esc(e.pane) + '"><span class="when">' + new Date(e.t).toLocaleTimeString(I18N.locale(), { hour: "2-digit", minute: "2-digit" }) + '</span><span class="dot ' + esc(TL_DOT[e.s] || "idle") + '"></span><span class="what"><b data-noi18n>' + esc(e.project) + '</b> · ' + esc(e.w) + '<div data-noi18n>' + esc(e.s === "answer" ? I18N.tr(String(e.d || "")) : e.d) + '</div></span></button>').join("");
  }
  function activityPane() {
    const v = state.actView || "tl";
    return '<div class="topbar gutter"><div class="brand"><b style="font-size:20px">Aktivität</b><span>' + (v === "costs" ? "Kosten" : "zuletzt") + '</span></div>' + (v === "costs" ? "" : '<a class="actexp" href="/api/activity/export" download title="Aktivität als JSONL herunterladen">Exportieren</a>') + '</div>' +
      '<div class="gutter actseg"><div class="segw"><button type="button" data-actview="tl" aria-pressed="' + (v !== "costs") + '">Zeitleiste</button><button type="button" data-actview="costs" aria-pressed="' + (v === "costs") + '">Kosten</button></div></div>' +
      '<div class="scroll gutter">' + (v === "costs" ? costsHTML() : '<div class="tl">' + tlHTML() + '</div>') + '</div>';
  }

  // Kosten über die Zeit zu API-Listenpreisen: Balken je Tag (antippen zeigt den Tag), Projekte, teuerste Sitzungen, Modelle
  let costs = null, costDays = store.get("costDays", 30), costSel = null;
  async function loadCosts() {
    const days = costDays;
    try { const r = await API.get("/api/costs?days=" + days); if (days === costDays) costs = r; } catch (e) { toast(e.message || "Kosten gingen nicht"); }
    if (state.tab === "activity" && state.actView === "costs") renderMain();
    if (state.sideView === "costs") renderSide();
  }
  function openCosts() {
    if (matchMedia("(min-width: 1320px)").matches) { state.sideView = "costs"; renderSide(); }
    else { state.actView = "costs"; setTab("activity"); }
    loadCosts();
  }
  const dShort = k => new Date(k + "T12:00:00").toLocaleDateString(I18N.locale(), { weekday: "short", day: "numeric", month: "numeric" });
  function costsHTML() {
    let h = '<div class="costs"><div class="segw crange">' + [7, 30, 90].map(d => '<button type="button" data-cdays="' + d + '" aria-pressed="' + (costDays === d) + '">' + d + ' Tage</button>').join("") + '</div>';
    const c = costs;
    if (!c || c.days !== costDays) return h + '<div class="loading">Lade Kosten … (beim ersten Mal ein paar Sekunden)</div></div>';
    const n = c.byDay.length, max = Math.max(0.01, ...c.byDay.map(d => d.cost));
    const delta = c.prevTotal > 0.5 ? Math.round((c.total / c.prevTotal - 1) * 100) : null;
    h += '<div class="chero"><b>' + usd(c.total) + '</b><small>zu API-Listenpreisen in ' + n + ' Tagen</small>' +
      '<span>Ø ' + usd(c.total / n) + ' pro Tag · ' + tok(c.msgs) + ' Antworten' + (delta != null ? ' · ' + (delta >= 0 ? "+" : "−") + Math.abs(delta) + ' % zum Zeitraum davor' : "") + '</span></div>';
    const sel = c.byDay.find(d => d.day === costSel) || c.byDay[n - 1];
    h += '<div class="cchart"><div class="cgrid"><span>' + usd(max) + '</span></div><div class="cbars' + (n > 40 ? " dense" : "") + '" role="img" aria-label="Kosten pro Tag">' +
      c.byDay.map(d => '<button type="button" class="cbar' + (d.day === sel.day ? " sel" : "") + '" data-cday="' + esc(d.day) + '" title="' + esc(dShort(d.day)) + ': ' + usd(d.cost) + '" aria-label="' + esc(dShort(d.day)) + ': ' + usd(d.cost) + '"><i style="height:' + (d.cost > 0 ? Math.max(1.5, d.cost / max * 100).toFixed(1) : 0) + '%"></i></button>').join("") + '</div>' +
      '<div class="caxis"><span>' + esc(dShort(c.byDay[0].day)) + '</span><span>' + esc(dShort(c.byDay[n - 1].day)) + '</span></div></div>' +
      '<div class="cday"><b>' + esc(dShort(sel.day)) + '</b><span>' + usd(sel.cost) + '</span>' + (sel.top.length ? '<small data-noi18n>' + sel.top.map(t => esc(t.project) + " " + usd(t.cost)).join(" · ") + '</small>' : '<small>nichts gelaufen</small>') + '</div>';
    if (c.byProject.length) {
      const top = c.byProject.slice(0, 10), rest = c.byProject.slice(10), pmax = top[0].cost || 1;
      const row = (name, cost, own) => '<div class="crow"><span class="cn"' + (own ? "" : " data-noi18n") + '>' + esc(name) + '</span><span class="cv">' + usd(cost) + '<small>' + (c.total ? Math.round(cost / c.total * 100) : 0) + ' %</small></span><span class="ctrack"><i style="width:' + (cost / pmax * 100).toFixed(1) + '%"></i></span></div>';
      h += '<div class="gsec">Projekte</div><div class="cbox">' + top.map(p => row(p.project, p.cost)).join("") +
        (rest.length ? row(T("Weitere ({n})", { n: rest.length }), rest.reduce((x, p) => x + p.cost, 0), true) : "") + '</div>';
    }
    if (c.bySession.length) h += '<div class="gsec">Teuerste Sitzungen</div><div class="cbox">' + c.bySession.slice(0, 10).map(x =>
      '<button type="button" class="csess" data-cost-session="' + esc(x.sessionId) + '"><span class="cn"><b data-noi18n>' + esc(x.project) + '</b>' + (x.pane ? '<span class="pill working">läuft</span>' : x.sleeping ? '<span class="pill">schläft</span>' : "") + '</span>' +
      '<span class="cv">' + usd(x.cost) + '</span><small>' + esc(T("zuletzt {wann}", { wann: ago(x.last) }) + (x.sub >= 0.01 ? " · " + T("davon Subagents {betrag}", { betrag: usd(x.sub) }) : "")) + '</small></button>').join("") + '</div>';
    if (c.byModel.length) h += '<div class="gsec">Modelle</div><div class="cbox">' + c.byModel.map(m => '<div class="crow plain"><span class="cn">' + esc(exactModel(m.model)) + '</span><span class="cv">' + usd(m.cost) + '<small>' + tok(m.msgs) + ' Antworten</small></span></div>').join("") + '</div>';
    return h + '<div class="hint">Mit dem Abo zahlst du das nicht. So viel würde dieselbe Arbeit über die API kosten, samt Subagents.</div></div>';
  }

  // Einstellungen und Push
  const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  function sw(key, label, sub, on) {
    return '<div class="row"><div class="lbl">' + label + (sub ? '<small>' + sub + '</small>' : "") + '</div><button type="button" class="switch" role="switch" data-sw="' + key + '" aria-checked="' + !!on + '" aria-label="' + label + '"></button></div>';
  }
  // Nur Agents anbieten, die auf dem Rechner eingerichtet sind; die Shell geht immer
  const KIND_CHIP = { claude: "Claude Code", codex: "Codex", opencode: "Lokale KI" };
  function kindChips(selected) {
    return [...feat().kinds, "shell"].map(k => '<button type="button" aria-pressed="' + (k === selected) + '" data-chip data-kind="' + esc(k) + '">' + esc(KIND_CHIP[k] || (k === "shell" ? "Shell" : k)) + '</button>').join("");
  }
  function kindHint(k) {
    const m = feat().localModel;
    return { claude: "Claude Code mit deinem Claude-Abo.", codex: "OpenAI Codex mit deinem ChatGPT-Abo.", opencode: "opencode mit " + (m || "einem lokalen Modell") + ". Nichts verlässt das eigene Netz.", shell: "Eine leere Shell im Projektordner." }[k] || "";
  }
  function settingsPane() {
    const ex = S.agents[0] ? S.agents[0].project : "Projekt";
    return '<div class="topbar gutter"><div class="brand"><b style="font-size:20px">Einstellungen</b></div></div><div class="scroll gutter"><div class="set">' +
      '<div class="gh">Sprache</div><div class="group"><div class="row"><div class="lbl">Sprache der App<small>Gilt für dieses Gerät</small></div><div class="chips">' +
        '<button type="button" data-lang="en" aria-pressed="' + (I18N.lang === "en") + '">English</button><button type="button" data-lang="de" aria-pressed="' + (I18N.lang === "de") + '">Deutsch</button></div></div>' +
        '<div class="row"><div class="field" style="flex:1;margin:0"><label for="sName">Name der App</label><input id="sName" maxlength="30" autocomplete="off" value="' + esc(settings.name || "herdr") + '"><small>Oben links, im Titel des Tabs und in Push-Nachrichten, auf allen Geräten</small></div><button type="button" class="btn" data-name-save>Speichern</button></div></div>' +
      '<div class="gh">So sieht eine Push-Nachricht aus</div>' +
      '<div class="lock"><div class="clock">' + new Date().toLocaleTimeString(I18N.locale(), { hour: "2-digit", minute: "2-digit" }) + '</div><div class="date">' + new Date().toLocaleDateString(I18N.locale(), { weekday: "long", day: "numeric", month: "long" }) + '</div>' +
        '<div class="notif"><div class="ic">' + esc((settings.name || "h").charAt(0).toLowerCase()) + '</div><div class="a">' + esc(ex) + ' wartet auf dich</div><div class="w">jetzt</div><div class="b">Titel der Sitzung</div></div>' +
      '</div>' +
      '<div class="gh">Benachrichtigen, wenn ein Agent</div>' +
      '<div class="group">' + sw("blocked", "auf eine Freigabe wartet", "Kommt immer, auch nachts", settings.notify.blocked) + sw("done", "fertig ist", "", settings.notify.done) + sw("working", "anfängt zu arbeiten", "Meist zu viel, darum aus", settings.notify.working) +
        sw("detail", "Befehl und Antwort in der Mitteilung zeigen", "Bei Freigaben der Befehl mit Erlauben und Ablehnen direkt in der Mitteilung, bei „fertig“ der Anfang der Antwort. Aus: nur Projekt und Status.", settings.notify.detail === true) + '</div>' +
      '<div class="gh">Ruhe</div>' +
      '<div class="group">' + sw("quiet", "Nachts nur Freigaben, 22:00 bis 7:00", "„Fertig“ und „Arbeitet“ kommen dann nicht", settings.quiet) + '</div>' +
      '<div id="secWrap"' + (integ.sec ? "" : " hidden") + '><div class="gh">Anmeldung</div><div class="group" id="secGroup">' + secSetHTML() + '</div></div>' +
      '<div class="gh">Sichern und umziehen</div><div class="group" id="bkGroup">' + bkSetHTML() + '</div>' +
      '<div class="gh">Rückmeldung</div>' +
      '<div class="group"><div class="row"><div class="lbl">Etwas geht nicht?<small>Landet als Issue auf GitHub. Das Repo ist öffentlich: vor dem Senden siehst du genau, was rausgeht, Schlüssel, Adressen und Namen werden geschwärzt.</small></div><button type="button" class="btn" data-report="bug">Melden</button></div>' +
        '<div class="row"><div class="lbl">Idee oder Wunsch?<small>Schlag eine neue Funktion oder Verbesserung vor. Landet ebenfalls öffentlich als Issue auf GitHub.</small></div><button type="button" class="btn" data-report="idea">Vorschlagen</button></div></div>' +
      '<div class="gh">Systemzustand</div>' +
      '<div class="group" id="doctorGroup">' + doctorSetHTML() + '</div>' +
      '<div class="gh">Update</div>' +
      '<div class="group" id="updGroup">' + updSetHTML() + '</div>' +
      '<div id="prWrap">' + prSetHTML() + '</div>' +
      '<div class="gh">E-Mail</div>' +
      '<div class="group" id="mailGroup">' + mailSetHTML() + '</div>' +
      '<div class="gh">Hintergrund-KI</div>' +
      '<div class="group" id="aiGroup">' + aiSetHTML() + '</div>' +
      '<div class="gh">KI-Standardmodelle</div><div class="group" id="modelDefaultsGroup">' + modelDefaultsHTML() + '</div>' +
      '<div class="gh">Funktionen</div>' +
      '<div class="group" id="featGroup">' + featSetHTML() + '</div>' +
      '<div class="gh">Agents</div>' +
      '<div class="group" id="trustGroup">' + trustSetHTML() + '</div>' +
      '<div class="gh">Arbeitsspeicher</div>' +
      '<div class="group" id="sleepGroup">' + sleepSetHTML() + '</div>' +
      '<div class="gh">Spracheingabe</div>' +
      '<div class="group" id="voiceGroup">' + voiceSetHTML() + '</div>' +
      '<div class="gh">Gespräch und Stimme</div>' +
      '<div class="group" id="ttsGroup">' + ttsSetHTML() + '</div>' +
      (feat().telegram ? '<div class="gh">Telegram</div>' +
      '<div class="group" id="tgGroup">' + tgSetHTML() + '</div>' : "") +
      '<div class="gh">Anhänge</div>' +
      '<div class="group" id="storeGroup">' + storeSetHTML() + '</div>' +
      (S.browser ? '<div class="gh">Browser (MCP)</div>' +
      '<div class="group" id="browserSetGroup">' + browserSetHTML() + '</div>' : "") +
      '<div class="gh">Dieses Gerät</div>' +
      '<div class="group" id="pushGroup"><div class="row"><div class="lbl">Push-Nachrichten<small id="pushInfo">Prüfe …</small></div><span id="pushAction"></span></div>' +
      '<div class="row"><div class="lbl">Darstellung<small>Folgt dem Gerät (hell oder dunkel)</small></div></div></div>' +
      '</div></div>';
  }
  // Systemzustand: Prüfungen des Servers (Texte kommen schon in der Sprache der App), Ampel je Prüfung und Hinweis, was zu tun ist
  function doctorSetHTML() {
    const v = integ.doctor;
    if (!v) return '<div class="row"><div class="lbl">Prüfe …</div></div>';
    if (v.error) return '<div class="row"><div class="lbl">Prüfung ging nicht<small data-noi18n>' + esc(T(v.error)) + '</small></div><button type="button" class="btn" data-doctor-run>Neu prüfen</button></div>';
    const n = lv => v.checks.filter(c => c.level === lv).length, e = n("error"), w = n("warn");
    const sum = !e && !w ? T("Alles in Ordnung") : [e ? PL(e, "1 Fehler", "{n} Fehler") : "", w ? PL(w, "1 Warnung", "{n} Warnungen") : ""].filter(Boolean).join(", ");
    return '<div class="row"><div class="lbl">' + esc(sum) + '<small>Was für einen reibungslosen Betrieb nötig ist</small></div><button type="button" class="btn" data-doctor-run' + (v.busy ? " disabled" : "") + '>' + (v.busy ? "Prüfe …" : "Neu prüfen") + '</button></div>' +
      v.checks.map(c => '<div class="row dcheck"><span class="lamp ' + (c.level === "error" ? "error" : c.level === "warn" ? "warn" : "ok") + '" role="img" aria-label="' + (c.level === "error" ? "Fehler" : c.level === "warn" ? "Warnung" : "In Ordnung") + '"></span><div class="lbl" data-noi18n>' + esc(c.text) + (c.hint ? '<small>' + esc(c.hint) + '</small>' : "") + '</div></div>').join("");
  }
  function loadDoctor() {
    if (integ.doctor && !integ.doctor.error) integ.doctor.busy = true;
    paintGroup("doctorGroup", doctorSetHTML);
    API.get("/api/doctor").then(v => { integ.doctor = { checks: v.checks || [] }; }).catch(e => { integ.doctor = { error: e.message || "Fehler" }; })
      .then(() => paintGroup("doctorGroup", doctorSetHTML));
  }
  // Claude Code fragt in einem neuen Ordner „Diesem Ordner vertrauen?“; auf Wunsch beantwortet der Server das selbst
  const trustSetHTML = () => sw("autoTrust", "Ordner-Vertrauen selbst bestätigen", "Beantwortet die Frage von Claude Code „Diesem Ordner vertrauen?“ automatisch. Aus ist sicherer: die Frage schützt vor Hooks und MCP-Servern aus fremden Repos.", !!settings.autoTrust);
  const SLEEP_OPTS = [[0, "Nie"], [2, "2 Std"], [6, "6 Std"], [12, "12 Std"], [24, "1 Tag"], [48, "2 Tage"]];
  function sleepSetHTML() {
    const n = sleepers().length;
    return '<div class="row col"><div class="lbl">Untätige Agents schlafen legen nach<small>Beendet den Agent, wenn so lange keine Nachricht kam (je Agent etwa 300 MB). Angeheftete und arbeitende bleiben. Sie bleiben gestrichelt in der Liste, Tippen weckt sie auf' + (n ? " (gerade " + n + " schlafend)" : "") + '.</small></div>' +
      '<div class="chips">' + SLEEP_OPTS.map(([h, l]) => '<button type="button" data-sleep-hours="' + h + '" aria-pressed="' + ((settings.sleepHours ?? 12) === h) + '">' + l + '</button>').join("") + '</div></div>';
  }
  // Einstellungen der Spracheingabe und der Browser-Integration: vom Server geladen, Gruppen werden einzeln neu gezeichnet
  const integ = { doctor: null, voice: null, browser: null, tts: null, tg: null, store: null, feat: null, ai: null, mail: null, mailSec: null, sec: null, secTotp: null };
  // Funktionen an- und abschalten, wie im Installationsassistenten. Was nicht installiert ist, bleibt grau mit Hinweis.
  function featSetHTML() {
    const v = integ.feat;
    if (!v) return '<div class="row"><div class="lbl">Lade …</div></div>';
    const f = v.features, a = v.avail, INST = "nicht installiert, einrichten mit install.sh";
    const row = (key, label, sub, on, can) => '<div class="row"><div class="lbl">' + label + (sub ? '<small>' + esc(sub) + '</small>' : "") + '</div><button type="button" class="switch" role="switch" data-feat="' + key + '" aria-checked="' + !!on + '" aria-label="' + esc(label) + '"' + (can ? "" : " disabled") + '></button></div>';
    const kind = (k, label, sub) => row("kind:" + k, label, a[k] ? sub : INST, f.kinds.includes(k), a[k] || f.kinds.includes(k));
    return '<div class="row"><div class="lbl">Einrichtungsassistent<small>Konten von Claude, Codex und GitHub anmelden</small></div><button type="button" class="btn" data-setup-open>Öffnen</button></div>' +
      kind("claude", "Claude Code", "Agent mit Claude-Abo") +
      kind("codex", "Codex", "Agent mit ChatGPT-Abo" + (v.docker ? " · Sandbox: Container" : "")) +
      kind("opencode", "Lokale KI", "opencode mit lokalem Modell") +
      (f.kinds.includes("opencode") ? '<div class="row col">' + field("fModel", "Name des lokalen Modells", f.localModel, 'placeholder="z. B. Qwen 3.5 9B" maxlength="40"') + '</div>' : "") +
      (v.docker ? browserRow(v, row) : row("browser", "Browser-Tab", a.browser ? "Chrome der Agents ansehen und bedienen" : "nicht eingerichtet, einrichten mit install.sh", f.browser && a.browser, a.browser)) +
      row("telegram", "Telegram", "Ergebnisse von Aufträgen per Telegram", f.telegram, true) +
      row("mail", "E-Mail für Aufträge", a.smtp ? "Versand aus der App über deinen Mailserver (unten bei E-Mail)" : a.mailMcp ? "kein Mailserver eingerichtet, der Agent schickt über sein Mail-Werkzeug" : "unten bei E-Mail einen Mailserver eintragen", f.mail, true) +
      row("search", "Suche in allen Verläufen", a.rg ? "über ripgrep" : "ripgrep fehlt", f.search, a.rg || f.search) +
      row("gh", "Pull Requests und CI", a.gh ? "über die GitHub CLI" : "GitHub CLI fehlt", f.gh, a.gh || f.gh) +
      row("answers", "Antwortknöpfe", answersSub(v.answers), v.answers.state !== "aus", Object.values(v.answers.agents).some(x => x !== "eigen")) +
      (a.claude && f.kinds.includes("claude") ? row("tips", "Tipps in Claude Code", "Plugin „You should know“ mit „Wusste ich schon“", v.tips, true) : "") +
      (f.kinds.some(k => k === "codex" || k === "opencode") ? row("agentTips", "Tipps für Codex und opencode", "Karte über dem Eingabefeld, gemerkt auf dem Server", f.agentTips !== false, true) : "") +
      row("usage", "Abo-Anzeige im Kopf", v.usage === "fremd" ? "es gibt schon eine andere Statuszeile in ~/.claude/settings.json" : "Statuszeile in ~/.claude/settings.json", v.usage === "an", v.usage !== "fremd");
  }
  // Docker-Betrieb: der Schalter lädt und startet Chrome über ctl bzw. hält ihn an; Fortschritt aus /api/settings/features
  const B_PHASE = { pull: "Chrome wird heruntergeladen", start: "Chrome wird gestartet", connect: "Agents werden mit dem Browser verbunden", stop: "Browser wird ausgeschaltet" };
  const bBusy = j => !!(j && B_PHASE[j.phase]);
  function browserRow(v, row) {
    const f = v.features, a = v.avail, j = v.browserJob;
    if (bBusy(j)) return '<div class="row"><div class="lbl">Browser für die Agents<small><span>' + B_PHASE[j.phase] + ' …</span>' + (j.phase === "pull" && typeof j.percent === "number" ? ' <span data-noi18n>' + j.percent + ' %</span>' : "") + '</small></div><button type="button" class="switch" role="switch" data-feat="browser" aria-checked="' + !!j.on + '" aria-label="Browser für die Agents" disabled></button></div>';
    const sub = !v.browserX64 ? "Chrome gibt es für Linux nur auf x86_64"
      : !a.browser ? "install.sh erneut ausführen, dann lässt er sich hier einschalten"
      : j && j.phase === "failed" ? "Umschalten ging nicht, bitte erneut versuchen"
      : f.browser ? "Chrome läuft, die Agents können ihn bedienen. Ausschalten behält die Anmeldungen im Browser"
      : "Beim Einschalten lädt die App Chrome herunter (etwa 1,1 GB, auf der Platte rund 4,5 GB) und verbindet ihn mit den Agents";
    return row("browser", "Browser für die Agents", sub, f.browser && a.browser, a.browser && v.browserX64);
  }
  let bPollT = null;
  function browserPower(on) {
    API.post("/api/browser/power", { on }).then(() => { toast(on ? "Browser wird eingerichtet …" : "Browser wird ausgeschaltet …"); browserPoll(); }, e => { toast(e.message); API.get("/api/settings/features").then(v => { integ.feat = v; paintInteg(); }); });
  }
  function browserPoll() {
    clearTimeout(bPollT);
    API.get("/api/settings/features").then(v => {
      integ.feat = v; paintInteg();
      const j = v.browserJob;
      if (bBusy(j)) { bPollT = setTimeout(browserPoll, 1500); return; }
      refreshState();
      if (j && j.phase === "done") toast(j.on ? "Browser läuft" : "Browser ist aus");
      else if (j && j.phase === "failed") toast(j.error || "Das ging nicht");
    }).catch(() => { bPollT = setTimeout(browserPoll, 3000); });
  }
  // Update aus GitHub: Stand, neue Commits, Testergebnis, ein Knopf. Punkt am Tab Einstellungen, wenn es losgehen kann.
  let upd = null, updApplying = false;
  const CI_TXT = { ok: "Tests auf GitHub bestanden", fail: "Tests auf GitHub fehlgeschlagen", pending: "Tests auf GitHub laufen noch", none: "keine Tests auf GitHub", unknown: "Testergebnis unbekannt" };
  function updSetHTML() {
    const u = upd;
    if (!u) return '<div class="row"><div class="lbl">Prüfe …</div></div>';
    const when = u.checkedAt ? new Date(u.checkedAt).toLocaleString(I18N.locale(), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
    const cur = u.current ? u.current.slice(0, 7) : "?";
    const rel = u.channel === "release";
    // Im Kanal Releases zählt die Version; ein Stand ohne Release-Tag heißt Entwicklungsstand
    const inst = rel ? (u.version ? esc(u.version) : T("Entwicklungsstand {sha}", { sha: cur })) : esc(cur) + (u.docker === "image" ? " (Image)" : u.branch ? " (" + esc(u.branch) + ")" : "");
    let h = '<div class="row"><div class="lbl">' + (u.available ? (rel ? "Neue Version verfügbar" : "Neuer Stand verfügbar") : "Aktuell") + '<small>Installiert: ' + inst + (when ? ", geprüft " + esc(when) : "") + '</small></div>' +
      '<button type="button" class="btn" data-upd-check' + (u.busy || updApplying ? " disabled" : "") + '>Prüfen</button></div>';
    const unk = u.state === "unknown", prt = u.state === "prtest";
    // Hinweis des Servers (z. B. Ordner folgt nicht main); im Zustand unbekannt setzt die Oberfläche den Satz selbst, damit er übersetzbar ist
    if (unk) h += '<div class="row"><div class="lbl" data-noi18n>' + esc(T("Der App-Ordner steht auf {x}, Updates gibt es nur auf main", { x: u.branch && u.branch !== "HEAD" ? u.branch : cur })) + '</div></div>';
    else if (u.note) h += '<div class="row"><div class="lbl">' + esc(u.note) + '</div></div>';
    // Letztes Update ließ die App nicht starten, der Server ist zurück auf den vorigen Stand (Satz kommt vom Server)
    if (u.failed) h += '<div class="row updfail"><div class="lbl">Update fehlgeschlagen<small>' + esc(u.failed) + '</small></div><button type="button" class="btn" data-upd-dismiss>Ausblenden</button></div>';
    if (u.error) h += '<div class="row"><div class="lbl">Prüfen ging nicht<small>' + esc(u.error) + '</small></div></div>';
    if (u.docker === "dev") h += '<div class="row"><div class="lbl">Entwicklungsmodus<small>Die App läuft aus dem eingehängten Quellordner, aktualisiert wird dort über git.</small></div></div>';
    else if (unk) { /* kein Update, nur der Hinweis oben */ }
    else if (prt) {
      // Neuer Stand des getesteten PRs; geschlossen oder gemergt meldet das Banner
      if (u.available && u.pr && u.pr.state === "open") h += '<div class="row col"><div class="lbl" data-noi18n>' + esc(T("Update für PR #{n}", { n: u.pr.number })) + '<small>' + (u.behind === 1 ? "1 neuer Commit" : u.behind + " neue Commits") + '</small></div>' +
        (u.blocker ? '<div class="hint">' + esc(u.blocker) + '</div>' : "") +
        '<button type="button" class="btn primary" data-upd-apply' + (u.blocker || u.busy || updApplying ? " disabled" : "") + '>' + (u.busy || updApplying ? "Aktualisiere …" : "Jetzt aktualisieren") + '</button></div>';
    }
    else if (rel && u.available && u.release) {
      const r = u.release, date = r.at ? new Date(r.at).toLocaleDateString(I18N.locale(), { day: "2-digit", month: "2-digit", year: "numeric" }) : "";
      h += '<div class="row col"><div class="lbl" data-noi18n>' + esc(T("Version {v}", { v: r.tag })) + '<small>' + esc(date) + (webUrl(r.url) ? ' · <a href="' + esc(webUrl(r.url)) + '" target="_blank" rel="noopener">' + esc(T("Auf GitHub ansehen")) + '</a>' : "") + '</small></div>' +
        (r.notes ? '<div class="relnotes msg-text">' + mdText(String(r.notes).slice(0, 6000)) + '</div>' : "") +
        (u.blocker ? '<div class="hint">' + esc(u.blocker) + '</div>' : "") +
        '<button type="button" class="btn primary" data-upd-apply' + (u.blocker || u.busy || updApplying ? " disabled" : "") + '>' + (u.busy || updApplying ? "Aktualisiere …" : "Jetzt aktualisieren") + '</button></div>';
    }
    else if (rel && u.blocker && (u.newer || !u.release)) h += '<div class="row"><div class="lbl">' + esc(u.blocker) + '</div></div>';
    else if (u.available) {
      h += '<div class="row col"><div class="lbl">' + u.behind + (u.behind === 1 ? " neuer Commit" : " neue Commits") + '<small>' +
        (webUrl(u.ciUrl) ? '<a href="' + esc(webUrl(u.ciUrl)) + '" target="_blank" rel="noopener">' + esc(CI_TXT[u.ci] || "") + '</a>' : esc(CI_TXT[u.ci] || "")) + '</small></div>' +
        '<ul class="updlist">' + (u.commits || []).slice(0, 8).map(c => '<li><code>' + esc(c.sha.slice(0, 7)) + '</code> ' + esc(c.subject) + '</li>').join("") + ((u.commits || []).length > 8 ? '<li>…</li>' : "") + '</ul>' +
        (u.blocker ? '<div class="hint">' + esc(u.blocker) + '</div>' : "") +
        '<button type="button" class="btn primary" data-upd-apply' + (u.blocker || u.busy || updApplying ? " disabled" : "") + '>' + (u.busy || updApplying ? "Aktualisiere …" : "Jetzt aktualisieren") + '</button></div>';
    }
    // Im Container: herdr und die Werkzeuge der Agents neu starten (beendet alle Sitzungen, herdr stellt sie wieder her)
    if (u.docker && u.ctl) h += '<div class="row"><div class="lbl">Agents neu starten<small>Startet herdr neu, die Sitzungen kommen danach wieder. Geht nur, wenn kein Agent arbeitet.</small></div><button type="button" class="btn" data-agents-restart>Neu starten</button></div>';
    else if (u.docker) h += '<div class="row"><div class="lbl">Steuerdienst läuft nicht<small>Update und Neustarts gehen erst, wenn der Dienst ctl läuft (docker compose up -d).</small></div></div>';
    return h;
  }
  // PR testen (nur mit Berechtigung, ohne Docker): Liste der offenen PRs, Wechsel mit Bestätigung, Zurück zu Production
  let prt = null;
  const PR_CI = { ok: "Tests grün", pending: "Tests laufen", fail: "Tests rot", none: "keine Tests", unknown: "Testergebnis unbekannt" };
  function prSetHTML() {
    const u = upd || {};
    if (u.docker) return "";
    const allowed = !!(prt && prt.allowed);
    const active = u.state === "prtest" && u.pr ? u.pr.number : null;
    // Zurück geht auch ohne Berechtigung, solange ein Marker da ist (Server prüft dann nicht gh)
    const leave = active != null || (u.state === "unknown" && !!u.pr) || (u.state === "unknown" && allowed);
    if (!allowed && !leave) return "";
    const busy = !!(u.busy || updApplying);
    const lock = u.lock || (prt && prt.lock);
    let h = '<div class="gh">PR testen</div><div class="group">';
    if (allowed && lock) h += '<div class="row"><div class="lbl">' + esc(lock) + '</div></div>';
    else if (allowed && prt.guard === false) h += '<div class="row"><div class="lbl">Der Wächter ist nicht eingerichtet. install-legacy.sh erneut ausführen.</div></div>';
    if (leave) h += '<div class="row prrow active"><div class="lbl" data-noi18n>' + esc(prBannerText()) + '</div>' +
      '<button type="button" class="btn" data-pr-leave' + (busy ? " disabled" : "") + '>' + T("Zurück zu Production") + '</button></div>';
    if (allowed && !lock) {
      const prs = prt.prs || [];
      if (!prs.length && active == null) h += '<div class="row"><div class="lbl">Keine offenen PRs</div></div>';
      for (const p of prs) {
        const can = p.ci === "ok" && !p.tooOld && prt.guard !== false && !busy && p.number !== active;
        h += '<div class="row prrow" data-pr-row="' + p.number + '"><div class="lbl" data-noi18n>' + esc("#" + p.number + " " + p.title) +
          '<small>' + esc(p.author) + (p.fork ? " (Fork)" : "") + ' · ' + esc(T(PR_CI[p.ci] || PR_CI.unknown)) + '</small>' +
          (p.foreign ? '<small class="prwarn">' + esc(T("Fremder Code: läuft mit deinen Anmeldungen (Claude, GitHub, Telegram …)")) + '</small>' : "") +
          (p.tooOld ? '<small class="prwarn">' + esc(T("Zu alt zum Testen, erst auf main aktualisieren")) + '</small>' : "") + '</div>' +
          '<button type="button" class="btn' + (p.number === active ? "" : " primary") + '" data-pr-switch="' + p.number + '" data-sha="' + esc(p.sha) + '"' + (can ? "" : " disabled") + '>' + (p.number === active ? "Aktiv" : "Testen") + '</button></div>';
      }
    }
    return h + '</div>';
  }
  function prBannerText() {
    const u = upd;
    if (!u || u.docker) return "";
    if (u.state === "unknown") return T("App-Ordner nicht auf Production");
    if (u.state !== "prtest" || !u.pr) return "";
    if (u.pr.state === "closed") return T("PR #{n} ist geschlossen", { n: u.pr.number });
    if (u.pr.state === "merged") return T("PR #{n} ist gemergt", { n: u.pr.number });
    return T("Testversion: PR #{n} {title}", { n: u.pr.number, title: u.pr.title || "" });
  }
  function paintPr() {
    const w = $("#prWrap"); if (w) w.innerHTML = prSetHTML();
    const b = $("#prBanner"), t = prBannerText();
    if (b) { b.hidden = !t; $("#prBannerText").textContent = t; app.classList.toggle("has-prbanner", !!t); }
  }
  function loadPr() { API.get("/api/prtest").then(v => { prt = v; paintPr(); }).catch(() => { prt = null; paintPr(); }); }
  function setUpd(v) {
    upd = v;
    if (v && v.boot && bootSeen == null) bootSeen = v.boot;
    const ready = !!(v && v.available && !v.blocker);
    document.querySelectorAll('[data-tab="settings"]').forEach(b => b.classList.toggle("upd", ready));
    const g = $("#updGroup"); if (g) g.innerHTML = updSetHTML();
    paintPr();
    prAlive();
  }
  function loadUpd() { API.get("/api/update").then(v => { setUpd(v); if (!v.docker) loadPr(); }).catch(() => {}); }
  // Im PR-Test: einmal melden, dass die Oberfläche fertig geladen hat (erste Darstellung da und /api/update sagt prtest).
  // Erst damit und nach einer Minute Laufzeit gilt der PR als gesund; sonst setzt der Wächter nach 3 Minuten zurück.
  // Nur eine Seite, die vom laufenden Serverprozess geladen wurde, meldet: ein alter Tab sieht nach dem Neustart
  // eine andere Startkennung (boot) als beim Laden und schweigt.
  let aliveSent = false, bootSeen = null;
  function prAlive() {
    if (aliveSent || !loaded || !upd || upd.state !== "prtest" || !upd.boot || upd.boot !== bootSeen) return;
    aliveSent = true;
    API.post("/api/prtest/alive", { boot: upd.boot }).catch(() => { aliveSent = false; });
  }
  // Fortschritt wie beim Update: Anfrage, Neustart abwarten, Seite neu laden
  async function restartFlow(call, busyText, doneText, failText) {
    if (updApplying) return;
    updApplying = true; setUpd(upd); toast(busyText);
    try {
      await call();
      toast(doneText);
      // Warten, bis der neue Stand antwortet, dann neu laden
      const t0 = Date.now();
      await new Promise(r => setTimeout(r, 2500));
      while (Date.now() - t0 < 90000) {
        try { const h = await fetch("/api/health", { cache: "no-store" }); if (h.ok) break; } catch (_) {}
        await new Promise(r => setTimeout(r, 1000));
      }
      location.reload();
    } catch (e) { updApplying = false; toast(e.message || failText); loadUpd(); }
  }
  const applyUpd = () => restartFlow(() => API.post("/api/update/apply"), "Aktualisiere, das dauert etwas …", "Aktualisiert, die App startet neu …", "Update ging nicht");
  function prSwitch(n, sha) {
    confirmSheet(T("PR #{n} testen?", { n }), T("App startet mit PR #{n} neu. Deine Daten werden vorher gesichert.", { n }), [
      { l: "Testen", kind: "primary", act: () => restartFlow(() => API.post("/api/prtest/switch", { number: n, sha }), "Wechsle, das dauert etwas …", "Die App startet mit der Testversion neu …", "Wechsel ging nicht") },
      { l: "Abbrechen" }]);
  }
  function prLeave() {
    const go = restore => restartFlow(() => API.post("/api/prtest/leave", { restore }), "Wechsle zurück, das dauert etwas …", "Die App startet auf Production neu …", "Zurück ging nicht");
    if (upd && upd.state === "unknown") confirmSheet("Zurück zu Production?", "", [{ l: "Zurück zu Production", kind: "primary", act: () => go(false) }, { l: "Abbrechen" }]);
    else confirmSheet("Zurück zu Production?", "Daten von vor dem Test zurückspielen? Änderungen aus der Testphase (neue Aufträge, Einstellungen) gehen dann verloren.", [
      { l: "Zurückspielen", kind: "primary", act: () => go(true) }, { l: "Behalten", act: () => go(false) }, { l: "Abbrechen" }]);
  }
  // Antwortknöpfe je Agent: in welcher globalen Anweisungsdatei die Regel steht
  const RULE_PATH = { claude: "~/.claude/CLAUDE.md", codex: "~/.codex/AGENTS.md", opencode: "~/.config/opencode/AGENTS.md" };
  function answersSub(x) {
    const parts = Object.entries(x.agents).map(([k, st]) => (KIND_CHIP[k] || k) + ": " + (st === "eigen" ? "von Hand" : st === "an" ? "an" : "aus"));
    return "Regel in " + Object.keys(x.agents).map(k => RULE_PATH[k] || k).join(", ") + (parts.length > 1 || x.state !== "aus" ? " (" + parts.join(", ") + ")" : "") + ". Gilt für neu gestartete Sitzungen";
  }
  function saveFeat(patch) {
    API.put("/api/settings/features", patch).then(v => { integ.feat = v; paintInteg("featGroup"); refreshState(); toast("Gespeichert"); })
      .catch(e => { toast(e.message || "Ging nicht"); paintInteg(); });
  }
  // Modell fürs Gespräch: aus dem Katalog der Hintergrund-KI, je KI gemerkt; nur bei mehr als einem Modell
  // KI und Modell fürs Gespräch: jede eingerichtete KI wählbar, ohne Wahl die Hintergrund-KI; Modell je KI gemerkt
  function talkPick(v) {
    if (!v.talkEngine && !v.talkModel && !Object.keys(v.talkModels || {}).length) return {};
    const e = v.talkEngine && catOf(v.talkEngine) ? v.talkEngine : aiProv();
    return engPick({ engine: e, model: (v.talkModels || {})[e] || (e === "claude" ? v.talkModel : "") });
  }
  function talkModelHTML(v) {
    if (!MC) { loadModels().then(paintInteg); return ""; }
    const sel = engSelect("data-talkpick", "tPick", talkPick(v), false, "KI und Modell im Gespräch");
    return sel ? '<div class="field"><label for="tPick">KI und Modell im Gespräch</label>' + sel + '<div class="hint">Kleinere Modelle antworten schneller.</div></div>' : "";
  }
  const TTS_VOICES = ["marin", "cedar", "coral", "nova", "sage", "shimmer", "alloy", "ash", "ballad", "echo", "fable", "onyx", "verse"];
  function ttsSetHTML() {
    const v = integ.tts;
    if (!v || !v.model) return '<div class="row"><div class="lbl">Lade …</div></div>';
    return '<div class="row col">' +
      '<div class="lbl">Live-Gespräch mit einem Agent<small>Kopfhörer-Knopf im Chat. Es denkt ' + esc(aiName()) + ' (über ' + esc(aiPlan()) + '), die Stimme kommt von ' + (v.keyHint ? "einem OpenAI-kompatiblen Dienst, Schlüssel " + esc(v.keyHint) : "der Browser-Stimme, solange kein Schlüssel hinterlegt ist") + '.</small></div>' +
      talkModelHTML(v) +
      '<div class="field"><label>Stimme</label><div class="chips">' + TTS_VOICES.map(k => '<button type="button" data-tts-voice="' + k + '" aria-pressed="' + (v.voice === k) + '">' + k + '</button>').join("") + '</div></div>' +
      field("tBase", "Adresse (OpenAI-kompatibel)", v.baseUrl, ' inputmode="url"') +
      field("tModel", "Sprachmodell", v.model) +
      field("tInstr", "Sprechweise", v.instructions) +
      field("tKey", "API-Schlüssel", "", ' type="password" placeholder="' + esc(v.keyHint ? "gespeichert: " + v.keyHint + ", leer lassen zum Behalten" : "OpenAI-API-Schlüssel (sk-…)") + '"') +
      '<div class="btnrow"><button type="button" class="btn primary" data-tsave>Speichern</button><button type="button" class="btn" data-ttest>Probehören</button>' +
      (v.keyHint ? '<button type="button" class="btn" data-tclear>Schlüssel löschen</button>' : "") + '</div>' +
    '</div>';
  }
  function tgSetHTML() {
    const v = integ.tg;
    if (!v) return '<div class="row"><div class="lbl">Lade …</div></div>';
    const groups = v.groups || [];
    return '<div class="row col">' +
      '<div class="lbl">Bot<small>' + (v.keyHint ? "Eingerichtet, Bot " + esc(v.keyHint) : "Bot bei @BotFather anlegen und den Token hier eintragen") + '</small></div>' +
      field("gToken", "Bot-Token", "", ' type="password" placeholder="' + esc(v.keyHint ? "gespeichert: " + v.keyHint + ", leer lassen zum Behalten" : "123456789:ABC…") + '"') +
      '<div class="btnrow"><button type="button" class="btn primary" data-gsave>Token speichern</button></div>' +
    '</div>' +
    groups.map(g => {
      const def = g.id === v.chat;
      return '<div class="row tgrow"><div class="lbl">' + esc(g.title || "Ohne Namen") + (def ? ' <span class="tgdef">Standard</span>' : "") + '<small>' + esc(g.id) + (def ? " · allgemeine Benachrichtigungen und Aufträge ohne eigene Gruppe" : "") + '</small></div>' +
        '<div class="btnrow">' + (def ? "" : '<button type="button" class="btn" data-gdef="' + esc(g.id) + '">Als Standard</button>') +
        '<button type="button" class="btn" data-gtest="' + esc(g.id) + '">Test</button>' +
        (g.title ? "" : '<button type="button" class="btn" data-gname="' + esc(g.id) + '">Namen holen</button>') +
        '<button type="button" class="btn danger" data-gdel="' + esc(g.id) + '">Entfernen</button></div></div>';
    }).join("") +
    '<div class="row col">' +
      '<div class="lbl">Gruppe hinzufügen<small>Bot in die Gruppe aufnehmen, dann die Chat-ID eintragen. Die steht z. B. in web.telegram.org in der Adresse der Gruppe (Zahl mit Minus).</small></div>' +
      field("gNew", "Chat-ID", "", ' inputmode="numeric" placeholder="z. B. -5119708328" autocapitalize="off" spellcheck="false"') +
      '<div class="btnrow"><button type="button" class="btn primary" data-gadd' + (v.keyHint ? "" : " disabled") + '>Hinzufügen</button></div>' +
    '</div>';
  }
  const mb = b => b >= 1e9 ? de(b / 1e9, 1) + " GB" : b >= 1e6 ? de(b / 1e6, 1) + " MB" : Math.round(b / 1e3) + " kB";
  function storeSetHTML() {
    const v = integ.store;
    if (!v || !v.uploads) return '<div class="row"><div class="lbl">Lade …</div></div>';
    return '<div class="row col"><div class="lbl">Angehängte Dateien und Bilder löschen nach<small>' + esc(T("Belegt: {dateien} Dateien ({dgr}), {bilder} Bilder ({bgr}). Geprüft wird stündlich.", { dateien: Number(v.uploads.count) || 0, dgr: mb(v.uploads.bytes), bilder: Number(v.images.count) || 0, bgr: mb(v.images.bytes) })) + '</small></div>' +
      '<div class="chips">' + [[7, "7 Tagen"], [14, "14 Tagen"], [30, "30 Tagen"], [90, "90 Tagen"], [0, "Nie"]].map(([d, l]) => '<button type="button" data-store-days="' + d + '" aria-pressed="' + (v.days === d) + '">' + l + '</button>').join("") + '</div></div>';
  }
  const VPRESET = { groq: ["https://api.groq.com/openai/v1", "whisper-large-v3-turbo"], openai: ["https://api.openai.com/v1", "whisper-1"] };
  // Passwortfelder: Chrome ignoriert autocomplete="off" und füllt gespeicherte Passwörter ein, new-password verhindert das
  const field = (id, label, value, extra) => '<div class="field"><label for="' + id + '">' + label + '</label><input id="' + id + '" value="' + esc(value || "") + '" autocomplete="' + (/type="password"/.test(extra || "") ? "new-password" : "off") + '" autocapitalize="off" spellcheck="false"' + (extra || "") + '></div>';
  function voiceSetHTML() {
    const v = integ.voice;
    if (!v) return '<div class="row"><div class="lbl">Lade …</div></div>';
    const src = v.keySource === "app" ? "aus der App" : v.keySource === "dienst" ? "aus dem Dienst" : "";
    return '<div class="row col">' +
      '<div class="lbl">Sprachnachrichten umwandeln<small>' + (v.keyHint ? "Schlüssel " + esc(v.keyHint) + " " + src : "Noch kein Schlüssel, das Mikrofon nutzt das Diktat des Geräts") + '</small></div>' +
      '<div class="chips"><button type="button" data-vpreset="groq">Groq</button><button type="button" data-vpreset="openai">OpenAI</button></div>' +
      field("vBase", "Adresse (OpenAI-kompatibel)", v.baseUrl, ' inputmode="url"') +
      field("vModel", "Modell", v.model) +
      field("vLang", "Sprache", v.language, ' placeholder="leer: erkennt der Anbieter"') +
      field("vKey", "API-Schlüssel", "", ' type="password" placeholder="' + esc(v.keyHint ? "gespeichert: " + v.keyHint + ", leer lassen zum Behalten" : "API-Schlüssel") + '"') +
      '<div class="btnrow"><button type="button" class="btn primary" data-vsave>Speichern</button><button type="button" class="btn" data-vtest>Testen</button>' +
      (v.keySource === "app" ? '<button type="button" class="btn" data-vclear>App-Schlüssel löschen</button>' : "") + '</div>' +
    '</div>';
  }
  function browserSetHTML() {
    const b = integ.browser;
    if (!b) return '<div class="row"><div class="lbl">Lade …</div></div>';
    const c = b.container, m = b.mcp;
    const since = c.since ? new Date(c.since).toLocaleString(I18N.locale(), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
    return '<div class="row"><div class="lbl">Chrome-Container<small>' + (c.state === "running" ? "läuft seit " + esc(since) : esc(c.state)) + '</small></div>' + (b.canRestart === false ? "" : '<button type="button" class="btn" data-brestart>Neu starten</button>') + '</div>' +
      '<div class="row"><div class="lbl">DevTools-Port<small>' + (b.cdp.ok ? esc(b.cdp.browser || "erreichbar") : "nicht erreichbar") + '</small></div></div>' +
      // Je eingerichtetem Agent ein Eintrag; ältere Server liefern nur den von Claude Code
      (b.mcps || [{ kind: "claude", mcp: m }]).map((x, i) => '<div class="row"><div class="lbl">MCP-Server in ' + esc(x.kind === "opencode" ? "opencode" : KIND_CHIP[x.kind] || x.kind) + '<small>' + (x.mcp ? (x.mcp.connected ? "verbunden" : esc(x.mcp.status || "nicht verbunden")) + (x.mcp.version ? " · @playwright/mcp " + esc(x.mcp.version) : "") : "nicht eingetragen") + '</small></div>' + (i === 0 ? '<button type="button" class="btn" data-brefresh>Prüfen</button>' : "") + '</div>').join("") +
      // Version und Adresse ändern geht über "claude mcp", also nur mit Claude Code; sonst über install.sh
      (!(b.mcps || [{ kind: "claude" }]).some(x => x.kind === "claude") ? '<div class="row"><small class="muted">Version und Adresse ändert install.sh, wenn du es erneut ausführst.</small></div>' : '<div class="row col">' +
        field("bVer", "Version von @playwright/mcp", m && m.version) +
        (b.latest ? '<div class="btnrow"><small class="muted">Neueste: ' + esc(b.latest) + '</small>' + (m && m.version === b.latest ? "" : '<button type="button" class="btn" data-blatest>Übernehmen</button>') + '</div>' : "") +
        field("bCdp", "DevTools-Adresse", (m && m.cdp) || "http://127.0.0.1:9222", ' inputmode="url"') +
        '<div class="btnrow"><button type="button" class="btn primary" data-bsave>MCP-Server neu eintragen</button></div>' +
        '<small class="muted">Gilt für Claude Code. Neue Agents nutzen das sofort, laufende erst nach einem Neustart.</small>' +
      '</div>');
  }
  // E-Mail per SMTP: die App verschickt Ergebnisse von Aufträgen selbst, egal welche KI sie erarbeitet hat
  const MAIL_PRESET = { gmail: ["smtp.gmail.com", 465, "tls"], outlook: ["smtp.office365.com", 587, "starttls"] };
  function mailSetHTML() {
    const m = integ.mail;
    if (!m) return '<div class="row"><div class="lbl">Lade …</div></div>';
    const s = m.smtp || { host: "", port: 465, security: "tls", user: "", from: "" };
    const sec = (k, l) => '<button type="button" data-mail-sec="' + k + '" aria-pressed="' + (s.security === k) + '">' + l + '</button>';
    return '<div class="row col">' +
      '<div class="lbl">Mailserver (SMTP)<small>' + (m.smtp ? "Ergebnisse von Aufträgen gehen von " + esc(s.from) + " aus raus." : "Noch keiner. Gmail: App-Passwort unter myaccount.google.com/apppasswords anlegen.") + '</small></div>' +
      '<div class="chips"><button type="button" data-mail-preset="gmail">Gmail</button><button type="button" data-mail-preset="outlook">Microsoft 365</button></div>' +
      field("mHost", "Server", s.host, ' inputmode="url" placeholder="smtp.example.com"') +
      field("mPort", "Port", String(s.port || ""), ' inputmode="numeric"') +
      '<div class="chips">' + sec("tls", "TLS (465)") + sec("starttls", "STARTTLS (587)") + sec("none", "ohne (Relay im Netz)") + '</div>' +
      field("mFrom", "Absender", s.from, ' inputmode="email" placeholder="ich@example.com"') +
      field("mUser", "Benutzer (leer: ohne Anmeldung)", s.user, ' inputmode="email"') +
      field("mPass", "Passwort bzw. App-Passwort", "", ' type="password" placeholder="' + (m.hasPass ? "gespeichert, leer lassen zum Behalten" : "Passwort") + '"') +
      '<div class="btnrow"><button type="button" class="btn primary" data-mail-save>Speichern</button>' + (m.smtp ? '<button type="button" class="btn" data-mail-test>Testmail an mich</button><button type="button" class="btn" data-mail-off>Entfernen</button>' : "") + '</div>' +
    '</div>';
  }
  function saveMailSet(extra) {
    const m = integ.mail, cur = (m && m.smtp) || {};
    const body = Object.assign({ host: val("mHost"), port: Number(val("mPort")) || 0, security: (integ.mailSec || cur.security || ""), from: val("mFrom"), user: val("mUser") }, extra || {});
    const pass = $("#mPass") ? $("#mPass").value : ""; if (pass) body.pass = pass;
    return API.put("/api/settings/mail", body).then(v => { integ.mail = v; integ.mailSec = null; paintInteg("mailGroup"); API.get("/api/settings/features").then(f => { integ.feat = f; paintInteg(); }); toast(body.host ? "Gespeichert" : "Mailserver entfernt"); });
  }
  // Hintergrund-KI: wer Optimierer, Zusammenfassung, Gespräch und Aufträge übernimmt
  const AI_NAME = { claude: "Claude Code", codex: "Codex", opencode: "Lokale KI (opencode)", openai: "Eigene API" };
  function aiSetHTML() {
    const a = integ.ai;
    if (!a) return '<div class="row"><div class="lbl">Lade …</div></div>';
    const eff = a.effective ? AI_NAME[a.effective] : "keiner";
    const chip = (k, l) => '<button type="button" data-ai-prov="' + k + '" aria-pressed="' + (a.provider === k) + '">' + l + '</button>';
    return '<div class="row col">' +
      '<div class="lbl">Anbieter<small>Für Nachricht verbessern, Zusammenfassen, Live-Gespräch und Aufträge. Gerade aktiv: ' + esc(eff) +
        (a.effective && !a.jobs ? '. Aufträge brauchen Claude Code, Codex oder opencode.' : ". Aufträge wählen ihren Agent selbst.") + '</small></div>' +
      '<div class="chips">' + chip("auto", "Automatisch") + ["claude", "codex", "opencode"].filter(k => feat().kinds.includes(k)).map(k => chip(k, AI_NAME[k])).join("") + chip("openai", "Eigene API") + '</div>' +
      (a.provider === "openai" || a.baseUrl ? field("aiBase", "Adresse (OpenAI-kompatibel, z. B. LiteLLM, Ollama, OpenAI)", a.baseUrl, ' inputmode="url" placeholder="http://127.0.0.1:11434/v1"') +
        field("aiModel", "Modell", a.model) +
        field("aiKey", "API-Schlüssel (leer bei lokalen Diensten)", "", ' type="password" placeholder="' + (a.hasKey ? "gespeichert, leer lassen zum Behalten" : "kein Schlüssel") + '"') : "") +
      '<div class="btnrow">' + (a.provider === "openai" || a.baseUrl ? '<button type="button" class="btn primary" data-ai-save>Speichern</button>' : "") +
        '<button type="button" class="btn" data-ai-test>Testen</button>' + (a.hasKey ? '<button type="button" class="btn" data-ai-clear>Schlüssel löschen</button>' : "") + '</div>' +
    '</div>';
  }
  function saveAiSet(extra) {
    const a = integ.ai;
    const body = Object.assign({ provider: a.provider, baseUrl: $("#aiBase") ? val("aiBase") : a.baseUrl, model: $("#aiModel") ? val("aiModel") : a.model }, extra || {});
    const key = $("#aiKey") ? val("aiKey") : ""; if (key) body.key = key;
    return API.put("/api/settings/ai", body).then(v => { integ.ai = v; paintInteg("aiGroup"); refreshState(); loadModels(true); toast("Gespeichert"); });
  }
  // Eigene Anmeldung (nur ohne Cloudflare): Passwort, Authenticator-App, Passkeys, Abmelden
  const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  const pwField = (id, label, auto) => '<div class="field"><label for="' + id + '">' + label + '</label><input id="' + id + '" type="password" autocomplete="' + auto + '"></div>';
  function secSetHTML() {
    const s = integ.sec; if (!s) return "";
    const st = integ.secTotp, weak = !s.totp && !s.passkeys.length;
    const day = t => new Date(t).toLocaleDateString(I18N.locale());
    return (weak ? '<div class="row"><div class="lbl">Nur mit dem Passwort geschützt<small>Richte eine Authenticator-App oder einen Passkey ein, dann reicht ein erratenes Passwort nicht mehr.</small></div></div>' : "") +
      '<div class="row col"><div class="lbl">Authenticator-App<small>' + (s.totp ? "Eingerichtet: nach dem Passwort fragt die Anmeldung nach einem Code." : "Code als zweiter Schritt nach dem Passwort (Google Authenticator, Aegis, 1Password …).") + '</small></div>' +
      (s.totp
        ? pwField("sPwT", "Passwort zum Entfernen", "current-password") + '<div class="btnrow"><button type="button" class="btn" data-sec-totp-off>Entfernen</button></div>'
        : st
          ? '<div class="qrbox">' + safeSvg(st.svg) + '</div><div class="hint">Mit der App scannen. Auf dem Handy selbst: <a href="' + esc(st.uri) + '">in der Authenticator-App öffnen</a>, oder den Schlüssel abtippen:</div><div class="secret">' + esc(st.secret.replace(/(.{4})/g, "$1 ").trim()) + '</div>' +
            '<div class="field"><label for="sCode">Code aus der App</label><input id="sCode" inputmode="numeric" autocomplete="one-time-code" maxlength="7"></div><div class="btnrow"><button type="button" class="btn primary" data-sec-totp-ok>Bestätigen</button><button type="button" class="btn" data-sec-totp-cancel>Abbrechen</button></div>'
          : '<div class="btnrow"><button type="button" class="btn primary" data-sec-totp>Einrichten</button></div>') +
      '</div>' +
      '<div class="row col"><div class="lbl">Passkeys<small>Anmelden mit Fingerabdruck, Gesicht oder Geräte-PIN, ganz ohne Passwort.</small></div>' +
      s.passkeys.map(p => '<div class="pkrow"><span>' + esc(p.name) + '<small> ' + esc(p.used ? T("seit {datum}, zuletzt {zuletzt}", { datum: day(p.created), zuletzt: day(p.used) }) : T("seit {datum}", { datum: day(p.created) })) + '</small></span><button type="button" class="btn" data-sec-pk-del="' + esc(p.id) + '">Entfernen</button></div>').join("") +
      (window.PublicKeyCredential ? '<div class="btnrow"><button type="button" class="btn' + (s.passkeys.length ? "" : " primary") + '" data-sec-pk-add>Passkey hinzufügen</button></div>' : '<div class="hint">Dieser Browser kann keine Passkeys.</div>') +
      '</div>' +
      '<div class="row col"><div class="lbl">Passwort ändern</div>' + pwField("sOld", "Bisheriges Passwort", "current-password") + pwField("sNew", "Neues Passwort (mindestens 10 Zeichen)", "new-password") +
      '<div class="btnrow"><button type="button" class="btn" data-sec-pw>Ändern</button></div></div>' +
      '<div class="row"><div class="btnrow"><button type="button" class="btn" data-sec-logout>Abmelden</button><button type="button" class="btn" data-sec-logout-all>Alle Geräte abmelden</button></div></div>';
  }
  const paintSec = () => { const g = $("#secGroup"); if (g) g.innerHTML = secSetHTML(); const w = $("#secWrap"); if (w) w.hidden = !integ.sec; };
  const deviceName = () => { const u = navigator.userAgent; return /iPhone/.test(u) ? "iPhone" : /iPad/.test(u) ? "iPad" : /Android/.test(u) ? "Android" : /Mac/.test(u) ? "Mac" : /Windows/.test(u) ? "Windows" : /Linux/.test(u) ? "Linux" : "Passkey"; };
  async function addPasskey() {
    const o = await API.post("/api/auth/passkey/register-options");
    const c = await navigator.credentials.create({ publicKey: { ...o, challenge: unb64u(o.challenge), user: { ...o.user, id: unb64u(o.user.id) }, excludeCredentials: o.excludeCredentials.map(x => ({ type: x.type, id: unb64u(x.id) })) } });
    const r = c.response, pk = r.getPublicKey && r.getPublicKey();
    if (!pk || !r.getAuthenticatorData) throw new Error("Dieser Browser ist für Passkeys zu alt");
    integ.sec = await API.post("/api/auth/passkey/register", { id: b64u(c.rawId), clientDataJSON: b64u(r.clientDataJSON), authenticatorData: b64u(r.getAuthenticatorData()), publicKey: b64u(pk), alg: r.getPublicKeyAlgorithm(), name: deviceName() });
    paintSec(); toast("Passkey hinzugefügt");
  }
  function secClick(t) {
    const err = e => { if (e && e.name !== "NotAllowedError") toast(e.message); };
    if (t.hasAttribute("data-sec-totp")) { API.post("/api/auth/totp/start").then(v => { integ.secTotp = v; paintSec(); }).catch(err); return true; }
    if (t.hasAttribute("data-sec-totp-cancel")) { integ.secTotp = null; paintSec(); return true; }
    if (t.hasAttribute("data-sec-totp-ok")) { API.post("/api/auth/totp/confirm", { code: val("sCode") }).then(v => { integ.sec = v; integ.secTotp = null; paintSec(); toast("Authenticator-App eingerichtet"); }).catch(err); return true; }
    if (t.hasAttribute("data-sec-totp-off")) { API.post("/api/auth/totp/remove", { password: $("#sPwT").value }).then(v => { integ.sec = v; paintSec(); toast("Authenticator-App entfernt"); }).catch(err); return true; }
    if (t.hasAttribute("data-sec-pk-add")) { addPasskey().catch(err); return true; }
    if (t.dataset.secPkDel) { API.del("/api/auth/passkey/" + encodeURIComponent(t.dataset.secPkDel)).then(v => { integ.sec = v; paintSec(); toast("Passkey entfernt"); }).catch(err); return true; }
    if (t.hasAttribute("data-sec-pw")) { API.put("/api/auth/password", { old: $("#sOld").value, password: $("#sNew").value }).then(() => { $("#sOld").value = ""; $("#sNew").value = ""; toast("Passwort geändert"); }).catch(err); return true; }
    if (t.hasAttribute("data-sec-logout") || t.hasAttribute("data-sec-logout-all")) {
      API.post(t.hasAttribute("data-sec-logout") ? "/api/auth/logout" : "/api/auth/logout-all").finally(() => location.replace("/login"));
      return true;
    }
    return false;
  }
  // Zustand exportieren und importieren
  const bk = { secrets: false, file: null, name: "", check: null };
  function bkSetHTML() {
    const c = bk.check;
    return '<div class="row col"><div class="lbl">Exportieren<small>Einstellungen, Aufträge, angeheftete Agents und Tipps als Datei. Laufendes (Aktivität, Verläufe) bleibt draußen.</small></div>' +
      '<div class="row"><div class="lbl">Mit Geheimnissen<small>Schlüssel, Passwörter, Push und Anmeldung, verschlüsselt mit einem eigenen Passwort</small></div><button type="button" class="switch" role="switch" data-bk-sec aria-checked="' + bk.secrets + '" aria-label="Mit Geheimnissen"></button></div>' +
      (bk.secrets ? pwField("bkPw", "Passwort für die Datei (mindestens 10 Zeichen)", "new-password") : "") +
      '<div class="btnrow"><button type="button" class="btn primary" data-bk-export>Exportieren</button></div></div>' +
      '<div class="row col"><div class="lbl">Importieren<small>Ersetzt die enthaltenen Einstellungen, danach startet die App neu.</small></div>' +
      '<input type="file" id="bkFile" accept="application/json,.json" hidden><div class="btnrow"><button type="button" class="btn" data-bk-pick>' + (bk.name ? esc(bk.name) : "Datei wählen") + '</button></div>' +
      (c ? '<div class="hint">Export vom ' + esc(new Date(c.created).toLocaleString(I18N.locale())) + ': ' + (Array.isArray(c.files) ? c.files.length : 0) + ' Dateien' + (Number(c.jobs) > 0 ? ", " + (Number(c.jobs) || 0) + " Aufträge" : "") + (c.hasSecrets ? (c.secret ? ", mit Geheimnissen" : ", Geheimnisse werden übersprungen") : "") + '</div>' : "") +
      (bk.needPw ? pwField("bkInPw", "Passwort der Datei (leer: ohne Geheimnisse)", "current-password") + '<div class="btnrow"><button type="button" class="btn" data-bk-check>Prüfen</button></div>' : "") +
      (c ? '<div class="btnrow"><button type="button" class="btn primary" data-bk-import>Importieren und neu starten</button></div>' : "") + '</div>';
  }
  const paintBk = () => { const g = $("#bkGroup"); if (g) g.innerHTML = bkSetHTML(); };
  function bkCheck() {
    const pw = $("#bkInPw") ? $("#bkInPw").value : "";
    return API.post("/api/backup/check", { file: bk.file, password: pw || undefined, skipSecrets: !pw }).then(c => {
      bk.check = c; bk.pw = pw; bk.needPw = c.hasSecrets && !c.secret; paintBk();
    });
  }
  function bkClick(t) {
    const err = e => toast(e.message);
    if (t.hasAttribute("data-bk-sec")) { bk.secrets = !bk.secrets; paintBk(); return true; }
    if (t.hasAttribute("data-bk-export")) {
      const pw = $("#bkPw") ? $("#bkPw").value : "";
      API.post("/api/backup/export", { secrets: bk.secrets, password: pw }).then(e => {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([JSON.stringify(e, null, 1)], { type: "application/json" }));
        a.download = "herdr-export-" + e.created.slice(0, 10) + ".json"; document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        toast("Export erstellt");
      }).catch(err);
      return true;
    }
    if (t.hasAttribute("data-bk-pick")) {
      const inp = $("#bkFile");
      inp.onchange = () => {
        const f = inp.files && inp.files[0]; if (!f) return;
        f.text().then(txt => { bk.file = JSON.parse(txt); bk.name = f.name; bk.check = null; bk.needPw = !!bk.file.secrets; return bkCheck(); }).catch(e => { bk.file = null; bk.check = null; paintBk(); toast(e instanceof SyntaxError ? "Keine gültige Datei" : e.message); });
      };
      inp.click(); return true;
    }
    if (t.hasAttribute("data-bk-check")) { bkCheck().catch(err); return true; }
    if (t.hasAttribute("data-bk-import")) {
      API.post("/api/backup/import", { file: bk.file, password: bk.pw || undefined, skipSecrets: !bk.pw }).then(r => {
        toast(r.done.length + " Dateien übernommen, die App startet neu");
        setTimeout(() => location.reload(), 6000);
      }).catch(err);
      return true;
    }
    return false;
  }
  // Gruppen der Einstellungen einzeln neu zeichnen, nur wenn sich ihr Inhalt geändert hat. Ungespeicherte Eingaben und der
  // Fokus bleiben stehen (Ladevorgänge, Browser-Fortschritt alle 1,5 s); nur die gerade gespeicherte Gruppe (fresh) zeigt
  // wieder den Stand vom Server.
  const painted = {};
  function paintGroup(id, fn, fresh) {
    const g = $("#" + id); if (!g) return;
    const html = fn();
    if (painted[id] === html && g.dataset.painted === "1" && !fresh) return;
    const keep = {};
    if (!fresh) g.querySelectorAll("input[id],textarea[id],select[id]").forEach(e => {
      const dirty = e.tagName === "SELECT" ? [...e.options].some(o => o.selected !== o.defaultSelected) : e.type === "checkbox" ? e.checked !== e.defaultChecked : e.value !== e.defaultValue;
      if (dirty) keep[e.id] = e.type === "checkbox" ? e.checked : e.value;
    });
    const ae = document.activeElement, focusId = ae && g.contains(ae) && ae.id ? ae.id : null;
    const selr = focusId && typeof ae.selectionStart === "number" ? [ae.selectionStart, ae.selectionEnd] : null;
    keepFocus(g, () => { g.innerHTML = html; });
    painted[id] = html; g.dataset.painted = "1";
    for (const k in keep) { const e = document.getElementById(k); if (e && g.contains(e)) { if (e.type === "checkbox") e.checked = keep[k]; else e.value = keep[k]; } }
    if (focusId && !fresh) { const e = document.getElementById(focusId); if (e && g.contains(e) && document.activeElement !== e) { try { e.focus({ preventScroll: true }); if (selr) e.setSelectionRange(selr[0], selr[1]); } catch (_) {} } }
  }
  function paintInteg(fresh) {
    const f = id => fresh === id;
    paintGroup("mailGroup", mailSetHTML, f("mailGroup"));
    paintGroup("aiGroup", aiSetHTML, f("aiGroup"));
    paintGroup("voiceGroup", voiceSetHTML, f("voiceGroup"));
    paintGroup("browserSetGroup", browserSetHTML, f("browserSetGroup"));
    paintGroup("ttsGroup", ttsSetHTML, f("ttsGroup"));
    paintGroup("tgGroup", tgSetHTML, f("tgGroup"));
    paintGroup("storeGroup", storeSetHTML, f("storeGroup"));
    paintGroup("featGroup", featSetHTML, f("featGroup"));
  }
  function loadInteg() {
    loadDoctor();
    API.get("/api/settings/voice").then(v => { integ.voice = v; paintInteg(); }).catch(e => toast(e.message));
    if (S.browser) API.get("/api/settings/browser").then(b => { integ.browser = b; paintInteg(); }).catch(e => toast(e.message));
    API.get("/api/settings/tts").then(v => { integ.tts = v; paintInteg(); }).catch(e => toast(e.message));
    API.get("/api/settings/telegram").then(v => { integ.tg = v; paintInteg(); }).catch(e => toast(e.message));
    API.get("/api/settings/storage").then(v => { integ.store = v; paintInteg(); }).catch(e => toast(e.message));
    API.get("/api/settings/features").then(v => { integ.feat = v; paintInteg(); if (bBusy(v.browserJob)) browserPoll(); }).catch(e => toast(e.message));
    API.get("/api/settings/ai").then(v => { integ.ai = v; paintInteg(); }).catch(e => toast(e.message));
    API.get("/api/settings/mail").then(v => { integ.mail = v; paintInteg(); }).catch(e => toast(e.message));
    API.get("/api/auth/security").then(v => { integ.sec = v; paintSec(); }).catch(() => { integ.sec = null; paintSec(); });
  }
  function saveTtsSet(extra) {
    const body = Object.assign({ baseUrl: val("tBase"), model: val("tModel"), instructions: val("tInstr"), voice: integ.tts.voice }, extra || {});
    const key = val("tKey"); if (key) body.key = key;
    return API.put("/api/settings/tts", body).then(v => { integ.tts = v; paintInteg("ttsGroup"); toast("Gespeichert"); });
  }
  const val = id => { const e = $("#" + id); return e ? e.value.trim() : ""; };
  function saveVoiceSet(extra) {
    const body = { baseUrl: val("vBase"), model: val("vModel"), language: val("vLang") };
    const key = val("vKey"); if (key) body.key = key;
    return API.put("/api/settings/voice", Object.assign(body, extra || {})).then(v => { integ.voice = v; paintInteg("voiceGroup"); S.voice = !!v.keyHint; toast("Gespeichert"); });
  }
  let restartArmed = 0;
  function integClick(t) {
    if (t.hasAttribute("data-doctor-run")) { loadDoctor(); return true; }
    if (t.dataset.mailPreset) {
      const [h, p, sec] = MAIL_PRESET[t.dataset.mailPreset];
      $("#mHost").value = h; $("#mPort").value = p; integ.mailSec = sec;
      document.querySelectorAll("[data-mail-sec]").forEach(b => b.setAttribute("aria-pressed", b.dataset.mailSec === sec));
      return true;
    }
    if (t.dataset.mailSec) { integ.mailSec = t.dataset.mailSec; document.querySelectorAll("[data-mail-sec]").forEach(b => b.setAttribute("aria-pressed", b === t)); return true; }
    if (t.hasAttribute("data-mail-save")) { saveMailSet().catch(e => toast(e.message)); return true; }
    if (t.hasAttribute("data-mail-off")) { saveMailSet({ host: "" }).catch(e => toast(e.message)); return true; }
    if (t.hasAttribute("data-mail-test")) { toast("Sende Testmail …"); API.post("/api/settings/mail/test", {}).then(r => toast(T("Testmail an {an} verschickt", { an: r.to }))).catch(e => toast(e.message)); return true; }
    if (t.dataset.aiProv) {
      integ.ai.provider = t.dataset.aiProv;
      // Eigene API ohne Adresse: erst die Felder zeigen, gespeichert wird mit "Speichern"
      if (t.dataset.aiProv === "openai" && !integ.ai.baseUrl) { paintInteg(); return true; }
      saveAiSet().catch(e => { toast(e.message); API.get("/api/settings/ai").then(v => { integ.ai = v; paintInteg(); }); });
      return true;
    }
    if (t.hasAttribute("data-ai-save")) { saveAiSet().catch(e => toast(e.message)); return true; }
    if (t.hasAttribute("data-ai-clear")) { saveAiSet({ key: "" }).catch(e => toast(e.message)); return true; }
    if (t.hasAttribute("data-ai-test")) {
      toast("Frage an " + (integ.ai.effective ? AI_NAME[integ.ai.effective] : "…") + " …");
      API.post("/api/settings/ai/test", {}).then(r => toast(T("{ki} antwortet: {text}", { ki: AI_NAME[r.provider] || r.provider, text: r.text }))).catch(e => toast(e.message));
      return true;
    }
    if (t.dataset.ttsVoice) { integ.tts.voice = t.dataset.ttsVoice; saveTtsSet().catch(e => toast(e.message)); return true; }
    if (t.hasAttribute("data-tsave")) { saveTtsSet().catch(e => toast(e.message)); return true; }
    if (t.hasAttribute("data-tclear")) { saveTtsSet({ clearKey: true }).catch(e => toast(e.message)); return true; }
    if (t.hasAttribute("data-ttest")) { saveTtsSet().then(() => window.HerdrTalk && window.HerdrTalk.sample(T("Hallo, so klinge ich im Gespräch. Frag mich einfach, was dein Agent gerade macht."))).catch(e => toast(e.message)); return true; }
    const setTg = v => { integ.tg = v; paintInteg("tgGroup"); };
    if (t.hasAttribute("data-gsave")) {
      const tk = val("gToken"); if (!tk) { toast("Erst einen Token eintragen"); return true; }
      API.put("/api/settings/telegram", { token: tk }).then(v => { setTg(v); toast("Gespeichert"); }).catch(e => toast(e.message));
      return true;
    }
    if (t.hasAttribute("data-gadd") || t.dataset.gname) {
      const id = t.dataset.gname || val("gNew"); if (!id) { toast("Chat-ID fehlt"); return true; }
      const had = !t.dataset.gname && ((integ.tg && integ.tg.groups) || []).some(x => x.id === id);
      t.disabled = true;
      API.post("/api/settings/telegram/groups", { id }).then(v => { setTg(v); const g = (v.groups || []).find(x => x.id === id); toast("Die ID " + id + " ist die Gruppe „" + (g && g.title || id) + "“, " + (t.dataset.gname ? "Name aktualisiert" : had ? "sie war schon eingetragen" : "hinzugefügt")); }).catch(e => { t.disabled = false; toast(e.message); });
      return true;
    }
    if (t.dataset.gdef) { API.put("/api/settings/telegram", { chat: t.dataset.gdef }).then(v => { setTg(v); toast("Standardgruppe geändert"); }).catch(e => toast(e.message)); return true; }
    if (t.dataset.gtest) { API.post("/api/settings/telegram/test", { chat: t.dataset.gtest }).then(() => toast("Testnachricht gesendet")).catch(e => toast(e.message)); return true; }
    if (t.dataset.gdel) {
      if (t.dataset.armed !== "1") { t.dataset.armed = "1"; t.textContent = "Wirklich entfernen?"; setTimeout(() => { if (t.isConnected) { t.dataset.armed = ""; t.textContent = "Entfernen"; } }, 4000); return true; }
      API.del("/api/settings/telegram/groups/" + encodeURIComponent(t.dataset.gdel)).then(v => { setTg(v); toast("Entfernt"); }).catch(e => toast(e.message));
      return true;
    }
    if (t.dataset.storeDays !== undefined) { API.put("/api/settings/storage", { days: Number(t.dataset.storeDays) }).then(v => { integ.store = v; paintInteg(); toast("Gespeichert"); }, e => toast(e.message)); return true; }
    if (t.hasAttribute("data-vpreset")) { const p = VPRESET[t.dataset.vpreset]; $("#vBase").value = p[0]; $("#vModel").value = p[1]; return true; }
    if (t.hasAttribute("data-vsave")) { saveVoiceSet().catch(e => toast(e.message)); return true; }
    if (t.hasAttribute("data-vclear")) { saveVoiceSet({ clearKey: true }).catch(e => toast(e.message)); return true; }
    if (t.hasAttribute("data-vtest")) {
      toast("Teste …");
      // Ungespeicherte Änderungen zuerst speichern, sonst testet man den alten Stand
      saveVoiceSet().then(() => API.post("/api/settings/voice/test")).then(r => toast("Klappt (" + r.ms + " ms)"), e => toast(e.message));
      return true;
    }
    if (t.hasAttribute("data-blatest")) { $("#bVer").value = integ.browser.latest; return true; }
    if (t.hasAttribute("data-brefresh")) { toast("Prüfe …"); API.get("/api/settings/browser").then(b => { integ.browser = b; paintInteg(); toast("Aktualisiert"); }, e => toast(e.message)); return true; }
    if (t.hasAttribute("data-bsave")) {
      toast("Trage den MCP-Server ein …");
      API.put("/api/settings/browser/mcp", { version: val("bVer"), cdp: val("bCdp") }).then(r => {
        integ.browser = Object.assign({}, integ.browser, { mcp: r.mcp }); paintInteg("browserSetGroup"); toast("MCP-Server eingetragen");
      }, e => toast(e.message));
      return true;
    }
    if (t.hasAttribute("data-brestart")) {
      // Zweimal tippen statt Bestätigungsdialog
      if (Date.now() - restartArmed > 4000) { restartArmed = Date.now(); t.textContent = "Wirklich neu starten?"; t.classList.add("warn"); setTimeout(() => { if (t.isConnected) { t.textContent = "Neu starten"; t.classList.remove("warn"); } }, 4000); return true; }
      restartArmed = 0; t.textContent = "Startet neu …"; t.disabled = true;
      API.post("/api/settings/browser/restart").then(() => { toast("Chrome neu gestartet"); return API.get("/api/settings/browser"); }).then(b => { integ.browser = b; paintInteg(); }, e => { toast(e.message); paintInteg(); });
      return true;
    }
    return false;
  }
  async function refreshPushStatus() {
    const info = $("#pushInfo"), actEl = $("#pushAction");
    if (!info) return;
    const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    if (!supported || !standalone()) {
      info.textContent = /iPhone|iPad/.test(navigator.userAgent) && !standalone() ? "Erst über Teilen, „Zum Home-Bildschirm“ installieren und von dort öffnen" : supported ? "Für Push die App installieren" : "Dieser Browser kann keine Push-Nachrichten";
      actEl.innerHTML = ""; return;
    }
    let sub = null;
    try { const reg = await navigator.serviceWorker.ready; sub = await reg.pushManager.getSubscription(); } catch (_) {}
    if (Notification.permission === "denied") { info.textContent = "In den Systemeinstellungen blockiert"; actEl.innerHTML = ""; return; }
    if (sub && Notification.permission === "granted") {
      info.textContent = "Aktiv auf diesem Gerät";
      actEl.innerHTML = '<button type="button" class="btn" data-push-test>Test senden</button>';
    } else {
      info.textContent = "Aus";
      actEl.innerHTML = '<button type="button" class="btn primary" data-push-on>Einschalten</button>';
    }
  }
  async function enablePush() {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") { toast("Benachrichtigungen nicht erlaubt"); refreshPushStatus(); return; }
    const { key } = await API.get("/api/push/key");
    const raw = Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((key.length + 3) % 4)), c => c.charCodeAt(0));
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
    await API.post("/api/push/subscribe", sub.toJSON());
    toast("Push ist an");
    refreshPushStatus();
  }

  // Dialoge (Sheets)
  function cfgFields(c, pre) {
    const m = MODE[c.mode] || MODE.default;
    const gid = "cf-" + (pre || "x");
    return '<div class="field" role="group" aria-labelledby="' + gid + 'o"><label id="' + gid + 'o">Modus</label><div class="segw">' + MODES.map(x => '<button type="button" data-set="' + pre + 'mode" data-val="' + x.v + '" aria-pressed="' + (c.mode === x.v) + '">' + esc(x.s) + '</button>').join("") + '</div><div class="hint">' + esc(m.d) + '</div></div>' +
      '<div class="field" role="group" aria-labelledby="' + gid + 'm"><label id="' + gid + 'm">Modell</label><div class="radios">' + (pre ? '<button type="button" data-set="' + pre + 'model" data-val="" aria-pressed="' + !c.model + '"><span class="r"></span><span><b>Standardmodell</b></span></button>' : "") + MODELS.map(x => '<button type="button" data-set="' + pre + 'model" data-val="' + x.v + '" aria-pressed="' + (c.model === x.v) + '"><span class="r"></span><span><b>' + esc(x.n) + '</b>' + (x.d ? '<small>' + esc(x.d) + '</small>' : "") + '</span></button>').join("") + '</div></div>' +
      '<div class="field" role="group" aria-labelledby="' + gid + 'e"><label id="' + gid + 'e">Effort</label><div class="segw">' + EFFORTS.map(e => '<button type="button" data-set="' + pre + 'effort" data-val="' + e[0] + '" aria-pressed="' + (c.effort === e[0]) + '">' + esc(e[1]) + '</button>').join("") + '</div><div class="hint">Mehr Effort heißt gründlicher, aber langsamer und teurer.</div></div>';
  }
  // Laufender Agent ohne Claude (Codex, opencode): ein Tipp auf Modell oder Effort setzt die Sitzung mit den neuen Werten fort
  async function openEngineCfg(a) {
    await loadModels();
    const busy = a.status === "working" || a.status === "blocked";
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter" role="dialog" aria-label="Agent einstellen"><div class="grab"></div><h2>' + esc(a.project) + '</h2><div class="hint">' + esc(a.title) + '</div>' +
      pickFields("cfg", a.kind, { model: a.model, effort: a.effort }) +
      '<div class="hint">' + (busy ? "Der Agent arbeitet gerade. Änderungen gehen erst, wenn er fertig ist." : "Modell und Effort starten die Sitzung kurz neu, der Verlauf bleibt. Gilt nur für diesen Agent.") + '</div>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-close-btn style="flex:1">Fertig</button></div></div></div>';
  }
  // Modell wählbar: Claude immer, die anderen mit Sitzung (der Wechsel setzt sie fort)
  const canCfg = a => isClaude(a) || ((a.kind === "codex" || a.kind === "opencode") && !!a.sessionId);
  function openCfg(id) {
    cfgAgent = id || state.agent;
    const a = byId(cfgAgent); if (!a) return;
    if (!isClaude(a)) { if (canCfg(a)) openEngineCfg(a); return; }
    const c = { mode: a.mode || "default", model: modelKey(a.model), effort: a.effort || "high" };
    const busy = a.status === "working" || a.status === "blocked";
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter" role="dialog" aria-label="Agent einstellen"><div class="grab"></div><h2>' + esc(a.project) + '</h2><div class="hint">' + esc(a.title) + '</div>' +
      cfgFields(c, "") +
      '<div class="hint">' + (busy ? "Der Agent arbeitet gerade. Änderungen gehen erst, wenn er fertig ist." : "Modell und Effort starten die Sitzung kurz neu, der Verlauf bleibt. Gilt nur für diesen Agent.") + '</div>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-close-btn style="flex:1">Fertig</button></div></div></div>';
  }
  let projects = [], projRoot = "~/src", newKind = null;
  // Katalog geladen: offene Wähler neu zeichnen
  mcHooks.push(() => { const b = $("#engCfg"); if (b && newKind && newKind !== "claude" && newKind !== "shell") b.innerHTML = pickFields("new", newKind, draft.eng[newKind]); });
  mcHooks.push(() => { if (state.tab === "agent" || state.agent) renderMain(); });
  const wtSuggest = () => { const d = new Date(), z = n => String(n).padStart(2, "0"); return "agent/" + d.getFullYear() + z(d.getMonth() + 1) + z(d.getDate()) + "-" + z(d.getHours()) + z(d.getMinutes()); };
  async function openSheet() {
    await loadModels();
    const preferred = areaPick("agent", { engines: feat().kinds })?.engine, initialKind = feat().kinds.includes(preferred) ? preferred : feat().kinds[0];
    if (!projects.length) { try { const r = await API.get("/api/projects"); projects = r.projects; projRoot = r.shown || r.root || projRoot; } catch (_) {} }
    // Projekt vorbelegen: das gerade geöffnete Projekt oder das des offenen Agents
    const here = state.list === "projects" && state.project ? projName(state.project) : (byId(state.agent) ? projName(projDir(byId(state.agent))) : "");
    const pp = here && projects.includes(here) ? here : projects[0];
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter" role="dialog" aria-label="Neuer Agent"><div class="grab"></div><h2>Neuer Agent</h2>' +
      '<div class="field"><label for="np">Projekt</label><select id="np">' + projects.map(p => '<option' + (p === pp ? " selected" : "") + '>' + esc(p) + '</option>').join("") + '<option value="__new__">+ Neues Projekt …</option></select>' +
        // Noch kein Projekt: "+ Neues Projekt" ist schon gewählt, ohne Wechsel kommt kein change-Ereignis, also Feld gleich zeigen
        '<div class="newspace' + (projects.length ? "" : " on") + '" id="newProjectBox"><input id="newProjectName" placeholder="Name des Projekts, z. B. mein-tool" autocomplete="off" autocapitalize="off" spellcheck="false"><div class="hint" style="margin-top:6px">Legt den Ordner ' + esc(projRoot) + '/&lt;Name&gt; an. Erlaubt: Buchstaben, Ziffern, Punkt, - und _.</div></div></div>' +
      // Eigener Worktree: nur für bestehende Projekte (ein neues Projekt hat noch kein Repository)
      '<div class="field" id="wtBox"' + (projects.length ? "" : " hidden") + '><div class="wtrow"><span id="wtL">In eigenem Worktree (eigener Branch)</span><button type="button" class="switch" role="switch" data-wt aria-checked="false" aria-labelledby="wtL"></button></div>' +
        '<div class="newspace" id="wtNameBox"><input id="wtBranch" value="' + esc(wtSuggest()) + '" aria-label="Name des Branches" autocomplete="off" autocapitalize="off" spellcheck="false"><div class="hint" style="margin-top:6px">Legt den Ordner &lt;Projekt&gt;-&lt;Branch&gt; im Projektordner als git worktree an und startet den Agent dort. Einen vorhandenen Branch checkt er aus, sonst entsteht er neu vom aktuellen Stand.</div></div></div>' +
      '<div class="field"><label>Agent</label><div class="chips" id="kindChips">' + kindChips(initialKind) + '</div><div class="hint" id="kindHint">' + esc(kindHint(initialKind)) + '</div></div>' +
      '<div id="draftCfg" style="display:grid;gap:14px"' + (initialKind === "claude" ? "" : " hidden") + '>' + cfgFields(draft, "new-") + '</div>' +
      '<div id="engCfg" style="display:grid;gap:14px"' + (initialKind === "claude" ? " hidden" : "") + '>' + (initialKind === "claude" ? "" : pickFields("new", initialKind, draft.eng[initialKind])) + '</div>' +
      '<div class="field" id="firstMsg"><label for="nt">Erste Nachricht (optional)</label><textarea id="nt" rows="3" placeholder="Was soll der Agent tun?"></textarea></div>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-start style="flex:1">Starten</button><button type="button" class="btn" data-close-btn>Abbrechen</button></div></div></div>';
    newKind = initialKind;
    loadModels(true);
  }
  // Verbrauch: Zahlen kurz in der Sprache der App ("241,7 Mio" oder "241.7M", "818k"), Kosten in US-Dollar wie in der API-Preisliste
  const de = (x, d) => I18N.num(x, { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: false });
  const tok = x => x >= 1e6 ? de(x / 1e6, 1) + (I18N.lang === "de" ? " Mio" : "M") : x >= 1e4 ? Math.round(x / 1000) + "k" : x >= 1000 ? de(x / 1000, 1) + "k" : String(x);
  const usd = x => {
    const v = x >= 100 ? String(Math.round(x)) : x >= 0.01 ? de(x, 2) : x > 0 ? "< " + de(0.01, 2) : "0";
    return I18N.lang === "de" ? v + " $" : v.startsWith("<") ? "< $" + v.slice(2) : "$" + v;
  };
  const exactModel = id => { const m = String(id).match(/(opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d)(?!\d))?/); return m ? m[1][0].toUpperCase() + m[1].slice(1) + " " + m[2] + (m[3] ? "." + m[3] : "") : id; };
  function usageSheet(u) {
    pending = [null];
    const row = (k, v, cls) => '<div class="urow' + (cls ? " " + cls : "") + '"><span>' + k + '</span><b>' + v + '</b></div>';
    const input = u.in + u.cr + u.cw;
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter usage" role="dialog" aria-label="Verbrauch"><div class="grab"></div><h2>Verbrauch dieser Sitzung</h2>' +
      '<div class="ubig">' + usd(u.cost) + '<small>zu API-Listenpreisen</small></div>' +
      '<div class="ubox">' + row("Input gesamt", tok(input) + " Tokens") + row("davon aus dem Cache gelesen", tok(u.cr), "sub") + row("in den Cache geschrieben", tok(u.cw), "sub") + row("neu, ohne Cache", tok(u.in), "sub") +
        row("Output", tok(u.out) + " Tokens") + row("Antworten", String(u.msgs) + (u.subMsgs ? " · " + u.subMsgs + " von Subagents" : "")) + '</div>' +
      (u.models && u.models.length > 1 ? '<div class="ubox">' + u.models.map(m => row(esc(exactModel(m.model)), usd(m.cost) + '<small>' + tok(m.in + m.cr + m.cw) + " rein · " + tok(m.out) + " raus</small>")).join("") + '</div>' : "") +
      '<div class="hint">Mit dem Abo zahlst du das nicht. So viel würde dieselbe Arbeit über die API kosten. Gelesener Cache ist sehr günstig, deshalb kosten die vielen Input-Tokens vergleichsweise wenig.</div>' +
      '<div class="stack"><button type="button" class="btn" data-open-costs>Kosten über die Zeit</button><button type="button" class="btn" data-act="0">Schließen</button></div></div></div>';
  }
  function confirmSheet(title, text, btns) {
    pending = btns.map(b => b.act || null);
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter" role="dialog" aria-label="' + esc(title) + '"><div class="grab"></div><h2>' + esc(title) + '</h2>' + (text ? '<div class="hint">' + esc(text) + '</div>' : "") +
      '<div class="stack">' + btns.map((b, i) => '<button type="button" class="btn ' + (b.kind || "") + '" data-act="' + i + '">' + esc(b.l) + '</button>').join("") + '</div></div></div>';
  }
  const closeSheet = () => { $("#sheetHost").innerHTML = ""; sheetChanged(); };

  // Dialoge (Sheets, Lightbox, Vorschau, Live-Gespräch, Einrichtungsassistent): Fokus hinein und beim Schließen zurück,
  // Tab bleibt im Dialog, Escape schließt, alles dahinter ist inert (auch für Screenreader weg). Toast und Rückgängig bleiben.
  const modals = [];
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])';
  function setInert() {
    const tops = modals.map(m => m.el);
    [...document.body.children, ...app.children].forEach(e => {
      if (e === app || /^(SCRIPT|STYLE)$/.test(e.tagName) || e.id === "toast" || e.id === "undo") return;
      const on = modals.length > 0 && !tops.some(t => e === t || e.contains(t));
      if (on) e.setAttribute("inert", ""); else e.removeAttribute("inert");
    });
  }
  function focusInto(el) {
    const d = el.querySelector('[role="dialog"]') || el;
    if (d.contains(document.activeElement) && document.activeElement !== document.body) return;
    if (!d.hasAttribute("tabindex") && !d.matches(FOCUSABLE)) d.setAttribute("tabindex", "-1");
    try { d.focus({ preventScroll: true }); } catch (_) {}
  }
  function openModal(el, close) {
    const m = { el, close, prev: document.activeElement, prevSel: focusSel(document.activeElement) };
    modals.push(m); setInert(); focusInto(el);
    return () => {
      const i = modals.indexOf(m); if (i < 0) return;
      modals.splice(i, 1); setInert();
      let t = m.prev && m.prev.isConnected && m.prev !== document.body ? m.prev : m.prevSel ? document.querySelector(m.prevSel) : null;
      if (t && !t.closest("[inert]")) try { t.focus({ preventScroll: true }); } catch (_) {}
    };
  }
  document.addEventListener("keydown", e => {
    const m = modals[modals.length - 1]; if (!m) return;
    if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); m.close(); return; }
    if (e.key !== "Tab") return;
    const f = [...m.el.querySelectorAll(FOCUSABLE)].filter(x => !x.closest("[hidden]"));
    if (!f.length) { e.preventDefault(); return; }
    const a = document.activeElement, i = f.indexOf(a);
    if (!m.el.contains(a) || (e.shiftKey && i <= 0)) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
    else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
  }, true);
  // Sheets landen in #sheetHost (auch aus jobs.js): Inhalt da heißt Dialog offen
  let sheetRelease = null;
  function sheetChanged() {
    const host = $("#sheetHost"), d = host.firstElementChild;
    host.querySelectorAll('[role="dialog"]').forEach(x => x.setAttribute("aria-modal", "true"));
    if (d && !sheetRelease) sheetRelease = openModal(host, () => { if (host.querySelector(".pview")) closePreview(); else closeSheet(); });
    else if (d) focusInto(host);
    else if (sheetRelease) { const r = sheetRelease; sheetRelease = null; r(); }
  }
  // Beobachter festhalten: ohne Referenz darf die Speicherbereinigung ihn einsammeln (happy-dom tut das, Browser nicht)
  const sheetObserver = new MutationObserver(sheetChanged);
  sheetObserver.observe($("#sheetHost"), { childList: true });
  $("#sheetHost")._observer = sheetObserver;

  // Fehler melden oder Idee vorschlagen: Formular, dann Vorschau des geschwärzten Texts, dann senden (gh) oder GitHub-Seite öffnen
  const newReport = kind => ({ kind, title: "", text: "", diag: kind !== "idea", prev: null, busy: false });
  let report = newReport("bug");
  function reportHTML() {
    const r = report, p = r.prev, idea = r.kind === "idea";
    const head = idea ? "Idee vorschlagen" : "Fehler melden";
    return '<div class="sheet-wrap" data-close><div class="sheet gutter report" role="dialog" aria-label="' + head + '"><div class="grab"></div><h2>' + head + '</h2>' +
      (p ? '<div class="hint">' + (p.via === "gh" ? "Wird mit deinem GitHub-Konto als Issue in " + esc(p.repo) + " angelegt." : "Öffnet GitHub mit dieser Meldung, dort nur noch auf „Create“ tippen (" + esc(p.why || "") + ").") + ' Öffentlich sichtbar.</div>' +
          '<div class="field"><label>Titel</label><div class="rp-title">' + esc(p.title) + '</div></div>' +
          '<div class="field"><label>Text, wie er gesendet wird</label><pre class="rp-body">' + esc(p.body) + '</pre></div>' +
          '<div class="stack"><button type="button" class="btn primary" data-report-send' + (r.busy ? " disabled" : "") + '>' + (r.busy ? "Sende …" : p.via === "gh" ? (idea ? "Jetzt vorschlagen" : "Jetzt melden") : "Auf GitHub öffnen") + '</button>' +
          '<button type="button" class="btn" data-report-edit>Zurück und ändern</button></div>'
        : '<div class="field"><label for="rpTitle">Titel</label><input id="rpTitle" maxlength="200" placeholder="' + (idea ? "Kurz: was soll die App können?" : "Kurz: was geht nicht?") + '" value="' + esc(r.title) + '"></div>' +
          '<div class="field"><label for="rpText">' + (idea ? "Was wünschst du dir?" : "Was ist passiert?") + '</label><textarea id="rpText" rows="6" placeholder="' + (idea ? "Was möchtest du tun können, und wofür brauchst du es?" : "Was hast du gemacht, was hast du erwartet, was kam stattdessen?") + '">' + esc(r.text) + '</textarea></div>' +
          '<label class="rp-diag"><input type="checkbox" id="rpDiag"' + (r.diag ? " checked" : "") + '> Diagnosedaten anhängen (App-Stand, System, Versionen, eingeschaltete Funktionen, letzte Serverfehler)</label>' +
          '<div class="stack"><button type="button" class="btn primary" data-report-preview' + (r.busy ? " disabled" : "") + '>' + (r.busy ? "Bereite vor …" : "Vorschau") + '</button></div>') +
      '</div></div>';
  }
  const paintReport = () => { $("#sheetHost").innerHTML = reportHTML(); };
  function readReport() { const t = $("#rpTitle"), x = $("#rpText"), d = $("#rpDiag"); if (t) report.title = t.value; if (x) report.text = x.value; if (d) report.diag = d.checked; }
  async function reportStep(send) {
    readReport(); report.busy = true; paintReport();
    try {
      const idea = report.kind === "idea";
      const r = await API.post(send ? "/api/report" : "/api/report/preview", { title: report.title, text: report.text, diag: report.diag, ...(idea ? { kind: "idea" } : {}) });
      if (send && r.created) { report = newReport(report.kind); closeSheet(); toast((idea ? "Vorgeschlagen, danke: " : "Gemeldet, danke: ") + r.url); return; }
      if (send && webUrl(r.url)) { window.open(webUrl(r.url), "_blank", "noopener"); report = newReport(report.kind); closeSheet(); return; }
      report.prev = r;
    } catch (e) { toast(e.message); }
    report.busy = false; paintReport();
  }
  function showUndo(text, fn) {
    $("#undoText").textContent = text; undoFn = fn; $("#undo").hidden = false;
    clearTimeout(undoT); undoT = setTimeout(() => { $("#undo").hidden = true; undoFn = null; }, 10000);
  }
  let bannerT = null;
  function banner(title, body, pane) {
    const b = $("#banner");
    b.querySelector(".a").textContent = title;
    $("#bannerText").textContent = body;
    b.dataset.pane = pane || "";
    b.classList.add("show");
    // Ein neuer Hinweis bekommt seine vollen sechs Sekunden
    clearTimeout(bannerT); bannerT = setTimeout(() => b.classList.remove("show"), 6000);
  }

  // Navigation
  const isListTab = t => t === "agents" || t === "projects";
  function markTabs() {
    document.querySelectorAll(".tabbar [data-tab]").forEach(b => { b.removeAttribute("aria-current"); if (b.dataset.tab === state.tab) b.setAttribute("aria-current", "page"); });
    document.querySelectorAll("#listSeg [data-tab]").forEach(b => b.setAttribute("aria-pressed", b.dataset.tab === (state.tab === "browser" ? "browser" : state.list)));
  }
  function setTab(t) {
    if (isListTab(t)) {
      if (state.tab === t && state.list === "projects") state.project = null;
      state.list = t; state.tab = t;
      if (!isDesk()) { state.agent = null; state.shell = null; }
      app.dataset.mview = isDesk() ? "main" : "list";
      $("#listScroll").scrollTop = 0;
    } else {
      if ((t === "browser" && !S.browser) || (t === "jobs" && !hasJobs())) return;
      state.tab = t;
      app.dataset.mview = "main";
      if (t === "activity") { loadActivity(); if (state.actView === "costs") loadCosts(); }
      if (t === "jobs" && window.HerdrJobs) window.HerdrJobs.load();
    }
    if (t === "browser") setHash("#browser"); else if (location.hash === "#browser") setHash("#");
    markTabs(); renderAll();
  }
  // Offene Ansicht in der Adresse, damit Neuladen und Links passen. Nicht in der iPhone-App vom Home-Bildschirm:
  // dort nimmt iOS bei jeder Änderung der Adresse die Mikrofon-Erlaubnis zurück (WebKit-Bug 215884).
  function setHash(h) { if (IOS_APP) return; try { history.replaceState(null, "", h); } catch (_) {} }
  function openAgent(id) {
    if (!byId(id)) { toast("Agent läuft nicht mehr"); return; }
    state.shell = null; state.agent = id; state.view = hasChat(byId(id)) ? "chat" : "term"; state.planOpen = false; feedStick = true;
    if (!isListTab(state.tab)) state.tab = state.list;
    markTabs(); app.dataset.mview = "main";
    setHash("#agent-" + id.replace(/:/g, "-"));
    renderAll(); loadFeed(id);
  }
  function openShell(id) {
    state.shell = id; state.agent = null;
    if (!isListTab(state.tab)) state.tab = state.list;
    markTabs(); app.dataset.mview = "main"; renderAll(); pollScreen();
  }
  function goBack() {
    state.agent = null; state.shell = null; app.dataset.mview = "list";
    setHash("#");
    renderAll();
  }

  // Daten laden
  async function loadFeed(id) {
    const prev = feeds[id];
    let sig;
    try { const r = await API.get("/api/agents/" + encodeURIComponent(id) + "/feed"); sig = JSON.stringify(r); if (prev && prev.sig === sig) return; feeds[id] = r; r.sig = sig; } catch (_) { return; }
    // Beginn der laufenden Runde aus der Statuszeile; kleine Abweichungen beim Nachladen nicht übernehmen, sonst springt die Uhr
    const sp = feeds[id].spinner;
    if (sp && sp.secs != null) {
      const start = Date.now() - sp.secs * 1000;
      feeds[id].startAt = prev && prev.startAt && Math.abs(prev.startAt - start) < 3000 ? prev.startAt : start;
    }
    if (state.agent === id) renderMain();
  }
  // Anmeldefenster u. Ä. stehen nur im Terminal und ändern den Verlauf nicht: bei offenem, laufendem Agent regelmäßig nachsehen
  // Laufzeit im Chat jede Sekunde weiterzählen, ohne den Verlauf neu zu zeichnen
  setInterval(() => {
    document.querySelectorAll(".thinking .dur").forEach(el => { el.textContent = fmtDur((Date.now() - Number(el.dataset.start)) / 1000); });
    document.querySelectorAll(".autoblock .cd").forEach(el => { el.textContent = mmss(Math.max(0, Math.round((Number(el.dataset.end) - Date.now()) / 1000))); });
  }, 1000);
  setInterval(() => {
    const a = state.agent && byId(state.agent);
    if (a && state.view === "chat" && document.visibilityState === "visible" && (a.status === "working" || (feeds[a.id] || {}).auth || (feeds[a.id] || {}).panel)) loadFeed(a.id);
  }, 4000);
  async function loadChanges(id) {
    loadGit(id);
    try { changes[id] = (await API.get("/api/agents/" + encodeURIComponent(id) + "/changes")).changes; } catch (_) { changes[id] = []; }
    if (state.agent === id && state.view === "changes") renderMain();
  }
  async function loadActivity() {
    try { activity = (await API.get("/api/activity")).entries; } catch (_) {}
    renderSide(); if (state.tab === "activity") renderMain();
  }
  // Genau eine Abfrageschleife: jeder Aufruf startet eine neue Generation, ältere Läufe enden nach ihrem await
  let screenTimer = null, screenGen = 0;
  async function pollScreen() {
    clearTimeout(screenTimer);
    const gen = ++screenGen;
    const id = state.shell || (state.view === "term" ? state.agent : null);
    if (!id || document.visibilityState !== "visible") { screenTimer = setTimeout(pollScreen, 1500); return; }
    try {
      const r = await API.get("/api/panes/" + encodeURIComponent(id) + "/screen?source=" + (state.shell ? "recent" : "visible"));
      if (gen !== screenGen) return;
      if (screens[id] !== r.text) {
        screens[id] = r.text;
        const t = $("#term");
        if (t && (state.shell === id || state.agent === id)) { t.textContent = r.text; scrollTerm(); }
      }
    } catch (_) {}
    if (gen !== screenGen) return;
    screenTimer = setTimeout(pollScreen, 1000);
  }
  // Rechte Spalte (breite Bildschirme): Zeitleiste oder Kosten
  function renderSide() {
    const c = state.sideView === "costs";
    $("#sideTl").hidden = c; $("#sideCosts").hidden = !c;
    document.querySelectorAll("#sideSeg [data-sideview]").forEach(b => b.setAttribute("aria-pressed", String((b.dataset.sideview === "costs") === c)));
    if (c) $("#sideCosts").innerHTML = costsHTML(); else $("#sideTl").innerHTML = tlHTML();
  }
  // Geöffneter Chat zählt als gesehen, wie das Fokussieren in herdr: "fertig" wird "bereit"
  function markSeen() {
    const a = state.agent && document.visibilityState !== "hidden" && byId(state.agent);
    if (a && a.status === "done" && !a.seen && seenDone[a.id] !== a.since) { seenDone[a.id] = a.since; store.set("seenDone", seenDone); postSeen([a.id]); }
  }
  function postSeen(ids) { if (ids.length) API.post("/api/seen", { ids }).catch(() => {}); }
  // Browser-Ansicht: der Rahmen entsteht beim Öffnen des Tabs und verschwindet beim Verlassen (Stream aus), Kopfzeile bei jedem Zeichnen
  function renderBrowser() {
    const on = state.tab === "browser" && !!S.browser;
    app.dataset.tab = state.tab;
    document.querySelectorAll("[data-browser-only]").forEach(b => { b.hidden = !S.browser; });
    document.querySelectorAll("[data-claude-only]").forEach(b => { b.hidden = !hasJobs(); });

    const fr = $("#browserFrame");
    if (!on) { if (fr.firstChild) fr.innerHTML = ""; return; }
    if (!fr.querySelector("iframe")) {
      const f = document.createElement("iframe");
      f.src = "/browser/";
      f.title = "Browser";
      f.setAttribute("allow", "clipboard-read; clipboard-write; fullscreen; autoplay; keyboard-map");
      fr.appendChild(f);
      if (TOUCH()) touchView(fr, f);
    }
    { const fi = fr.querySelector("iframe.fixed"); if (fi) bClampApply(fr, fi); }
    const users = S.agents.filter(usesBrowser);
    const who = users.length === 0 ? '<span class="bwho idle">Gerade nutzt kein Agent den Browser</span>'
      : users.length === 1 ? '<button type="button" class="bwho" data-agent="' + esc(users[0].id) + '"><span class="dot working"></span><b>' + esc(users[0].project) + '</b><span>' + esc(users[0].title || "") + '</span></button>'
      : '<span class="bwho warn">' + users.length + ' Agents nutzen den Browser gleichzeitig:</span>' + users.map(a => '<button type="button" class="bwho" data-agent="' + esc(a.id) + '"><span class="dot working"></span><b>' + esc(a.project) + '</b></button>').join("");
    $("#browserHead").innerHTML = '<div class="brand"><b>Browser</b></div><div class="bwhos">' + who + '</div>' +
      (TOUCH() ? '<button type="button" class="iconbtn" data-browser-zoom title="Ganze Seite oder 1:1"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg></button>' : "") +
      '<button type="button" class="btn kbdbtn" data-browser-kbd aria-pressed="' + kbdOpen() + '" title="Handytastatur auf- und zumachen">' + KBD_SVG + '<span>Tastatur</span></button>' +
      '<button type="button" class="iconbtn" data-browser-reload title="Neu verbinden"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg></button>';
  }
  // Browser am Handy: feste Desktop-Größe, davon ein Ausschnitt. Wischen verschiebt den Ausschnitt, zwei Finger zoomen
  // nur die Ansicht, ein kurzer Tipp wird als Klick an die passende Stelle weitergereicht. Selkies stellt den Container-Browser
  // auf die Größe des Rahmens ein, die Seiten laufen also in Desktop-Größe statt in Handybreite.
  const TOUCH = () => matchMedia("(pointer: coarse)").matches;
  const BW = 1280, BH = 800;
  let bview = (() => { const v = store.get("bview", null); return v && v.z > 0 ? v : { z: 1, x: 0, y: 0 }; })();
  function bClampApply(box, f) {
    const vw = box.clientWidth, vh = box.clientHeight;
    const zmin = Math.max(0.1, Math.min(vw / BW, vh / BH) || 0);
    const v = bview;
    v.z = Math.min(3, Math.max(zmin, v.z));
    const cw = BW * v.z, ch = BH * v.z;
    v.x = cw <= vw ? -(vw - cw) / 2 : Math.min(cw - vw, Math.max(0, v.x));
    v.y = ch <= vh ? -(vh - ch) / 2 : Math.min(ch - vh, Math.max(0, v.y));
    f.style.transform = "translate(" + (-Math.round(v.x)) + "px, " + (-Math.round(v.y)) + "px) scale(" + Math.round(v.z * 1000) / 1000 + ")";
  }
  function bSave() { store.set("bview", bview); }
  function bFit() { const box = $("#browserFrame"); return box ? Math.max(0.1, Math.min(box.clientWidth / BW, box.clientHeight / BH) || 0) : 0.3; }
  function touchView(box, f) {
    f.style.width = BW + "px"; f.style.height = BH + "px";
    f.classList.add("fixed");
    const ov = document.createElement("div"); ov.className = "btouch"; box.appendChild(ov);
    bClampApply(box, f);
    let g = null;
    const pt = (t, r) => ({ x: t.clientX - r.left, y: t.clientY - r.top });
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) || 1;
    ov.addEventListener("touchstart", e => {
      e.preventDefault();
      const r = ov.getBoundingClientRect(), ts = [...e.touches].map(t => pt(t, r));
      // Zwei Finger: erst nach etwas Bewegung entscheiden, ob gezoomt (Abstand ändert sich) oder gescrollt wird (beide gemeinsam)
      if (ts.length >= 2) g = { kind: "two", d0: dist(ts[0], ts[1]), m0: mid(ts[0], ts[1]), last: mid(ts[0], ts[1]), z0: bview.z, x0: bview.x, y0: bview.y };
      else if (ts.length === 1) g = { kind: "one", s: ts[0], last: ts[0], t0: Date.now(), x0: bview.x, y0: bview.y, moved: false };
    }, { passive: false });
    ov.addEventListener("touchmove", e => {
      e.preventDefault();
      if (!g) return;
      const r = ov.getBoundingClientRect(), ts = [...e.touches].map(t => pt(t, r));
      if (g.kind === "two" && ts.length >= 2) {
        const m = mid(ts[0], ts[1]);
        if (Math.abs(dist(ts[0], ts[1]) / g.d0 - 1) > 0.12) g.kind = "pinch";
        else if (Math.hypot(m.x - g.m0.x, m.y - g.m0.y) > 12) {
          g.kind = "scroll";
          // Zeiger unter die Finger, damit das Element dort scrollt
          bMouse(f, "mousemove", (g.m0.x + bview.x) / bview.z, (g.m0.y + bview.y) / bview.z, 0);
          g.last = g.m0; g.ax = 0; g.ay = 0;
        }
      }
      if (g.kind === "scroll" && ts.length >= 2) {
        const m = mid(ts[0], ts[1]);
        // Fingerweg im Browser (Pixel) sammeln, je 120 px ein ganzer Radschritt: so folgt die Seite etwa dem Finger
        g.ax -= (m.x - g.last.x) / bview.z; g.ay -= (m.y - g.last.y) / bview.z; g.last = m;
        const px = (m.x + bview.x) / bview.z, py = (m.y + bview.y) / bview.z;
        while (Math.abs(g.ay) >= NOTCH) { const d = Math.sign(g.ay); bWheel(f, px, py, 0, d); g.ay -= d * NOTCH; }
        while (Math.abs(g.ax) >= NOTCH) { const d = Math.sign(g.ax); bWheel(f, px, py, d, 0); g.ax -= d * NOTCH; }
        return;
      }
      if (g.kind === "pinch" && ts.length >= 2) {
        const z = g.z0 * dist(ts[0], ts[1]) / g.d0, m = mid(ts[0], ts[1]);
        // Punkt unter den Fingern bleibt unter den Fingern
        const cx = (g.m0.x + g.x0) / g.z0, cy = (g.m0.y + g.y0) / g.z0;
        bview.z = z; bview.x = cx * z - m.x; bview.y = cy * z - m.y;
      } else if (g.kind === "one" && ts.length === 1) {
        const p = ts[0];
        if (Math.hypot(p.x - g.s.x, p.y - g.s.y) > 8) g.moved = true;
        g.last = p;
        if (g.moved) { bview.x = g.x0 - (p.x - g.s.x); bview.y = g.y0 - (p.y - g.s.y); }
      }
      bClampApply(box, f);
    }, { passive: false });
    ov.addEventListener("touchend", e => {
      e.preventDefault();
      if (g && g.kind === "one" && !g.moved && Date.now() - g.t0 < 600) bClick(f, (g.s.x + bview.x) / bview.z, (g.s.y + bview.y) / bview.z);
      if (!e.touches || !e.touches.length) { g = null; bSave(); }
    }, { passive: false });
    ov.addEventListener("touchcancel", () => { g = null; bSave(); });
  }
  // Klick in Selkies: Mausereignisse mit Koordinaten im Rahmen, Selkies rechnet sie in den Container-Bildschirm um
  function bTarget(f, x, y) {
    let doc, win;
    try { doc = f.contentDocument; win = f.contentWindow; } catch (_) { return null; }
    if (!doc || !win) return null;
    return { win, el: (doc.elementFromPoint && doc.elementFromPoint(x, y)) || doc.body };
  }
  function bMouse(f, type, x, y, buttons) {
    const t = bTarget(f, x, y); if (!t) return;
    t.el.dispatchEvent(new t.win.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, screenX: x, screenY: y, button: 0, buttons, view: t.win }));
  }
  function bClick(f, x, y) { bMouse(f, "mousemove", x, y, 0); bMouse(f, "mousedown", x, y, 1); bMouse(f, "mouseup", x, y, 0); }
  // Scrollen: ein ganzer Radschritt je Ereignis (deltaMode 2 zählt Selkies als genau einen Schritt, im Container 120 px).
  // Pixelwerte vermeidet die App, weil Selkies daraus die Schrittgröße errät und viel zu weit scrollt.
  const NOTCH = 120;
  function bWheel(f, x, y, dx, dy) {
    const t = bTarget(f, x, y); if (!t || (!dx && !dy)) return;
    t.el.dispatchEvent(new t.win.WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: x, clientY: y, screenX: x, screenY: y, deltaX: dx, deltaY: dy, deltaMode: 2, view: t.win }));
  }
  function toggleBZoom() {
    const box = $("#browserFrame"), f = box && box.querySelector("iframe"); if (!f) return;
    const fit = bFit();
    bview.z = Math.abs(bview.z - fit) < 0.01 ? 1 : fit;
    bClampApply(box, f); bSave();
  }
  // Handytastatur für den Browser: Selkies übersetzt Eingaben in sein verstecktes Feld "keyboard-input-assist" in Tastendrücke.
  // Die Ansicht kommt von derselben Adresse, darum kann die App das Feld direkt fokussieren (im Tipp selbst, sonst öffnet iOS keine Tastatur).
  const KBD_ID = "keyboard-input-assist";
  const KBD_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/></svg>';
  function kbdInput() { const f = $("#browserFrame iframe"); try { return (f && f.contentDocument && f.contentDocument.getElementById(KBD_ID)) || null; } catch (_) { return null; } }
  function kbdOpen() { const i = kbdInput(); return !!i && i.ownerDocument.activeElement === i; }
  function kbdSync() { const b = document.querySelector("[data-browser-kbd]"); if (b) b.setAttribute("aria-pressed", String(kbdOpen())); }
  let kbdWas = null;
  // Vor dem Tipp merken, ob die Tastatur offen war: der Tipp außerhalb des Rahmens nimmt dem Feld sonst den Fokus
  document.addEventListener("pointerdown", e => { if (e.target.closest && e.target.closest("[data-browser-kbd]")) { kbdWas = kbdOpen(); e.preventDefault(); } }, true);
  function toggleKbd() {
    const i = kbdInput(), open = kbdWas === null ? kbdOpen() : kbdWas;
    kbdWas = null;
    if (!i) { toast("Browser lädt noch, gleich nochmal tippen"); return; }
    if (!i.dataset.herdrKbd) { i.dataset.herdrKbd = "1"; i.addEventListener("focus", kbdSync); i.addEventListener("blur", () => setTimeout(kbdSync, 0)); }
    if (open) i.blur();
    else { i.removeAttribute("aria-hidden"); i.value = ""; i.focus({ preventScroll: true }); }
    kbdSync();
  }
  function openBrowser() { if (S.browser) setTab("browser"); }
  function renderAll() { markSeen(); renderConn(); renderList(); renderMain(); renderSide(); renderBrowser(); }

  // Aktionen
  const enc = encodeURIComponent;
  // Wann welcher Dialog zuerst angezeigt wurde: frisch erschienene Dialoge sind kurz gesperrt
  const dialogSeen = {};
  const SETTLE_MS = 700;
  function noteDialogs() {
    S.agents.forEach(a => {
      if (a.dialog && (!dialogSeen[a.id] || dialogSeen[a.id].hash !== a.dialog.hash)) dialogSeen[a.id] = { hash: a.dialog.hash, at: Date.now() };
      if (!a.dialog) delete dialogSeen[a.id];
    });
  }
  async function answer(id, option, hash) {
    const a = byId(id);
    if (!a || !a.dialog) { toast("Kein Dialog offen"); return; }
    const seen = dialogSeen[id];
    if (!hash || hash !== a.dialog.hash || !seen || Date.now() - seen.at < SETTLE_MS) { toast("Neuer Dialog, bitte erst lesen"); return; }
    try {
      await API.post("/api/agents/" + enc(id) + "/answer", { hash, option });
      const msg = option === "esc" ? "Abgelehnt" : option === "submit" ? "Abgesendet" : a.dialog.multi ? "" : a.dialog.kind === "question" ? "Gesendet" : "Erlaubt";
      if (msg) toast(msg);
    } catch (e) {
      toast(e.status === 409 ? "Frage hat sich geändert, Ansicht aktualisiert" : e.message);
    }
    // Neuen Stand holen: bei Teilfragen kommt sofort die nächste Frage, ohne Statuswechsel
    refreshState(); loadFeed(id);
  }
  // Senden: Ziel (Agent oder Shell) gilt ab dem Tippen auf Senden, auch wenn man danach woanders hinwechselt.
  // Der Text wird nach dem Warten auf Sprachnachricht und Anhänge übernommen und das Feld sofort geleert; was man
  // während der Anfrage weitertippt, bleibt stehen. Geht das Senden schief, kommt der Text zurück. Kein Doppelversand.
  let sending = false;
  const keyNow = () => (state.shell ? "s:" + state.shell : state.agent);
  function markSending(on) { document.querySelectorAll("[data-send]").forEach(b => { b.disabled = on; b.setAttribute("aria-busy", String(on)); }); }
  // Eingabe des Ziels: das offene Feld, wenn es noch zu ihm gehört, sonst der gemerkte Entwurf
  const readDraft = key => { const ta = $("#msg"); return ta && keyNow() === key ? ta.value : drafts[key] || ""; };
  function writeDraft(key, v) {
    const ta = $("#msg");
    if (ta && keyNow() === key) { ta.value = v; autoGrow(ta); }
    if (v) drafts[key] = v; else delete drafts[key];
    store.set("drafts", drafts);
  }
  // Zeitpunkt kurz: heute nur die Uhrzeit, sonst mit Wochentag
  function whenShort(ms) {
    const d = new Date(ms), hm = d.toLocaleTimeString(I18N.locale(), { hour: "2-digit", minute: "2-digit" });
    return d.toDateString() === new Date().toDateString() ? hm : d.toLocaleDateString(I18N.locale(), { weekday: "short" }) + " " + hm;
  }
  // Später senden: langes Drücken (oder Kontextmenü) am Senden-Knopf. Nach dem Zurücksetzen eines Limits nur bei
  // Claude-Agents (die Abo-Anzeige ist die von Claude), eine feste Uhrzeit bei jedem Agent.
  let laterTimer = null, laterFired = false;
  function openLater() {
    const a = byId(state.agent); if (!a || state.shell || !$("#msg")) return;
    if (!readDraft(a.id).trim()) { toast("Erst eine Nachricht eintippen"); return; }
    // Abo der Agent-Art: Claude und Codex haben je eigene Limits, opencode keins
    const U = isClaude(a) ? S.usage : a.kind === "codex" ? S.usageCodex : null, now = Date.now(), btn = [];
    if (U && U.five && U.five.resetsAt > now) btn.push('<button type="button" class="btn" data-later="five">' + esc(T("Wenn das 5-Stunden-Limit zurückgesetzt ist (um {zeit})", { zeit: whenShort(U.five.resetsAt) })) + '</button>');
    if (U && U.week && U.week.resetsAt > now) btn.push('<button type="button" class="btn" data-later="week">' + esc(T("Wenn das Wochenlimit zurückgesetzt ist ({zeit})", { zeit: whenShort(U.week.resetsAt) })) + '</button>');
    const d = new Date(now + 3600_000), z = n => String(n).padStart(2, "0");
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter" role="dialog" aria-label="Später senden"><div class="grab"></div><h2>Später senden</h2>' +
      '<div class="hint">Die Nachricht wartet in der Warteschlange und geht raus, sobald der Zeitpunkt da und der Agent frei ist.</div>' +
      (btn.length ? '<div class="stack">' + btn.join("") + '</div>' : "") +
      '<div class="field"><label for="laterTime">Um Uhrzeit …</label><div class="laterrow"><input type="time" id="laterTime" value="' + z(d.getHours()) + ':' + z(d.getMinutes()) + '"><button type="button" class="btn primary" data-later="at">Um diese Uhrzeit senden</button></div></div>' +
      '<div class="stack"><button type="button" class="btn" data-close-btn>Abbrechen</button></div></div></div>';
  }
  function laterPick(kind) {
    if (kind === "at") {
      const m = /^(\d{1,2}):(\d{2})$/.exec(($("#laterTime") || {}).value || "");
      if (!m) { toast("Bitte eine Uhrzeit wählen"); return; }
      const d = new Date(); d.setHours(Number(m[1]), Number(m[2]), 0, 0);
      if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
      closeSheet(); send({ at: d.getTime() });
    } else { closeSheet(); send({ afterReset: kind }); }
  }
  document.addEventListener("pointerdown", e => {
    const b = e.target.closest && e.target.closest("[data-send]");
    if (!b || state.shell || !state.agent) return;
    clearTimeout(laterTimer); laterFired = false;
    laterTimer = setTimeout(() => { laterFired = true; openLater(); }, 550);
  });
  ["pointerup", "pointercancel", "pointerleave"].forEach(t => document.addEventListener(t, () => { clearTimeout(laterTimer); laterTimer = null; }, true));
  document.addEventListener("contextmenu", e => {
    const b = e.target.closest && e.target.closest("[data-send]");
    if (!b || state.shell || !state.agent) return;
    e.preventDefault(); clearTimeout(laterTimer); laterFired = false; openLater();
  });
  async function send(later) {
    if (sending || !$("#msg")) return;
    const key = keyNow(), shell = state.shell, agent = shell ? null : state.agent;
    if (!key) return;
    sending = true; markSending(true);
    let raw = null;
    try {
      // Senden während einer Sprachnachricht: Aufnahme beenden, auf den Text warten und dann alles zusammen schicken
      const job = voice && voice.key === key ? (voice.stop(), voice.done) : voiceBusy && voiceJob ? voiceJob : null;
      if (job) { toast("Sprachnachricht wird umgewandelt …"); if (!(await job)) return; }
      if (uploading[key] && uploading[key].length) { toast("Anhang lädt noch …"); await Promise.all(uploading[key]); }
      const text = readDraft(key);
      const v = withPaths(key, text.trim());
      if (!v) { const ta = $("#msg"); if (ta && keyNow() === key) ta.focus(); return; }
      const a = agent && byId(agent);
      if (a && a.status === "blocked" && (a.dialog || {}).freeText) {
        const seen = dialogSeen[agent];
        if (!seen || Date.now() - seen.at < SETTLE_MS) { toast("Neue Frage, bitte erst lesen"); return; }
      }
      raw = text; writeDraft(key, ""); closeSlash();
      const auth = agent && (feeds[agent] || {}).auth;
      if (shell) { await API.post("/api/panes/" + enc(shell) + "/line", { text: v }); }
      else if (auth && auth.paste) {
        // MCP-Anmeldung wartet auf die Adresse aus dem Browser: direkt dorthin, nicht in die Warteschlange
        await API.post("/api/agents/" + enc(agent) + "/auth", { text: v });
        toast("Adresse an die Anmeldung geschickt"); setTimeout(() => loadFeed(agent), 1500);
      }
      else if (a && a.status === "blocked" && (a.dialog || {}).freeText) {
        await API.post("/api/agents/" + enc(agent) + "/answer", { hash: a.dialog.hash, text: v });
        toast("Antwort gesendet"); setTimeout(refreshState, 600);
      } else {
        const r = await API.post("/api/agents/" + enc(agent) + "/prompt", Object.assign({ text: v }, later || {}));
        toast(r.queued && r.at ? T("Wird um {zeit} gesendet", { zeit: whenShort(r.at) }) : r.queued ? "In der Warteschlange" : "Gesendet");
        if (later) setTimeout(refreshState, 400);
        // Slash-Befehle öffnen oft ein Menü im Terminal: gleich nachsehen
        if (v.startsWith("/")) { setTimeout(() => loadFeed(agent), 700); setTimeout(() => loadFeed(agent), 2000); }
      }
      // Gesendete Anhänge vergessen, inzwischen neu angehängte bleiben
      const m = imgs[key];
      if (m) { raw.replace(/\[(?:Bild|Datei) (\d+)\]/g, (_, n) => { delete m[n]; return ""; }); if (!Object.keys(m).length) delete imgs[key]; store.set("imgs", imgs); }
      raw = null;
      if (optUndo && optUndo.key === key) { optUndo = null; renderMain(); }
    } catch (e) { toast(e.message); }
    finally {
      // Nicht gesendet: Text zurück, davor, was inzwischen dazugekommen ist, dahinter
      if (raw !== null) { const now = readDraft(key); writeDraft(key, now.trim() ? raw.replace(/\s*$/, "") + "\n\n" + now : raw); }
      sending = false; markSending(false);
    }
  }
  async function optimizeMsg() {
    const ta = $("#msg"), key = state.agent, a = byId(key);
    if (!ta || !a || state.shell || optBusy) return;
    const before = ta.value;
    if (!before.trim()) { toast("Erst eine Nachricht eintippen"); return; }
    optBusy = key; renderMain();
    try {
      const op = optPick();
      const r = await API.post("/api/optimize", { prompt: before, engine: op.engine, model: op.model, cwd: a.cwd });
      const el = $("#msg");
      if (state.agent === key && el && el.value === before) { el.value = r.prompt; autoGrow(el); }
      else if (state.agent === key && el) { toast("Text wurde inzwischen geändert, Vorschlag verworfen"); return; }
      drafts[key] = r.prompt; store.set("drafts", drafts);
      optUndo = { key, text: before };
    } catch (e) { toast(e.message); }
    finally { optBusy = null; renderMain(); }
  }
  async function sendKey(label) {
    const id = state.shell || state.agent; if (!id) return;
    try {
      if (label.startsWith("/")) { await API.post("/api/agents/" + enc(id) + "/prompt", { text: label, now: true }); setTimeout(() => loadFeed(id), 700); setTimeout(() => loadFeed(id), 2000); }
      else await API.post("/api/panes/" + enc(id) + "/keys", { keys: [KEYMAP[label] || label] });
      toast("Gesendet: " + label);
    } catch (e) { toast(e.message); }
  }
  // Stopp: unterbricht den laufenden Schritt mit Esc (Claude Code und Codex einmal; opencode will Esc zweimal,
  // das erste zeigt nur "esc again to interrupt")
  // Vor jedem Esc den Status frisch holen: während der Rückfrage kann der Agent fertig geworden sein, und Esc
  // im Leerlauf löscht bei manchen Agents die Eingabe oder öffnet ein Menü
  async function stillWorking(id) {
    try { onState(await API.get("/api/state")); } catch (_) {}
    const a = byId(id);
    return !!a && a.status === "working";
  }
  async function stopAgent(id) {
    const a = byId(id); if (!a) return;
    try {
      if (!(await stillWorking(id))) { toast("Der Agent arbeitet nicht mehr"); return; }
      await API.post("/api/panes/" + enc(id) + "/keys", { keys: ["esc"] });
      if (a.kind === "opencode") { await new Promise(r => setTimeout(r, 300)); if (await stillWorking(id)) await API.post("/api/panes/" + enc(id) + "/keys", { keys: ["esc"] }); }
      toast("Unterbrochen");
      setTimeout(() => loadFeed(id), 600); setTimeout(refreshState, 1200);
    } catch (e) { toast(e.message); }
  }
  // Beendet Claude und schließt das Fenster, die Sitzung steht danach unter "Schlafend"
  async function sleepAgent(id) {
    const a = byId(id); if (!a) return;
    if (a.status === "working" || a.status === "blocked") { toast("Der Agent arbeitet gerade oder wartet auf dich"); return; }
    toast("Lege schlafen …");
    try { await API.post("/api/agents/" + enc(id) + "/sleep"); if (state.agent === id) goBack(); toast(a.project + " schläft, aufwecken unter „Schlafend“"); }
    catch (e) { toast(e.message); }
  }
  async function restartAgent(id, fresh) {
    const a = byId(id); if (!a) return;
    toast("Starte neu …");
    try { await API.post("/api/agents/" + enc(id) + "/restart", { fresh }); toast(a.project + (fresh ? " startet mit neuer Sitzung" : " neu gestartet")); refreshState(); }
    catch (e) { toast(e.message || "Neu starten ging nicht"); }
  }
  async function endAgent(id, keepShell) {
    const a = byId(id); if (!a) return;
    toast("Beende …");
    try {
      const r = await API.post("/api/agents/" + enc(id) + "/end", { keepShell });
      if (state.agent === id) goBack();
      showUndo(a.project + " beendet", async () => {
        try { const u = await API.post("/api/undo/" + r.undo); toast("Sitzung fortgesetzt"); setTimeout(() => openAgent(u.pane), 1500); }
        catch (e) { toast(e.message); }
      });
    } catch (e) { toast(e.message); }
  }
  // Projekt beenden: alle Fenster in diesem Ordner, leere Spaces räumt der Server mit weg
  async function closeProject(dir) {
    try { const r = await API.post("/api/projects/close", { dir }); if (state.project === dir) state.project = null; toast(r.closed ? "Projekt beendet" : "Nichts mehr offen"); renderList(); } catch (e) { toast(e.message); }
  }
  async function closeShell(id) {
    const x = shellById(id);
    try {
      await API.del("/api/panes/" + enc(id));
      if (state.shell === id) goBack();
      toast("Shell geschlossen");
    } catch (e) { toast(e.message); }
  }
  // Agent in der Shell starten: bei einem eingerichteten Agent direkt, sonst erst fragen welcher.
  // Modell und Effort wie zuletzt im Dialog "Neuer Agent" gewählt.
  const hereKinds = () => feat().kinds.filter(k => KIND_NAME[k]);
  const hereLabel = long => { const k = hereKinds(); const n = k.length === 1 ? KIND_NAME[k[0]] : "Agent"; return n + (long ? " hier starten" : " starten"); };
  function agentHereAsk(id) {
    const k = hereKinds();
    if (k.length === 1) { agentHere(id, k[0]); return; }
    confirmSheet("Welcher Agent?", "Startet ihn in dieser Shell, mit Modell und Effort wie zuletzt beim neuen Agent.", [
      ...k.map((x, i) => ({ l: KIND_CHIP[x] || KIND_NAME[x], kind: i === 0 ? "primary" : undefined, act: () => agentHere(id, x) })), { l: "Abbrechen" }]);
  }
  async function agentHere(id, kind) {
    toast("Starte " + (KIND_NAME[kind] || "Agent") + " …");
    const body = { agent: kind };
    if (kind === "claude") Object.assign(body, { mode: draft.mode, model: draft.model, effort: draft.effort });
    if (kind !== "claude") { await loadModels(); const p = pickOf(kind, draft.eng[kind]); Object.assign(body, { model: p.model, effort: p.effort }); }
    try {
      await API.post("/api/shells/" + enc(id) + "/agent", body);
      state.shell = null;
      setTimeout(() => { if (byId(id)) openAgent(id); else goBack(); }, 2000);
    } catch (e) { toast(e.message); }
  }
  async function setCfg(id, k, v) {
    const a = byId(id); if (!a) return;
    toast(k === "mode" ? "Modus wird gesetzt …" : "Sitzung startet mit neuen Einstellungen …");
    if (!isClaude(a)) {
      // Beides mitschicken: Fortsetzen ohne Modell nähme sonst die Vorgabe des Agents statt des bisherigen Modells
      const p = normPick(a.kind, { model: k === "model" ? v : a.model, effort: k === "effort" ? v : a.effort });
      try {
        await API.post("/api/agents/" + enc(id) + "/config", { model: p.model, effort: p.effort });
        toast(k === "model" ? "Modell: " + engModelName(a.kind, v) : "Effort: " + (EFF[v] || v));
      } catch (e) { toast(e.message); }
      return;
    }
    try {
      await API.post("/api/agents/" + enc(id) + "/config", { [k]: v });
      toast(k === "mode" ? "Modus: " + MODE[v].l : k === "model" ? "Modell: " + MODELS.find(m => m.v === v).n : "Effort: " + EFF[v]);
    } catch (e) { toast(e.message); }
  }
  async function startNew() {
    const kind = document.querySelector('#kindChips [aria-pressed="true"]').dataset.kind;
    const np = $("#np").value === "__new__" ? $("#newProjectName").value.trim() : "";
    if ($("#np").value === "__new__" && !np) { toast("Name für das neue Projekt fehlt"); return; }
    if (np && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(np)) { toast("Projektname: nur Buchstaben, Ziffern, Punkt, - und _"); return; }
    if (np && projects.includes(np)) { toast("Projekt „" + np + "“ gibt es schon"); return; }
    const wtOn = !np && $("#np").value !== "__new__" && !!document.querySelector('[data-wt][aria-checked="true"]');
    const wt = wtOn ? $("#wtBranch").value.trim() : "";
    if (wtOn && !wt) { toast("Name für den Branch fehlt"); return; }
    if (wt && (wt.length > 100 || wt.startsWith("-") || !/^[A-Za-z0-9._\/-]+$/.test(wt))) { toast("Branch-Name ungültig"); return; }
    const body = { agent: kind === "shell" ? undefined : kind, project: np || $("#np").value, newProject: np || undefined, mode: draft.mode, model: draft.model, effort: draft.effort, prompt: kind === "shell" ? "" : $("#nt").value, shell: kind === "shell" };
    // Modell und Effort gehören zum gewählten Agent: bei Claude die Claude-Wahl samt Modus, sonst die der Engine
    if (wt) body.worktree = wt;
    if (kind !== "claude" && kind !== "shell") { const p = pickOf(kind, draft.eng[kind]); draft.eng[kind] = p; Object.assign(body, { mode: undefined, model: p.model, effort: p.effort }); }
    store.set("newDraft", draft);
    closeSheet(); toast("Starte …");
    try {
      const r = await API.post("/api/agents", body);
      if (np) projects = [];
      // Neuer Worktree-Ordner: Projektliste gleich neu laden, damit er beim nächsten Mal zur Wahl steht
      if (r.worktree) API.get("/api/projects").then(x => { projects = x.projects; projRoot = x.shown || x.root || projRoot; }).catch(() => { projects = []; });
      toast(r.worktree ? T(kind === "shell" ? "Shell geöffnet in {ordner}" : "Agent gestartet in {ordner}", { ordner: r.worktree }) : kind === "shell" ? "Shell geöffnet" : "Agent gestartet");
      setTimeout(() => (kind === "shell" ? openShell(r.pane) : byId(r.pane) ? openAgent(r.pane) : null), 1500);
    } catch (e) { toast(e.message); }
  }

  // Sprachnachricht: im Browser aufnehmen, der Server lässt sie von Groq Whisper abschreiben (wie Riffado).
  // Tippen startet, nochmal tippen stoppt und wandelt um; der Text kommt ans Ende des Eingabefelds.
  // voiceJob: laufende Umwandlung, liefert true, wenn der Text im Feld steht (oder nichts gesagt wurde), false bei Fehler
  let voice = null, voiceBusy = false, voiceFailed = null, voiceJob = null;
  const fmtSecs = s => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  function markVoice() {
    const b = document.querySelector("[data-mic]"); if (b) { b.classList.toggle("rec", !!voice); b.classList.toggle("busy", voiceBusy); }
    const ta = $("#msg"); if (!ta) return;
    if (!ta.dataset.ph) ta.dataset.ph = ta.placeholder;
    ta.placeholder = voice ? "Aufnahme " + fmtSecs(Math.floor((Date.now() - voice.start) / 1000)) + ", nochmal tippen zum Beenden" : voiceBusy ? "Wird in Text umgewandelt …" : voiceFailed && voiceFailed.key === state.agent ? "Umwandeln ging nicht, Mikrofon tippen sendet die Aufnahme nochmal" : ta.dataset.ph;
  }
  async function voiceToggle() {
    if (voice) { voice.stop(); return; }
    if (voiceBusy) { toast("Die letzte Aufnahme wird noch umgewandelt"); return; }
    const key = state.agent; if (!key) return;
    if (voiceFailed && voiceFailed.key === key) { const f = voiceFailed; voiceFailed = null; sendVoice(f.blob, key); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) { toast("Aufnehmen geht in diesem Browser nicht"); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch (e) { toast(e && e.name === "NotAllowedError" ? "Mikrofon nicht erlaubt (Einstellungen > Safari > Mikrofon)" : "Kein Mikrofon (" + ((e && e.message) || e) + ")"); return; }
    const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t));
    let mr;
    try { mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined); }
    catch (e) { stream.getTracks().forEach(t => t.stop()); toast("Aufnehmen ging nicht"); return; }
    const chunks = [];
    let done;
    const v = voice = { start: Date.now(), key, done: new Promise(r => { done = r; }), stop: () => { try { mr.stop(); } catch (_) {} } };
    mr.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    mr.onstop = () => {
      clearInterval(v.tick); stream.getTracks().forEach(t => t.stop());
      if (voice === v) voice = null;
      const blob = new Blob(chunks, { type: mr.mimeType || type || "audio/webm" });
      if (Date.now() - v.start < 700 || !blob.size) { markVoice(); toast("Zu kurz, nichts aufgenommen"); done(true); return; }
      done(sendVoice(blob, key));
    };
    v.tick = setInterval(markVoice, 500);
    try { mr.start(1000); } catch (e) { clearInterval(v.tick); voice = null; stream.getTracks().forEach(t => t.stop()); toast("Aufnehmen ging nicht"); done(true); }
    markVoice();
  }
  function sendVoice(blob, key) {
    voiceBusy = true; markVoice();
    const ext = (/(webm|mp4|ogg|wav|mpeg|aac)/.exec(blob.type || "") || [, "mp4"])[1];
    const form = new FormData(); form.append("audio", blob, "aufnahme." + ext);
    return voiceJob = API.upload("/api/transcribe", form).then(r => {
      const text = (r.text || "").trim();
      if (!text) { toast("Nichts verstanden"); return true; }
      const add = v => (v ? v.replace(/\s*$/, " ") : "") + text;
      const ta = $("#msg");
      if (ta && state.agent === key) { ta.value = add(ta.value); autoGrow(ta); drafts[key] = ta.value; }
      else drafts[key] = add(drafts[key] || "");
      store.set("drafts", drafts);
      return true;
    }, err => { voiceFailed = { blob, key }; toast(err.message); return false; }).finally(() => { voiceBusy = false; voiceJob = null; markVoice(); });
  }

  // Diktieren über die Spracherkennung des Browsers (iPhone: Apple-Diktat). Tippen startet, nochmal tippen stoppt.
  // Nur noch ohne Groq-Schlüssel auf dem Server; mit Schlüssel nimmt der Knopf eine Sprachnachricht auf.
  let rec = null, recWatch = 0;
  function dictate(btn) {
    if (S.voice) { voiceToggle(); return; }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const ta = $("#msg");
    if (!ta) return;
    // iPhone-App vom Home-Bildschirm: Erkennung startet, liefert aber nie Text. Gleich auf die Tastatur verweisen.
    const iosApp = /iPhone|iPad|iPod/.test(navigator.userAgent) && (navigator.standalone || matchMedia("(display-mode: standalone)").matches);
    if (!SR || iosApp) { ta.focus(); toast("Zum Diktieren das Mikrofon der Tastatur nehmen"); return; }
    // Zweites Tippen beendet sofort, auch wenn der Browser kein "end" mehr meldet (iPhone-App vom Home-Bildschirm)
    if (rec) { const r = rec; rec = null; clearTimeout(recWatch); try { r.abort(); } catch (_) {} const b = document.querySelector("[data-mic]"); if (b) b.classList.remove("rec"); return; }
    const base = ta.value ? ta.value.replace(/\s*$/, " ") : "";
    let finalText = "";
    rec = new SR();
    rec.lang = I18N.locale(); rec.continuous = true; rec.interimResults = true;
    const mark = on => { const b = document.querySelector("[data-mic]"); if (b) b.classList.toggle("rec", on); };
    rec.onresult = ev => {
      clearTimeout(recWatch);
      let interim = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript;
      }
      const v = base + (finalText + interim).replace(/^\s+/, "");
      // Entwurf mitführen, damit ein Neuzeichnen während des Diktierens nichts verliert
      const k = state.shell ? "s:" + state.shell : state.agent; if (k) drafts[k] = v;
      const el = $("#msg"); if (!el) return;
      el.value = v; autoGrow(el);
    };
    rec.onerror = ev => {
      if (ev.error === "aborted") return;
      const msg = { "not-allowed": "Mikrofon nicht erlaubt (Einstellungen > Safari > Mikrofon)", "service-not-allowed": "Diktieren ist in dieser Ansicht gesperrt, nimm das Mikrofon der Tastatur", "no-speech": "Nichts gehört", "audio-capture": "Kein Mikrofon gefunden", "network": "Diktieren braucht Internet" }[ev.error];
      toast(msg || "Diktieren ging nicht (" + ev.error + ")");
    };
    const self = rec;
    rec.onend = () => { if (rec !== self) return; clearTimeout(recWatch); rec = null; mark(false); const el = $("#msg"); if (el) { const k = state.shell ? "s:" + state.shell : state.agent; drafts[k] = el.value; store.set("drafts", drafts); } };
    // Kommt nach 8 s gar nichts an, hängt die Erkennung: abbrechen statt ewig rot zu pulsieren
    const mine = rec;
    recWatch = setTimeout(() => { if (rec !== mine) return; rec = null; try { mine.abort(); } catch (_) {} mark(false); toast("Diktieren liefert hier nichts, nimm das Mikrofon der Tastatur"); }, 8000);
    try { rec.start(); mark(true); toast("Sprich jetzt, nochmal tippen zum Beenden"); }
    catch (e) { clearTimeout(recWatch); rec = null; mark(false); toast("Diktieren ging nicht"); }
  }

  // Am Rechner weitermachen: Befehl, der dieselbe Sitzung im Terminal fortsetzt (claude --resume, codex resume, opencode --session)
  let handoffCmd = "";
  function handoffSheet(a) {
    handoffCmd = a.handoff || "";
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter" role="dialog" aria-label="Am Rechner weitermachen"><div class="grab"></div><h2>Am Rechner weitermachen</h2>' +
      '<pre class="codeblock handoff" data-noi18n><code>' + esc(handoffCmd) + '</code></pre>' +
      '<div class="hint">Vorher den Agent hier schlafen legen oder beenden, sonst arbeiten zwei Programme an derselben Sitzung.</div>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-handoff-copy style="flex:1">Kopieren</button><button type="button" class="btn" data-close-btn>Schließen</button></div></div></div>';
  }
  // Tippen auf Code im Text (Befehle, Codes) kopiert ihn
  function copyText(v, okText) {
    const ok = () => toast(okText || "Kopiert: " + (v.length > 30 ? v.slice(0, 30) + "…" : v));
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(v).then(ok, () => toast("Kopieren ging nicht"));
    else { const ta = document.createElement("textarea"); ta.value = v; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); ok(); } catch (_) { toast("Kopieren ging nicht"); } ta.remove(); }
  }
  document.addEventListener("click", e => {
    const c = e.target.closest && e.target.closest(".msg-text code, .tipcard code");
    if (!c || c.closest("pre") || e.target.closest("a")) return;
    copyText(c.textContent);
  });
  // Klicks
  // Tipp auf eine Karte außerhalb ihrer Knöpfe: wie der Knopf über die ganze Fläche
  document.addEventListener("click", e => {
    const c = e.target.closest && e.target.closest("[data-card]");
    if (c && !e.target.closest("button, a")) { const h = c.querySelector(".cardhit"); if (h) h.click(); }
  });
  document.addEventListener("click", e => {
    const t = e.target.closest("[data-cfgfor], [data-pin-agent], [data-pin-session], [data-forget], button, [data-approve], [data-deny], [data-close], [data-open-browser], [data-preview]");
    if (!t) return;
    if (t.dataset.preview) { e.stopPropagation(); openPreview(Number(t.dataset.preview)); return; }
    if (t.hasAttribute("data-talk")) { const a = byId(state.agent); if (a && window.HerdrTalk) window.HerdrTalk.open(a); return; }
    if (t.dataset.shareTo) { shareTo(t.dataset.shareTo); return; }
    if (window.HerdrJobs && window.HerdrJobs.click(t)) return;
    if (t.hasAttribute("data-pv-close")) { closePreview(); return; }
    if (t.hasAttribute("data-pv-reload")) { if ($(".pview .pvbody")) previewLogin(); else { const f = $(".pview iframe"); if (f) f.src = f.src; } return; }
    if (t.hasAttribute("data-pv-signin")) { previewSignin(); return; }
    if (t.dataset.quote) { quoteInto(t.dataset.quote); return; }
    if (t.dataset.speak) { if (speaking === t.dataset.speak) stopSpeak(); else speak(speakTexts[t.dataset.speak] || "", t.dataset.speak); return; }
    if (t.hasAttribute("data-autoread")) {
      const a = byId(state.agent); if (!a) return;
      const k = readKey(a), on = !autoRead[k];
      if (on) autoRead[k] = 1; else delete autoRead[k];
      store.set("autoRead", autoRead); t.setAttribute("aria-pressed", String(on));
      // iOS gibt die Sprachausgabe erst nach einem Tippen frei: gleich hier etwas sagen
      if (on) speak(T("Vorlesen an. Ich lese die Antworten von {projekt} vor, sobald {agent} fertig ist.", { projekt: a.project, agent: kindName(a) }), "hint"); else { stopSpeak(); toast("Vorlesen aus"); }
      return;
    }
    if (t.dataset.diffmode) { store.set("diffMode", t.dataset.diffmode); renderMain(); return; }
    if (t.hasAttribute("data-rv-save")) { reviewSave(); return; }
    if (t.hasAttribute("data-rv-send")) { reviewSend(); return; }
    if (t.dataset.rvdel) { const id = state.agent; saveReviews(id, reviewOf(id).filter(c => c.id !== t.dataset.rvdel)); renderMain(); return; }
    if (t.hasAttribute("data-rv-clear")) {
      const id = state.agent, n = reviewOf(id).length;
      confirmSheet(PL(n, "{n} Kommentar verwerfen?", "{n} Kommentare verwerfen?"), "", [
        { l: "Verwerfen", kind: "danger", act: () => { saveReviews(id, []); renderMain(); } }, { l: "Abbrechen" }]);
      return;
    }
    if (t.hasAttribute("data-git-reload")) { loadGit(state.agent, true); return; }
    if (t.dataset.gfile != null) {
      const k = state.agent + "\0" + t.dataset.gfile;
      if (gdiff[k]) { delete gdiff[k]; renderMain(); } else loadDiff(state.agent, t.dataset.gfile);
      return;
    }
    if (snipClick(t)) return;
    if (t.dataset.gdiscard != null) {
      const id = state.agent, path = t.dataset.gdiscard; if (!id) return;
      confirmSheet(T("Änderungen an {datei} verwerfen?", { datei: path }), "Das lässt sich nicht rückgängig machen.", [
        { l: "Verwerfen", kind: "danger", act: () => act(() => API.post("/api/agents/" + enc(id) + "/git/discard", { path }), "Änderung verworfen").then(() => { delete gdiff[id + "\0" + path]; loadGit(id, true); }).catch(() => loadGit(id, true)) },
        { l: "Abbrechen" }]);
      return;
    }
    if (t.hasAttribute("data-git-selfcommit")) { gitCommitSheet(state.agent); return; }
    if (t.hasAttribute("data-gc-send")) { gitCommitSend(t); return; }
    if (t.hasAttribute("data-git-commit")) { gitPrompt(COMMIT_PROMPT, "Auftrag zum Commit gesendet"); return; }
    if (t.hasAttribute("data-git-pr")) { gitPrompt(PR_PROMPT, "Auftrag für den PR gesendet"); return; }
    if (t.hasAttribute("data-git-push")) {
      const id = state.agent, g = gits[id]; if (!g || !g.repo) return;
      const s = g.status;
      confirmSheet("Pushen?", (s.upstream ? s.ahead + (s.ahead === 1 ? " Commit" : " Commits") + " nach " + s.upstream : "Branch " + s.branch + " neu nach origin") + ". Das geht direkt raus, ohne den Agent.", [
        { l: "Push", kind: "primary", act: () => act(() => API.post("/api/agents/" + enc(id) + "/git/push"), "Gepusht").then(() => loadGit(id, true)).catch(() => loadGit(id, true)) }, { l: "Abbrechen" }]);
      return;
    }
    if (t.hasAttribute("data-brief-toggle")) { store.set("briefOpen", !store.get("briefOpen", true)); renderList(); return; }
    if (t.hasAttribute("data-brief-seen")) { brief = null; renderList(); API.post("/api/brief/seen").then(loadBrief).catch(err => toast(err.message)); return; }
    if (t.hasAttribute("data-brief-sum")) { briefSummarize(); return; }
    if (t.dataset.briefOpen) { openAgent(t.dataset.briefOpen); return; }
    if (t.hasAttribute("data-tsearch")) { runSearch(); return; }
    if (t.dataset.tsOpen) { openHit(t.dataset.tsOpen); return; }
    if (t.dataset.sideview) { state.sideView = t.dataset.sideview; renderSide(); if (state.sideView === "costs") loadCosts(); return; }
    if (t.hasAttribute("data-open-costs")) { closeSheet(); openCosts(); return; }
    if (t.dataset.actview) { state.actView = t.dataset.actview; renderMain(); if (state.actView === "costs") loadCosts(); return; }
    if (t.dataset.cdays) { costDays = Number(t.dataset.cdays); costSel = null; store.set("costDays", costDays); renderMain(); loadCosts(); return; }
    if (t.dataset.cday) {
      costSel = t.dataset.cday;
      document.querySelectorAll(".cbar").forEach(b => b.classList.toggle("sel", b.dataset.cday === costSel));
      const d = costs && costs.byDay.find(x => x.day === costSel);
      if (d) document.querySelectorAll(".cday").forEach(box => box.innerHTML = '<b>' + esc(dShort(d.day)) + '</b><span>' + usd(d.cost) + '</span>' + (d.top.length ? '<small>' + d.top.map(x => esc(x.project) + " " + usd(x.cost)).join(" · ") + '</small>' : '<small>nichts gelaufen</small>'));
      return;
    }
    if (t.dataset.costSession) { const x = costs && costs.bySession.find(y => y.sessionId === t.dataset.costSession); if (x) openSession(x); return; }
    if (t.hasAttribute("data-open-browser")) { e.stopPropagation(); openBrowser(); return; }
    if (t.hasAttribute("data-browser-kbd")) { toggleKbd(); return; }
    if (t.hasAttribute("data-browser-zoom")) { toggleBZoom(); return; }
    if (t.hasAttribute("data-browser-reload")) { $("#browserFrame").innerHTML = ""; renderBrowser(); return; }
    if (t.dataset.approve) { e.stopPropagation(); answer(t.dataset.approve, 1, t.dataset.hash); return; }
    if (t.dataset.deny) { e.stopPropagation(); answer(t.dataset.deny, "esc", t.dataset.hash); return; }
    if (t.dataset.cfgfor) { e.stopPropagation(); openCfg(t.dataset.cfgfor); return; }
    if (t.id === "banner") { t.classList.remove("show"); if (t.dataset.pane) openAgent(t.dataset.pane); return; }
    if (t.dataset.act != null) { const f = pending[+t.dataset.act]; closeSheet(); if (f) f(); return; }
    if (t.id === "undoBtn") { $("#undo").hidden = true; if (undoFn) undoFn(); undoFn = null; return; }
    if (t.dataset.pinAgent || t.dataset.pinSession) {
      e.stopPropagation();
      const a = t.dataset.pinAgent ? byId(t.dataset.pinAgent) : (S.sleeping || []).find(x => x.sessionId === t.dataset.pinSession);
      if (!a) return;
      const on = !a.pinned; a.pinned = on; renderList();
      const path = t.dataset.pinAgent ? "/api/agents/" + enc(t.dataset.pinAgent) + "/pin" : "/api/sessions/" + enc(t.dataset.pinSession) + "/pin";
      const pk = t.dataset.pinAgent ? "a" + t.dataset.pinAgent : "s" + t.dataset.pinSession;
      pinPending[pk] = on;
      API.put(path, { pinned: on }).then(() => { delete pinPending[pk]; refreshState(); })
        .catch(err => { delete pinPending[pk]; const b = t.dataset.pinAgent ? byId(t.dataset.pinAgent) : (S.sleeping || []).find(x => x.sessionId === t.dataset.pinSession); if (b) b.pinned = !on; renderList(); toast(err.message); });
      return;
    }
    if (t.dataset.wake) { wake(t.dataset.wake, t.closest(".card") || t); return; }
    if (t.dataset.forget) {
      e.stopPropagation();
      const x = sleepers().find(y => y.sessionId === t.dataset.forget); if (!x) return;
      confirmSheet("Aus der Liste entfernen?", "„" + (x.title || x.project) + "“ verschwindet aus der Liste. Die Sitzung selbst bleibt erhalten, fortsetzen geht dann nur noch im Terminal mit claude --resume.", [
        { l: "Entfernen", kind: "danger", act: () => act(() => API.del("/api/sleeping/" + enc(x.sessionId))).then(refreshState).catch(() => {}) }, { l: "Abbrechen" }]);
      return;
    }
    if (t.dataset.sleepHours != null) {
      settings.sleepHours = Number(t.dataset.sleepHours);
      $("#sleepGroup").innerHTML = sleepSetHTML();
      API.put("/api/settings", settings).catch(err => toast(err.message));
      return;
    }
    if (t.dataset.agent) { openAgent(t.dataset.agent); return; }
    if (t.dataset.filter) { state.filter = state.filter === t.dataset.filter ? null : t.dataset.filter; renderList(); return; }
    if (t.dataset.shell) { openShell(t.dataset.shell); return; }
    if (t.dataset.agentHere) { agentHereAsk(t.dataset.agentHere); return; }
    if (t.dataset.closeShell) { closeShell(t.dataset.closeShell); return; }
    if (t.dataset.closeProject) {
      const dir = t.dataset.closeProject;
      confirmSheet(T("Projekt „{name}“ beenden?", { name: projName(dir) }), "Alle Agents und Shells in diesem Ordner werden beendet.", [
        { l: "Projekt beenden", kind: "danger", act: () => closeProject(dir) }, { l: "Abbrechen" }]);
      return;
    }
    if (t.hasAttribute("data-stop")) {
      const id = state.agent; if (!id) return;
      confirmSheet("Den Agent unterbrechen?", "Er hört mitten im Schritt auf.", [{ l: "Unterbrechen", kind: "danger", act: () => stopAgent(id) }, { l: "Abbrechen" }]);
      return;
    }
    if (t.hasAttribute("data-agent-menu")) {
      const a = byId(state.agent); if (!a) return;
      confirmSheet(a.project, a.title, [
        { l: "Verlauf als Markdown kopieren", act: () => chatMarkdown(a).then(md => copyText(md, "Verlauf als Markdown kopiert")) },
        ...(navigator.share ? [{ l: "Verlauf als Markdown teilen", act: () => chatMarkdown(a).then(md => navigator.share({ title: chatTitle(a), text: md })).catch(e => { if (e && e.name !== "AbortError") toast("Teilen ging nicht"); }) }] : []),
        { l: a.pinned ? "Nicht mehr anheften" : "Anheften", act: () => act(() => API.put("/api/agents/" + enc(a.id) + "/pin", { pinned: !a.pinned }), a.pinned ? "Gelöst" : "Angeheftet").then(refreshState).catch(() => {}) },
        // Stumm: keine Push-Nachrichten für diesen Agent, er bleibt sonst wie er ist
        { l: a.muted ? "Mitteilungen an" : "Mitteilungen aus", act: () => act(() => API.put("/api/agents/" + enc(a.id) + "/mute", { muted: !a.muted }), a.muted ? "Mitteilungen wieder an" : "Keine Mitteilungen mehr von diesem Agent").then(refreshState).catch(() => {}) },
        ...(a.handoff ? [{ l: "Am Rechner weitermachen", act: () => handoffSheet(a) }] : []),
        ...(isClaude(a) ? [{ l: "Modus, Modell, Effort", act: () => openCfg(a.id) }] : canCfg(a) ? [{ l: "Modell, Effort", act: () => openCfg(a.id) }] : []),
        ...(RESUMABLE(a) && a.sessionId ? [{ l: "Schlafen legen", act: () => sleepAgent(a.id) }] : []),
        ...(RESUMABLE(a) ? [{ l: "Neu starten", act: () => confirmSheet(kindName(a) + " neu starten?", "Beendet " + kindName(a) + " in diesem Fenster, notfalls hart, auch wenn er gerade arbeitet oder hängt." + (isClaude(a) ? " Modell, Effort und Modus bleiben." : " Modell und Effort bleiben."), [
          ...(a.sessionId ? [{ l: "Neu starten und Sitzung fortsetzen", kind: "primary", act: () => restartAgent(a.id, false) }] : []),
          { l: "Neu starten mit neuer Sitzung", kind: a.sessionId ? undefined : "primary", act: () => restartAgent(a.id, true) },
          { l: "Abbrechen" }]) }] : []),
        { l: "Agent beenden", kind: "danger", act: () => confirmSheet("Agent beenden?", kindName(a) + " wird beendet. Die Sitzung lässt sich später fortsetzen.", [
          { l: "Beenden, Shell offen lassen", kind: "primary", act: () => endAgent(a.id, true) },
          { l: "Beenden und Fenster schließen", kind: "danger", act: () => endAgent(a.id, false) },
          { l: "Abbrechen" }]) },
        { l: "Abbrechen" },
      ]);
      return;
    }
    if (t.hasAttribute("data-cfg")) { openCfg(); return; }
    if (t.dataset.pick === "new") {
      // Anderes Modell: bisheriger Effort bleibt, wenn das neue Modell ihn kennt, sonst dessen Vorgabe
      // "Standardmodell" gewählt: Modell bleibt leer, ein Effort-Tipp setzt nur den Effort
      const e = t.dataset.eng, cur = draft.eng[e] || {};
      draft.eng[e] = t.dataset.k === "model" && !t.dataset.val ? {} : t.dataset.k === "effort" && !cur.model ? { effort: t.dataset.val } : normPick(e, Object.assign(normPick(e, cur), { [t.dataset.k]: t.dataset.val }));
      $("#engCfg").innerHTML = pickFields("new", e, draft.eng[e]); return;
    }
    if (t.dataset.pick === "cfg") {
      const a = byId(cfgAgent);
      if (a && (a.status === "working" || a.status === "blocked")) { toast("Der Agent arbeitet gerade"); return; }
      closeSheet(); setCfg(cfgAgent, t.dataset.k, t.dataset.val); return;
    }
    if (t.dataset.set) {
      const k = t.dataset.set, v = t.dataset.val;
      if (k.startsWith("new-")) { draft[k.slice(4)] = v; $("#draftCfg").innerHTML = cfgFields(draft, "new-"); return; }
      const a = byId(cfgAgent);
      if (a && (a.status === "working" || a.status === "blocked")) { toast("Der Agent arbeitet gerade"); return; }
      closeSheet(); setCfg(cfgAgent, k, v); return;
    }
    if (t.dataset.project) { state.project = t.dataset.project; state.q = ""; $("#q").value = ""; $("#listScroll").scrollTop = 0; renderList(); return; }
    if (t.hasAttribute("data-projects-back")) { state.project = null; renderList(); return; }
    if (t.hasAttribute("data-clear")) { const ids = S.agents.filter(a => a.status === "done").map(a => a.id); S.agents.forEach(a => { if (a.status === "done") seenDone[a.id] = a.since; }); store.set("seenDone", seenDone); postSeen(ids); toast("Als gesehen markiert"); renderAll(); return; }
    if (t.dataset.tab) { setTab(t.dataset.tab); return; }
    if (t.hasAttribute("data-new")) { openSheet(); return; }
    if (t.hasAttribute("data-back")) { goBack(); return; }
    if (t.dataset.view) {
      state.view = t.dataset.view; renderMain();
      if (state.view === "changes") loadChanges(state.agent);
      if (state.view === "term") pollScreen();
      return;
    }
    if (t.dataset.opt) { answer(state.agent, t.dataset.opt === "submit" ? "submit" : Number(t.dataset.opt), t.dataset.hash); return; }
    if (t.hasAttribute("data-plan")) { state.planOpen = !state.planOpen; renderMain(); return; }
    if (t.hasAttribute("data-usage")) { const a = byId(state.agent); if (a && a.usage) usageSheet(a.usage); return; }
    if (t.hasAttribute("data-ctx")) {
      const a = byId(state.agent); if (!a) return;
      if (a.ctx >= 80) confirmSheet("Kontext fast voll", I18N.t("Noch {n} % frei. /compact fasst den bisherigen Verlauf zusammen und macht Platz.", { n: 100 - a.ctx }), [
        { l: "/compact senden", kind: "primary", act: () => sendKey("/compact") }, { l: "Später" }]);
      else toast("Kontext: " + a.ctx + " % belegt");
      return;
    }
    if (t.dataset.comment) {
      // An den Entwurf anhängen statt ihn zu ersetzen
      const key = state.agent; state.view = "chat"; renderMain();
      const ta = $("#msg"); if (!ta || !key) return;
      const pre = I18N.t("Zu {datei}: ", { datei: t.dataset.comment });
      ta.value = ta.value.trim() ? ta.value.replace(/\s*$/, "") + "\n\n" + pre : pre;
      drafts[key] = ta.value; store.set("drafts", drafts); autoGrow(ta);
      ta.focus(); try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch (_) {}
      return;
    }
    if (t.dataset.qnow != null) { act(() => API.post("/api/agents/" + enc(state.agent) + "/queue/" + enc(t.dataset.qnow) + "/send"), "Sofort gesendet"); return; }
    if (t.dataset.qdel != null) { act(() => API.del("/api/agents/" + enc(state.agent) + "/queue/" + enc(t.dataset.qdel))); return; }
    if (t.dataset.key && CAPPED.test(t.dataset.key) && armed !== t.dataset.key) {
      // Gefährliche Tasten brauchen ein zweites Tippen
      document.querySelectorAll(".keys .armed").forEach(b => b.classList.remove("armed"));
      armed = t.dataset.key; t.classList.add("armed"); toast("Nochmal tippen: " + t.dataset.key);
      clearTimeout(armT); armT = setTimeout(() => { armed = null; t.classList.remove("armed"); }, 2500);
      return;
    }
    if (t.dataset.key) { armed = null; sendKey(t.dataset.key); return; }
    // iOS öffnet die Tastatur nur direkt nach einem Tippen: Feld jetzt fokussieren, dann bleibt es nach der Fotoauswahl aktiv
    if (t.hasAttribute("data-photo")) { const ta = $("#msg"); if (ta) ta.focus(); $("#photoInput").click(); return; }
    if (t.dataset.img) { showImage(t.dataset.img); return; }
    if (t.dataset.group) { store.set("group", t.dataset.group); renderList(); return; }
    if (t.dataset.slash) { pickSlash(t.dataset.slash); return; }
    if (t.dataset.pkey) { const id = state.agent; if (id) API.post("/api/panes/" + enc(id) + "/keys", { keys: [t.dataset.pkey] }).then(() => { setTimeout(() => loadFeed(id), 400); setTimeout(() => loadFeed(id), 1200); }, e => toast(e.message)); return; }
    if (t.hasAttribute("data-authcancel")) { const id = state.agent; if (id) API.post("/api/panes/" + enc(id) + "/keys", { keys: ["esc"] }).then(() => { toast("Anmeldung abgebrochen"); setTimeout(() => loadFeed(id), 800); }, e => toast(e.message)); return; }
    if (t.hasAttribute("data-dropsend") || t.hasAttribute("data-dropno")) {
      const id = state.agent, x = (feeds[id] || {}).dropped; if (!x) return;
      const send = t.hasAttribute("data-dropsend");
      act(() => API.post("/api/agents/" + enc(id) + "/dropped", { id: x.id, send }), send ? "Gesendet" : "").then(r => {
        // Nicht senden: der Text kommt zurück ins Eingabefeld, nichts geht verloren
        const ta = $("#msg");
        if (!send && r && r.text && ta) {
          ta.value = ta.value.trim() ? ta.value.replace(/\s*$/, "") + "\n\n" + r.text : r.text;
          drafts[id] = ta.value; store.set("drafts", drafts); autoGrow(ta); syncClear();
          toast("Text ist wieder im Eingabefeld");
        }
        if (feeds[id]) { feeds[id].dropped = null; feeds[id].sig = null; }
        renderMain(); refreshState(); setTimeout(() => loadFeed(id), 700);
      }).catch(() => { loadFeed(id); });
      return;
    }
    if (t.dataset.tipkey != null || t.hasAttribute("data-tipchat")) {
      const id = state.agent, tip = (feeds[id] || {}).tip, opts = (tip && tip.options) || [];
      let key = t.dataset.tipkey;
      const opt = opts.find(o => o.key === key);
      if (tip && (t.hasAttribute("data-tipchat") || (opt && /^Chat in main session$/i.test(opt.label)))) {
        // Nicht an Claude schicken: Hinweis als Zitat ins Eingabefeld, du ergänzt und sendest selbst. Der Tipp gilt als verstanden.
        const body = [(tip.tag || "Hinweis") + " · " + tip.line].concat(tip.explanation ? ["", ...tip.explanation.split("\n").map(l => l.trim()).filter(Boolean)] : []);
        const ta = $("#msg");
        if (ta) {
          ta.value = (ta.value.trim() ? ta.value.replace(/\s*$/, "") + "\n\n" : "") + T("Zu diesem Hinweis:") + "\n\n" + body.map(l => l ? "> " + l : ">").join("\n") + "\n\n";
          drafts[id] = ta.value; store.set("drafts", drafts); autoGrow(ta);
          ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
        }
        const done = tip.own ? { key: "known" } : opts.find(o => /^Understood$/i.test(o.label)) || opts.find(o => /^Dismiss$/i.test(o.label)) || opts.find(o => o.key === "0");
        if (!done) return;
        key = done.key;
        toast("Im Eingabefeld, ergänze und sende selbst");
      }
      if (key === "1" && !(opt && /^Chat/i.test(opt.label))) tipOpen[id] = true;
      if (tip && tip.own) { feeds[id].tip = null; feeds[id].sig = null; renderMain(); }
      act(() => API.post("/api/agents/" + enc(id) + "/tip", tip && tip.own ? { key, own: true, id: tip.id } : { key })).then(() => { setTimeout(() => loadFeed(id), 700); setTimeout(() => loadFeed(id), 2000); }).catch(() => {});
      return;
    }
    if (t.dataset.quick) {
      const id = state.agent, v = t.dataset.quick; if (!id || t.disabled) return;
      t.closest(".quick").querySelectorAll("button").forEach(b => { b.disabled = true; });
      t.textContent = "Sende …";
      act(() => API.post("/api/agents/" + enc(id) + "/prompt", { text: v }), "Gesendet: " + (t.dataset.qlabel || v))
        .then(() => { setTimeout(() => loadFeed(id), 700); })
        .catch(() => { renderMain(); });
      return;
    }
    if (t.dataset.runline) {
      const id = state.agent, line = t.dataset.runline; if (!id || t.disabled) return;
      const again = t.dataset.sent === "1";
      if (again && t.dataset.armed !== "1") {
        const was = t.textContent;
        t.dataset.armed = "1"; t.classList.add("armed"); t.textContent = "Nochmal senden?";
        setTimeout(() => { if (t.isConnected && t.dataset.armed === "1") { t.dataset.armed = ""; t.classList.remove("armed"); t.textContent = was; } }, 4000);
        return;
      }
      t.disabled = true; t.dataset.armed = ""; t.classList.remove("armed"); t.textContent = "Sende …";
      act(() => API.post("/api/agents/" + enc(id) + "/prompt", { text: line, runline: true }), (again ? "Erneut gesendet: " : "Gesendet: ") + line.slice(0, 40))
        .then(() => { markRunSent(line); document.querySelectorAll(".feed [data-runline]").forEach(b => { if (b.dataset.runline === line) b.outerHTML = runBtnHTML(line); }); })
        .catch(() => { if (t.isConnected) t.outerHTML = runBtnHTML(line); });
      return;
    }
    if (t.dataset.copy != null) {
      copyText(t.dataset.copy);
      return;
    }
    if (t.hasAttribute("data-clear-msg")) {
      const ta = $("#msg"); if (!ta) return;
      ta.value = ""; const key = state.shell ? "s:" + state.shell : state.agent;
      if (key) { delete drafts[key]; store.set("drafts", drafts); delete imgs[key]; store.set("imgs", imgs); }
      autoGrow(ta); ta.focus(); return;
    }
    if (t.hasAttribute("data-mic")) { dictate(t); return; }
    if (t.hasAttribute("data-send")) { if (laterFired) { laterFired = false; return; } send(); return; }
    if (t.hasAttribute("data-handoff-copy")) { copyText(handoffCmd); return; }
    if (t.dataset.later) { laterPick(t.dataset.later); return; }
    if (t.hasAttribute("data-optimize")) { optimizeMsg(); return; }
    if (t.hasAttribute("data-optimize-undo")) {
      const ta = $("#msg"), u = optUndo; optUndo = null;
      if (ta && u && u.key === state.agent) { ta.value = u.text; autoGrow(ta); drafts[u.key] = u.text; store.set("drafts", drafts); }
      renderMain(); return;
    }
    if (t.hasAttribute("data-report")) { const k = t.dataset.report === "idea" ? "idea" : "bug"; if (report.kind !== k) report = newReport(k); report.prev = null; paintReport(); return; }
    if (t.hasAttribute("data-report-preview") && !t.disabled) { reportStep(false); return; }
    if (t.hasAttribute("data-report-send") && !t.disabled) { reportStep(true); return; }
    if (t.hasAttribute("data-report-edit")) { report.prev = null; paintReport(); return; }
    if (t.hasAttribute("data-upd-check") && !t.disabled) { t.disabled = true; API.post("/api/update/check").then(setUpd).catch(e => { toast(e.message); loadUpd(); }); return; }
    if (t.hasAttribute("data-upd-apply") && !t.disabled) { applyUpd(); return; }
    if (t.hasAttribute("data-upd-dismiss")) { API.post("/api/update/failed/dismiss").then(setUpd).catch(e => toast(e.message)); return; }
    if (t.dataset.prSwitch && !t.disabled) { prSwitch(Number(t.dataset.prSwitch), t.dataset.sha || ""); return; }
    if (t.hasAttribute("data-pr-leave") && !t.disabled) { prLeave(); return; }
    if (t.id === "prBanner") { setTab("settings"); const w = $("#prWrap"); if (w && w.scrollIntoView) w.scrollIntoView({ block: "start" }); return; }
    if (t.hasAttribute("data-agents-restart") && !t.disabled) {
      if (!t.dataset.armed) { t.dataset.armed = "1"; t.textContent = "Wirklich neu starten?"; t.classList.add("warn"); setTimeout(() => { if (t.isConnected) { delete t.dataset.armed; t.textContent = "Neu starten"; t.classList.remove("warn"); } }, 4000); return; }
      t.disabled = true;
      API.post("/api/agents/restart-all").then(() => toast("Agents starten neu …"), e => { toast(e.message || "Neu starten ging nicht"); t.disabled = false; });
      return;
    }
    if (t.dataset.feat && integ.feat && !t.disabled) {
      const k = t.dataset.feat, on = t.getAttribute("aria-checked") !== "true";
      if (k === "browser" && integ.feat.docker) { t.disabled = true; browserPower(on); return; }
      if (k.startsWith("kind:")) {
        const kind = k.slice(5), cur = integ.feat.features.kinds;
        saveFeat({ kinds: on ? [...cur, kind] : cur.filter(x => x !== kind) });
      } else saveFeat({ [k]: on });
      t.setAttribute("aria-checked", String(on));
      return;
    }
    if (t.dataset.sw) {
      const k = t.dataset.sw;
      // detail fehlt bei alten Einstellungen und gilt dann als an
      if (k === "quiet" || k === "autoTrust") settings[k] = !settings[k]; else if (k === "detail") settings.notify.detail = settings.notify.detail !== true; else settings.notify[k] = !settings.notify[k];
      t.setAttribute("aria-checked", k === "quiet" || k === "autoTrust" ? settings[k] : k === "detail" ? settings.notify.detail === true : settings.notify[k]);
      API.put("/api/settings", settings).catch(err => toast(err.message));
      return;
    }
    if (integClick(t)) return;
    if (secClick(t)) return;
    if (t.closest("[data-name-save]")) {
      const n = $("#sName").value;
      API.put("/api/settings", { ...settings, name: n }).then(s => { settings = s; $("#sName").value = s.name; showName(s.name); syncAppIcon(); toast("Gespeichert"); }).catch(err => toast(err.message));
      return;
    }
    if (t.dataset.lang) {
      // Der Server schickt Push-Nachrichten und Mails in der zuletzt gewählten Sprache
      if (t.dataset.lang !== I18N.lang) { const l = t.dataset.lang; settings.lang = l; API.put("/api/settings", settings).catch(() => {}).finally(() => I18N.set(l)); }
      return;
    }
    if (bkClick(t)) return;
    if (t.hasAttribute("data-push-on")) { enablePush().catch(err => toast(err.message || "Push ging nicht")); return; }
    if (t.hasAttribute("data-push-test")) { act(() => API.post("/api/push/test"), "Testnachricht gesendet"); return; }
    if (t.hasAttribute("data-chip")) {
      t.parentElement.querySelectorAll("[data-chip]").forEach(c => c.setAttribute("aria-pressed", c === t));
      if (t.dataset.kind) {
        const k = t.dataset.kind;
        newKind = k;
        $("#draftCfg").hidden = k !== "claude"; $("#engCfg").hidden = k === "claude" || k === "shell"; $("#firstMsg").hidden = k === "shell";
        if (!$("#engCfg").hidden) $("#engCfg").innerHTML = pickFields("new", k, draft.eng[k]);
        $("#kindHint").textContent = kindHint(k);
      }
      return;
    }
    if (t.hasAttribute("data-wt")) {
      const on = t.getAttribute("aria-checked") !== "true";
      t.setAttribute("aria-checked", String(on)); $("#wtNameBox").classList.toggle("on", on);
      if (on) $("#wtBranch").focus();
      return;
    }
    if (t.hasAttribute("data-start")) { startNew(); return; }
    if (t.hasAttribute("data-close-btn") || (t.hasAttribute("data-close") && e.target === t)) { closeSheet(); return; }
  });
  // iPhone-Tastatur meldet Löschen oft nur als beforeinput
  document.addEventListener("beforeinput", e => {
    if (e.target.id === "msg" && (e.inputType === "deleteContentBackward" || e.inputType === "deleteContentForward") && delImgToken(e.target, e.inputType === "deleteContentBackward")) e.preventDefault();
  });
  document.addEventListener("click", e => {
    if (e.target.closest && e.target.closest("#sheetHost .lightbox")) { closeSheet(); return; }
    const w = e.target.closest("[data-close]");
    if (w && e.target === w) closeSheet();
  });
  document.addEventListener("input", e => {
    if (e.target.id === "q") { state.q = e.target.value; renderList(); }
    if (e.target.id === "msg") {
      autoGrow(e.target); updateSlash(e.target);
      const key = state.shell ? "s:" + state.shell : state.agent;
      if (key) { drafts[key] = e.target.value; store.set("drafts", drafts); }
    }
  });
  document.addEventListener("keydown", e => {
    if (e.target.id === "q" && e.key === "Enter" && !e.isComposing) { e.preventDefault(); runSearch(); return; }
    if (e.target.id === "msg" && (e.key === "Backspace" || e.key === "Delete") && !e.ctrlKey && !e.altKey && !e.metaKey && delImgToken(e.target, e.key === "Backspace")) { e.preventDefault(); return; }
    if (e.isComposing || e.altKey) return;
    const inMsg = e.target.id === "msg", ta = inMsg ? e.target : null;
    // Vorschläge für Slash-Befehle: Pfeile wählen, Enter/Tab übernimmt, Esc schließt
    if (ta && slash && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); slash.i = (slash.i + (e.key === "ArrowDown" ? 1 : -1) + slash.items.length) % slash.items.length; drawSlash(); return; }
      // Steht der gewählte Befehl schon vollständig da, schickt Enter ihn direkt ab
      if (e.key === "Enter" && ta.value.trim() === "/" + slash.items[slash.i].name) { e.preventDefault(); closeSlash(); send(); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pickSlash(slash.items[slash.i].name); return; }
      if (e.key === "Escape") { e.preventDefault(); closeSlash(); return; }
    }
    const typing = !inMsg && e.target.closest && e.target.closest("input, textarea, select, [contenteditable]");
    // Offenes Menü im Terminal: Pfeile, Enter, Esc, Tab gehen dorthin, solange im Feld nichts steht
    const F = state.agent && !state.shell && state.view === "chat" && feeds[state.agent];
    const PK = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Enter: "enter", Escape: "esc", Tab: "tab" };
    if (F && F.panel && PK[e.key] && !e.shiftKey && !e.ctrlKey && !e.metaKey && !typing && (!ta || !ta.value.trim())) {
      e.preventDefault();
      const id = state.agent;
      API.post("/api/panes/" + enc(id) + "/keys", { keys: [PK[e.key]] }).then(() => { setTimeout(() => loadFeed(id), 400); setTimeout(() => loadFeed(id), 1200); }, err => toast(err.message));
      return;
    }
    if (!ta) return;
    // Enter schickt ab, Shift+Enter macht eine neue Zeile
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); return; }
    // Frühere eigene Nachrichten mit den Pfeiltasten holen, nur bei leerem Feld oder unveränderter geholter Nachricht
    if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.shiftKey && !e.ctrlKey && !e.metaKey && state.agent && !state.shell) {
      const on = hist.key === state.agent && hist.i >= 0 && ta.value === hist.val;
      if (ta.value && !on) return;
      const list = ((feeds[state.agent] || {}).feed || []).filter(x => x.t === "user").map(x => x.v);
      if (!list.length) return;
      let i;
      if (e.key === "ArrowUp") i = on ? Math.max(0, hist.i - 1) : list.length - 1;
      else { if (!on) return; i = hist.i + 1; }
      e.preventDefault();
      if (i >= list.length) { hist = { key: "", i: -1, val: "" }; ta.value = ""; }
      else { hist = { key: state.agent, i, val: list[i] }; ta.value = list[i]; }
      autoGrow(ta); try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch {}
    }
  });
  let hist = { key: "", i: -1, val: "" };

  // Autovervollständigung für Slash-Befehle (eingebaut, eigene, Projekt, Plugins), Liste pro Agent einmal vom Server
  const cmds = {};
  let slash = null;   // { items, i }
  function closeSlash() {
    slash = null; const el = $(".slash"); if (el) el.remove();
    const ta = $("#msg"); if (ta) { ta.setAttribute("aria-expanded", "false"); ta.removeAttribute("aria-activedescendant"); }
  }
  function updateSlash(ta) {
    const id = state.agent, m = !state.shell && id && ta.value.match(/^\/(\S*)$/);
    if (!m) { closeSlash(); return; }
    if (!cmds[id]) {
      cmds[id] = [];
      API.get("/api/agents/" + enc(id) + "/commands").then(r => { cmds[id] = r.commands || []; const t = $("#msg"); if (t && state.agent === id) updateSlash(t); }, () => { delete cmds[id]; });
      return;
    }
    const q = m[1].toLowerCase(), list = cmds[id];
    const starts = c => c.name.toLowerCase().startsWith(q) || c.name.toLowerCase().split(":").pop().startsWith(q);
    const items = list.filter(starts).concat(list.filter(c => !starts(c) && c.name.toLowerCase().includes(q)));
    if (!items.length) { closeSlash(); return; }
    const prev = slash && slash.items[slash.i];
    const i = prev ? Math.max(0, items.findIndex(c => c.name === prev.name)) : 0;
    slash = { items, i };
    drawSlash();
  }
  function drawSlash() {
    // Über die ganze Eingabezeile, nicht nur so breit wie das Textfeld (am Handy sitzen Foto- und Mikrofon-Knopf daneben)
    const ta0 = $("#msg"), wrap = ta0 && (ta0.closest(".inrow") || ta0.closest(".msgwrap")); if (!wrap || !slash) return;
    let el = $(".slash");
    if (!el) { el = document.createElement("div"); el.className = "slash"; el.id = "slashList"; el.setAttribute("role", "listbox"); el.setAttribute("aria-label", T("Befehle")); el.setAttribute("data-noi18n", ""); el.addEventListener("mousedown", e => e.preventDefault()); wrap.appendChild(el); }
    // Das Textfeld bleibt im Fokus; Screenreader folgen der markierten Zeile über aria-activedescendant
    ta0.setAttribute("aria-controls", "slashList"); ta0.setAttribute("aria-expanded", "true"); ta0.setAttribute("aria-activedescendant", "slash" + slash.i);
    el.innerHTML = slash.items.map((c, k) => '<button type="button" role="option" id="slash' + k + '" tabindex="-1" aria-selected="' + (k === slash.i) + '" class="' + (k === slash.i ? "on" : "") + '" data-slash="' + esc(c.name) + '"><b>/' + esc(c.name) + '</b>' + (c.desc ? '<small>' + esc(c.desc) + '</small>' : "") + '</button>').join("");
    const on = el.querySelector(".on"); if (on && on.scrollIntoView) on.scrollIntoView({ block: "nearest" });
  }
  function pickSlash(name) {
    const ta = $("#msg"); if (!ta) return;
    ta.value = "/" + name + " "; closeSlash(); autoGrow(ta);
    const key = state.agent; if (key) { drafts[key] = ta.value; store.set("drafts", drafts); }
    ta.focus(); try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch {}
  }
  // Aus einer anderen App geteilt (Teilen-Menü der installierten App): erst den Agent wählen, dann landen Text und Anhänge im Eingabefeld
  let shared = null;
  async function loadShare() {
    const id = new URLSearchParams(location.search).get("share"); if (!id) return;
    try { history.replaceState(null, "", "/" + location.hash); } catch (_) {}
    try { shared = await API.get("/api/share/" + encodeURIComponent(id)); } catch (e) { toast(e.message); return; }
    for (let i = 0; i < 80 && !loaded; i++) await new Promise(r => setTimeout(r, 100));
    const n = shared.files.length, txt = !!(shared.text || shared.url);
    const what = txt && n ? PL(n, "Text und {n} Anhang", "Text und {n} Anhänge") : txt ? T("Text") : n ? PL(n, "{n} Anhang", "{n} Anhänge") : T("Inhalt");
    const list = S.agents;
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter" role="dialog" aria-label="Teilen"><div class="grab"></div><h2>An welchen Agent?</h2><div class="hint" data-noi18n>' + esc(T("{was} landet im Eingabefeld, du kannst vor dem Senden noch etwas dazuschreiben.", { was: what })) + '</div>' +
      '<div class="sharelist">' + (list.length ? list.map(a => '<button type="button" class="sharepick" data-share-to="' + esc(a.id) + '"><span class="dot ' + esc(shown(a)) + '"></span><b data-noi18n>' + esc(a.project) + '</b><small data-noi18n>' + esc(a.title || "") + '</small></button>').join("") : '<div class="hint">Gerade läuft kein Claude-Agent. Starte erst einen, dann noch einmal teilen.</div>') + '</div>' +
      '<div class="btnrow"><button type="button" class="btn" data-close-btn>Abbrechen</button></div></div></div>';
  }
  function shareTo(id) {
    const sh = shared; if (!sh || !byId(id)) return;
    $("#sheetHost").innerHTML = "";
    const m = imgs[id] || (imgs[id] = {});
    let n = Math.max(0, ...Object.keys(m).map(Number));
    const toks = sh.files.map(f => { m[++n] = f.path; return (f.img ? "[Bild " : "[Datei ") + n + "]"; });
    store.set("imgs", imgs);
    const parts = [sh.title && !(sh.text || "").includes(sh.title) ? sh.title : "", sh.text, sh.url && !(sh.text || "").includes(sh.url) ? sh.url : ""].filter(Boolean);
    const add = [parts.join("\n"), toks.join(" ")].filter(Boolean).join(" ");
    drafts[id] = ((drafts[id] || "").replace(/\s*$/, drafts[id] ? " " : "") + add + " ");
    store.set("drafts", drafts);
    shared = null;
    openAgent(id);
    setTimeout(() => { const ta = $("#msg"); if (ta) { ta.value = drafts[id]; autoGrow(ta); ta.focus(); } }, 50);
  }
  // Platzhalter sofort und in Reihenfolge, die Uploads laufen parallel dahinter
  const attachAll = fs => Promise.all(fs.map(attach));
  $("#photoInput").addEventListener("change", e => {
    const fs = [...(e.target.files || [])]; e.target.value = "";
    attachAll(fs);
  });
  // Bild oder Datei aus der Zwischenablage (Strg+V) oder per Ziehen ins Eingabefeld: hochladen und den Pfad einfügen
  const pastedFiles = dt => {
    if (!dt) return [];
    const fromItems = [...(dt.items || [])].filter(i => i.kind === "file").map(i => i.getAsFile()).filter(Boolean);
    return fromItems.length ? fromItems : [...(dt.files || [])];
  };
  document.addEventListener("paste", e => {
    if (e.target.id !== "msg" || !state.agent) return;
    const fs = pastedFiles(e.clipboardData);
    if (!fs.length) return;
    e.preventDefault();
    attachAll(fs);
  });
  document.addEventListener("dragover", e => { if (e.target.id === "msg") e.preventDefault(); });
  document.addEventListener("drop", e => {
    if (e.target.id !== "msg" || !state.agent) return;
    const fs = pastedFiles(e.dataTransfer);
    if (!fs.length) return;
    e.preventDefault();
    attachAll(fs);
  });
  // Platzhalter sofort einsetzen und ins Eingabefeld springen (am Handy öffnet sich die Tastatur nur direkt nach dem Antippen), Upload läuft dahinter
  // Bilder, die der Agent lesen kann, als Bild (Vorschau im Verlauf), alles andere als Datei mit Originalnamen
  const IMG_TYPE = /^image\/(png|jpeg|gif|webp|heic|heif)$/;
  function attach(f) {
    if (!f || !state.agent) return Promise.resolve();
    const img = IMG_TYPE.test(f.type || "");
    const key = state.agent, m = imgs[key] || (imgs[key] = {});
    const n = Math.max(0, ...Object.keys(m).map(Number)) + 1, tok = (img ? "[Bild " : "[Datei ") + n + "]";
    m[n] = "";
    const ta = $("#msg");
    if (ta) {
      ta.value = (ta.value ? ta.value.replace(/\s*$/, " ") : "") + tok + " "; autoGrow(ta);
      drafts[key] = ta.value; store.set("drafts", drafts);
      ta.focus(); try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch {}
    }
    const form = new FormData();
    if (img) form.append("image", f, f.name || "bild." + (f.type.split("/")[1] || "png"));
    else form.append("file", f, f.name || "datei");
    toast(img ? "Lade Bild hoch …" : "Lade " + (f.name || "Datei") + " hoch …");
    const job = API.upload("/api/agents/" + enc(key) + (img ? "/image" : "/file"), form).then(r => {
      m[n] = r.path; store.set("imgs", imgs);
      toast(img ? "Bild angehängt" : "Datei angehängt");
    }, err => {
      delete m[n]; store.set("imgs", imgs);
      const drop = v => v.replace(tok + " ", "").replace(tok, "");
      const t = $("#msg");
      if (t && state.agent === key) { t.value = drop(t.value); autoGrow(t); drafts[key] = t.value; }
      else if (drafts[key]) drafts[key] = drop(drafts[key]);
      store.set("drafts", drafts);
      toast(err.message);
    }).finally(() => { uploading[key] = (uploading[key] || []).filter(x => x !== job); });
    (uploading[key] || (uploading[key] = [])).push(job);
    return job;
  }
  // Zurück in die App mit offenem Chat: der gilt jetzt als gesehen
  // Zurück aus dem Hintergrund: offenen Chat nachladen, im Hintergrund kamen evtl. keine Nachrichten an
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && state.agent) { renderAll(); loadFeed(state.agent); } });
  addEventListener("resize", () => {
    if (isDesk()) app.dataset.mview = "main";
    else if (isListTab(state.tab)) app.dataset.mview = state.agent || state.shell ? "main" : "list";
    renderAll();
  });

  // Live-Daten
  function refreshState() { API.get("/api/state").then(onState).catch(() => {}); }
  // Anheften läuft noch beim Server: ein älterer Stand dazwischen soll den Knopf nicht kurz zurückschalten
  const pinPending = {};
  // Zähler am App-Symbol: so viele Agents warten auf dich (nur wo der Browser das kann)
  function appBadge() {
    const n = S.agents.filter(a => a.status === "blocked").length;
    try {
      if (n && navigator.setAppBadge) navigator.setAppBadge(n).catch(() => {});
      else if (!n && navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {});
    } catch (_) {}
  }
  function onState(next) {
    const prev = S;
    for (const k in pinPending) {
      const a = k[0] === "a" ? (next.agents || []).find(x => x.id === k.slice(1)) : (next.sleeping || []).find(x => x.sessionId === k.slice(1));
      if (a) a.pinned = pinPending[k];
    }
    S = next; loaded = true;
    pruneReviews(next);
    appBadge();
    if (prev.agents.length) autoSpeak(prev);
    noteDialogs();
    // Ein Agent ist weg: Ansicht schließen
    if (state.agent && !byId(state.agent) && prev.agents.some(a => a.id === state.agent)) { if (!isDesk()) app.dataset.mview = "list"; state.agent = null; }
    // Tipp im offenen Agent neu aufgetaucht oder verschwunden: Karte nachladen
    if (state.agent) { const o = prev.agents.find(a => a.id === state.agent), n = byId(state.agent); if (n && (o ? o.tip && o.tip.line : null) !== (n.tip ? n.tip.line : null)) loadFeed(state.agent); }
    if ((state.tab === "browser" && !S.browser) || (state.tab === "jobs" && !hasJobs())) { setTab(state.list); return; }
    renderConn(); renderList(); renderBrowser();
    const a = byId(state.agent);
    const pa = prev.agents.find(x => x.id === state.agent);
    const keyOf = x => x ? JSON.stringify([x.status, x.ctx, x.mode, x.model, x.effort, x.plan, x.subs, x.queue, x.title, x.dialog && x.dialog.hash, x.dialog && x.dialog.checked, x.dialog && x.dialog.options]) : "";
    if (state.tab === "agents" || state.tab === "projects") {
      if (!a || keyOf(a) !== keyOf(pa) || (state.shell && !shellById(state.shell))) renderMain();
    }
    if (a && pa && a.status !== pa.status) loadFeed(a.id);
    prAlive();
  }
  function onMessage(m) {
    if (m.type === "state") { onState(m.data); if (window.HerdrTalk) window.HerdrTalk.onState(m.data); }
    else if (m.type === "update") setUpd(m.data);
    else if (m.type === "jobs") { if (window.HerdrJobs) window.HerdrJobs.load(); }
    else if (m.type === "feed") { if (m.pane === state.agent) { loadFeed(m.pane); if (state.view === "changes") loadChanges(m.pane); } else delete feeds[m.pane]; }
    else if (m.type === "activity") {
      activity.unshift(m.entry); renderSide(); if (state.tab === "activity" && state.actView !== "costs") renderMain();
      if (m.entry.s === "done" || m.entry.s === "blocked") { clearTimeout(briefT); briefT = setTimeout(loadBrief, 3000); }
      if ((m.entry.s === "blocked" || m.entry.s === "done") && document.visibilityState === "visible" && m.entry.pane !== state.agent) {
        banner(T(m.entry.s === "blocked" ? "{projekt} wartet auf dich" : "{projekt} ist fertig", { projekt: m.entry.project }), m.entry.d, m.entry.pane);
      }
    }
  }
  // Nach einer Trennung fehlen die feed- und activity-Nachrichten dazwischen: offenen Chat und Zeitleiste neu holen
  let wsSeen = false;
  API.connect(onMessage, online => {
    wsOnline = online; renderConn();
    if (!online) return;
    loadUpd();
    if (wsSeen) { if (state.agent) loadFeed(state.agent); loadActivity(); }
    wsSeen = true;
  });
  API.get("/api/settings").then(s => { settings = s; showName(s.name); syncAppIcon(); const g = $("#trustGroup"); if (g) g.innerHTML = trustSetHTML(); }).catch(() => {});
  loadActivity();
  loadBrief();
  loadShare();
  // Für jobs.js und talk.js: was sie von der App brauchen
  // Name und Abo der Hintergrund-KI (Aufträge, Live-Gespräch): Claude, Codex oder eigene API
  const aiName = () => ({ claude: "Claude", codex: "Codex" })[aiProv()] || "die KI";
  const aiPlan = () => ({ claude: "dein Claude-Abo", codex: "dein ChatGPT-Abo", opencode: "deine lokale KI", openai: "deine eigene API" })[aiProv()] || "deine Hintergrund-KI";
  window.HerdrUI = { API, esc, modal: openModal, focusSel, voice: () => ("speechSynthesis" in window ? appVoice() : null), features: feat, toast, mdText, usd, aiName, aiPlan, aiProv, loadModels, catOf, areaPick, normPick, pickOf, pickFields, engModelName, optSelect, optPick, KIND_CHIP, rerender: () => { if (state.tab === "jobs") renderMain(); }, agent: id => byId(id), feedOf: id => feeds[id] };
  setInterval(() => { if (document.visibilityState === "visible") loadBrief(); }, 5 * 60_000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") loadBrief(); });
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
    navigator.serviceWorker.addEventListener("message", e => { if (e.data && e.data.type === "open" && e.data.pane) openAgent(e.data.pane); });
  }
  // App-Kurzbefehle (lange auf das App-Symbol drücken): #waiting zeigt nur wartende Agents, #new öffnet "Neuer Agent".
  // Beim Start und, falls die App schon offen war, beim Wechsel des Hashes.
  function shortcutHash() {
    if (location.hash !== "#waiting" && location.hash !== "#new") return;
    const sc = location.hash.slice(1);
    setHash(location.pathname);
    const ws = setInterval(() => {
      if (!loaded) return;
      clearInterval(ws);
      if (sc === "new") { openSheet(); return; }
      if (state.agent && !isDesk()) goBack();
      state.filter = "blocked"; if (state.tab !== "agents") setTab("agents"); else renderList();
    }, 100);
    setTimeout(() => clearInterval(ws), 10000);
  }
  shortcutHash();
  window.addEventListener("hashchange", shortcutHash);
  // Direkt-Link auf den Browser: #browser
  if (location.hash === "#browser") { const wb = setInterval(() => { if (loaded) { clearInterval(wb); openBrowser(); } }, 200); setTimeout(() => clearInterval(wb), 10000); }
  // Direkt-Link aus der Push-Nachricht: #agent-w8-p3
  const hm = location.hash.match(/^#agent-(.+)$/);
  if (hm) {
    const pane = hm[1].replace(/^([^-]+)-/, "$1:");
    const wait = setInterval(() => { if (loaded) { clearInterval(wait); if (byId(pane)) openAgent(pane); } }, 200);
    setTimeout(() => clearInterval(wait), 10000);
  }
  // Aufgeklappte Erklärung beim Neuzeichnen offen lassen
  document.addEventListener("toggle", e => { const d = e.target; if (d && d.dataset && d.dataset.tipx) tipOpen[d.dataset.tipx] = d.open; }, true);
  document.addEventListener("change", e => {
    if (e.target?.dataset?.modelDefault) {
      const key = e.target.dataset.modelDefault, defs = { ...(settings.modelDefaults || {}) };
      if (e.target.value) defs[key] = splitPick(e.target.value); else delete defs[key];
      API.put("/api/settings", { ...settings, modelDefaults: defs }).then(s => { settings = s; toast("Gespeichert"); }, err => { toast(err.message); const el = $("#modelDefaultsGroup"); if (el) el.innerHTML = modelDefaultsHTML(); }); return;
    }
    if (e.target.id === "fModel") { e.target.blur(); saveFeat({ localModel: e.target.value }); return; }
    if (e.target && e.target.matches && e.target.matches("[data-optmodel]")) { store.set("opt", e.target.value ? splitPick(e.target.value) : null); return; }
    if (e.target && e.target.matches && e.target.matches("[data-talkpick]")) {
      if (!e.target.value) { const clear = Object.fromEntries(Object.keys(integ.tts.talkModels || {}).map(k => [k, ""])); saveTtsSet({ talkEngine: "", talkModel: "", talkModels: clear }).catch(err => toast(err.message)); return; }
      const p = splitPick(e.target.value); integ.tts.talkEngine = p.engine; integ.tts.talkModels = Object.assign({}, integ.tts.talkModels, { [p.engine]: p.model }); saveTtsSet({ talkEngine: p.engine, talkModels: { [p.engine]: p.model } }).catch(err => toast(err.message)); return;
    }
    if (e.target.id === "np") { const wb = $("#wtBox"); if (wb) wb.hidden = e.target.value === "__new__"; }
    if (e.target.id === "np") { $("#newProjectBox").classList.toggle("on", e.target.value === "__new__"); if (e.target.value === "__new__") $("#newProjectName").focus(); }
  });
  // Fenster (Neuer Agent, Einstellungen ...) nach unten wegwischen, wie der Strich oben andeutet
  (() => {
    let g = null;
    document.addEventListener("touchstart", e => {
      g = null;
      const sh = e.target.closest && e.target.closest(".sheet");
      if (!sh || e.touches.length !== 1 || e.target.closest("input, textarea, select")) return;
      // Nur vom Strich aus oder wenn das Fenster ganz oben steht, sonst scrollt man nur darin
      if (!e.target.closest(".grab, h2") && sh.scrollTop > 0) return;
      g = { sh, y: e.touches[0].clientY, x: e.touches[0].clientX, t0: Date.now(), dy: 0, on: false, off: false };
    }, { passive: true });
    document.addEventListener("touchmove", e => {
      if (!g || g.off) return;
      const dy = e.touches[0].clientY - g.y, dx = e.touches[0].clientX - g.x;
      if (!g.on) {
        if (Math.abs(dy) < 8 && Math.abs(dx) < 8) return;
        if (dy > 0 && dy > Math.abs(dx) && g.sh.scrollTop <= 0) { g.on = true; g.sh.style.transition = "none"; }
        else { g.off = true; return; }
      }
      e.preventDefault();
      g.dy = Math.max(0, dy);
      g.sh.style.transform = "translateY(" + g.dy + "px)";
    }, { passive: false });
    const end = () => {
      if (!g || !g.on) { g = null; return; }
      const { sh, dy, t0 } = g; g = null;
      const fast = dy > 40 && dy / Math.max(1, Date.now() - t0) > 0.5;
      sh.style.transition = "transform 0.2s ease-out";
      if (dy > Math.min(140, sh.getBoundingClientRect().height * 0.3) || fast) {
        sh.style.transform = "translateY(100%)";
        setTimeout(closeSheet, 200);
      } else {
        sh.style.transform = "translateY(0)";
        setTimeout(() => { sh.style.transition = ""; sh.style.transform = ""; }, 200);
      }
    };
    document.addEventListener("touchend", end, { passive: true });
    document.addEventListener("touchcancel", end, { passive: true });
  })();
  // Wischgeste zurück wie in anderen iOS-Apps: nach rechts ziehen, die Ansicht folgt dem Finger
  (() => {
    const NO = ".keys, .cfgrow, .tablewrap, .lightbox, .panelcard pre, .term, .diff pre, textarea, input, select, .sheet-wrap";
    let g = null;
    const target = () => {
      if (isDesk()) return null;
      if (app.dataset.mview === "main" && (state.agent || state.shell)) return { el: $("#p-main"), back: goBack };
      if (app.dataset.mview === "list" && state.list === "projects" && state.project) return { el: $("#p-list"), back: () => { state.project = null; renderList(); } };
      return null;
    };
    const reset = el => { el.style.transition = ""; el.style.transform = ""; el.style.boxShadow = ""; };
    document.addEventListener("touchstart", e => {
      g = null;
      if (e.touches.length !== 1 || (e.target.closest && e.target.closest(NO))) return;
      const t = target(); if (!t || !t.el) return;
      const p = e.touches[0];
      g = { ...t, x: p.clientX, y: p.clientY, t0: Date.now(), dx: 0, on: false, off: false };
    }, { passive: true });
    document.addEventListener("touchmove", e => {
      if (!g || g.off) return;
      const p = e.touches[0], dx = p.clientX - g.x, dy = p.clientY - g.y;
      if (!g.on) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        if (dx > 0 && dx > Math.abs(dy) * 1.5) { g.on = true; g.el.style.transition = "none"; g.el.style.boxShadow = "-8px 0 24px rgb(0 0 0 / 0.35)"; }
        else { g.off = true; return; }
      }
      e.preventDefault();
      g.dx = Math.max(0, dx);
      g.el.style.transform = "translateX(" + g.dx + "px)";
    }, { passive: false });
    const end = () => {
      if (!g || !g.on) { g = null; return; }
      const { el, back, dx, t0 } = g; g = null;
      const w = el.getBoundingClientRect().width || innerWidth;
      const fast = dx > 50 && dx / Math.max(1, Date.now() - t0) > 0.5;
      el.style.transition = "transform 0.2s ease-out";
      if (dx > w * 0.33 || fast) {
        el.style.transform = "translateX(" + w + "px)";
        setTimeout(() => { reset(el); back(); }, 200);
      } else {
        el.style.transform = "translateX(0)";
        setTimeout(() => reset(el), 200);
      }
    };
    document.addEventListener("touchend", end, { passive: true });
    document.addEventListener("touchcancel", end, { passive: true });
  })();
  if (isDesk()) app.dataset.mview = "main";
  markTabs(); renderAll(); pollScreen();
})();
// iOS schiebt die Seite beim Öffnen der Tastatur nach oben und lässt sie dort stehen: immer zurück auf 0
(() => {
  const typing = () => { const a = document.activeElement; return !!a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName); };
  const reset = () => { if (typing()) return; if (window.scrollY || document.documentElement.scrollTop || document.body.scrollTop) { window.scrollTo(0, 0); document.documentElement.scrollTop = 0; document.body.scrollTop = 0; } };
  window.addEventListener("scroll", reset, { passive: true });
  document.addEventListener("focusout", () => setTimeout(reset, 50));
  if (window.visualViewport) window.visualViewport.addEventListener("resize", () => setTimeout(reset, 50));
})();
