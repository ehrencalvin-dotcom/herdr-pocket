// Aufträge: geplante Läufe (Cron) anlegen, ansehen, sofort starten. Jeder Auftrag wählt seinen Agent (Claude, Codex, opencode)
// mit Modell und Effort aus dem gemeinsamen Modellkatalog. Nutzt window.HerdrUI aus app.js.
(function () {
  const U = () => window.HerdrUI;
  const F = () => (U() && U().features ? U().features() : { telegram: true, mail: true });
  const $ = s => document.querySelector(s);
  let data = null, loading = false;
  // Kurznamen der Wochentage aus der Sprache der App (2. Januar 2023 war ein Montag)
  const DAYS = () => [1, 2, 3, 4, 5, 6, 0].map(d => [d, new Date(2023, 0, 1 + (d || 7)).toLocaleDateString(I18N.locale(), { weekday: "short" }).replace(/\.$/, "")]);
  // Agents, die Aufträge ausführen können (wie JOB_ENGINES im Server), soweit eingerichtet
  const ENGINES = ["claude", "codex", "opencode"];
  const engines = () => ENGINES.filter(k => (F().kinds || ["claude"]).includes(k));
  const defEngine = () => { const p = U().areaPick("job", { engines: engines() })?.engine || U().aiProv(); return engines().includes(p) ? p : engines()[0] || "claude"; };
  const engName = k => (U().KIND_CHIP || {})[k] || k;

  function load() {
    if (loading) return; loading = true;
    U().API.get("/api/jobs").then(d => { data = d; U().rerender(); }, e => U().toast(e.message)).finally(() => { loading = false; });
  }
  const when = ts => {
    if (!ts) return "";
    const d = new Date(ts), now = new Date(), tm = d.toLocaleTimeString(I18N.locale(), { hour: "2-digit", minute: "2-digit" });
    const day = new Date(d).setHours(0, 0, 0, 0), today = new Date(now).setHours(0, 0, 0, 0);
    if (day === today) return I18N.t("heute {zeit}", { zeit: tm });
    if (day === today + 86400_000) return I18N.t("morgen {zeit}", { zeit: tm });
    if (day === today - 86400_000) return I18N.t("gestern {zeit}", { zeit: tm });
    return d.toLocaleDateString(I18N.locale(), { weekday: "short", day: "numeric", month: "numeric" }) + " " + tm;
  };
  const dur = ms => ms < 60_000 ? I18N.t("{n} s", { n: Math.round(ms / 1000) }) : I18N.t("{n} min", { n: Math.round(ms / 60_000) });
  const home = p => String(p || "").replace(/^\/home\/[^/]+/, "~");

  function card(j) {
    const esc = U().esc;
    const last = j.last;
    const state = j.running ? '<span class="jstate run" data-noi18n>' + esc(I18N.t("läuft seit {zeit}", { zeit: new Date(j.running).toLocaleTimeString(I18N.locale(), { hour: "2-digit", minute: "2-digit" }) })) + '</span>'
      : last ? '<span class="jstate ' + (last.ok ? "ok" : "err") + '" data-noi18n>' + esc((last.ok ? "✓" : "⚠") + " " + when(last.at) + " · " + dur(last.ms) + (last.cost ? " · " + U().usd(last.cost) : "") + (last.silent ? " · " + I18N.t("still") : "")) + '</span>' : '<span class="jstate">noch nie gelaufen</span>';
    const tg = j.tgChat && data.tgGroups ? (data.tgGroups.find(g => g.id === j.tgChat) || {}).title || j.tgChat : "";
    const to = [j.telegram ? "Telegram" + (tg ? " (" + tg + ")" : "") : "", j.email ? I18N.t("Mail an {an}", { an: j.email }) : ""].filter(Boolean).join(", ");
    return '<div class="jcard' + (j.enabled ? "" : " off") + '">' +
      '<div class="jtop"><div class="jname"><b data-noi18n>' + esc(j.name) + '</b><small>' + esc(I18N.tr(j.when)) + '<span data-noi18n>' + esc(j.enabled && j.next ? " · " + I18N.t("nächster Lauf {wann}", { wann: when(j.next) }) : j.enabled ? "" : " · " + I18N.t("pausiert")) + '</span></small></div>' +
        '<button type="button" class="switch" role="switch" aria-checked="' + !!j.enabled + '" data-job-toggle="' + esc(j.id) + '" title="' + (j.enabled ? "Pausieren" : "Aktivieren") + '"></button></div>' +
      '<div class="jmeta"><span data-noi18n>' + esc(home(j.cwd)) + '</span> · ' + esc(engName(j.engine || "claude")) + ' · ' + (j.model ? '<span data-noi18n>' + esc(U().engModelName(j.engine || "claude", j.model)) + '</span>' : '<span>Standardmodell</span>') + (j.effort ? ' · ' + esc(j.effort) : "") + (to ? ' · <span data-noi18n>' + esc(to) + '</span>' : "") + '</div>' +
      '<div class="jprompt" data-noi18n>' + esc(j.prompt.length > 160 ? j.prompt.slice(0, 160) + " …" : j.prompt) + '</div>' +
      '<div class="jfoot">' + state + '</div>' +
      (last && last.text && !j.running ? '<button type="button" class="jlast" data-job-runs="' + esc(j.id) + '" data-noi18n>' + esc((last.silent ? I18N.t("Nichts zugestellt:") + " " : "") + last.text.replace(/\s+/g, " ").slice(0, 200)) + '</button>' : "") +
      '<div class="btnrow"><button type="button" class="btn" data-job-run="' + esc(j.id) + '"' + (j.running ? " disabled" : "") + '>Jetzt ausführen</button><button type="button" class="btn" data-job-runs="' + esc(j.id) + '">Verlauf</button><button type="button" class="btn" data-job-edit="' + esc(j.id) + '">Bearbeiten</button><button type="button" class="btn" data-job-copy="' + esc(j.id) + '">Kopieren</button><button type="button" class="btn danger" data-job-del="' + esc(j.id) + '">Löschen</button></div>' +
    '</div>';
  }

  function html() {
    const esc = U().esc;
    if (!data) { load(); }
    const head = '<div class="topbar gutter"><div class="brand"><b style="font-size:20px">Aufträge</b><span>geplant</span></div><button type="button" class="btn primary" data-job-new>+ Neu</button></div>';
    if (!data) return head + '<div class="scroll gutter"><div class="empty">Lade …</div></div>';
    const list = data.jobs.length ? data.jobs.map(card).join("") :
      '<div class="jempty"><b>Noch keine Aufträge</b><p>Ein Auftrag lässt einen Agent zu festen Zeiten etwas erledigen, zum Beispiel jeden Morgen die Mails sichten und dir per Telegram eine Zusammenfassung schicken, oder jeden Sonntag ein Projekt aufräumen.</p><button type="button" class="btn primary" data-job-new>Ersten Auftrag anlegen</button></div>';
    return head + '<div class="scroll gutter"><div class="jobs">' + list + '</div>' +
      '<p class="hint jhint">Aufträge laufen ohne Rückfragen mit vollen Rechten in ihrem Ordner, mit dem Agent und Modell, die du beim Auftrag wählst. Die Zeiten gelten für den Server (herdr). Nach einem Lauf kommt eine Push-Nachricht.</p></div>';
  }

  // ---------- Bearbeiten ----------
  let ed = null;
  function cronOf(e) {
    const [h, m] = (e.time || "07:00").split(":").map(Number);
    if (e.kind === "daily") return m + " " + h + " * * *";
    if (e.kind === "weekdays") return m + " " + h + " * * 1-5";
    if (e.kind === "weekly") return m + " " + h + " * * " + (e.days.length ? [...e.days].sort().join(",") : "1");
    if (e.kind === "hourly") return (e.minute || 0) + " * * * *";
    return e.cron;
  }
  function fromCron(c) {
    const f = String(c || "").trim().split(/\s+/);
    const base = { kind: "custom", time: "07:00", days: [1], minute: 0, cron: c || "0 7 * * *" };
    if (f.length !== 5 || f[3] !== "*" || f[2] !== "*") return base;
    if (/^\d+$/.test(f[0]) && f[1] === "*" && f[4] === "*") return { ...base, kind: "hourly", minute: +f[0] };
    if (!/^\d+$/.test(f[0]) || !/^\d+$/.test(f[1])) return base;
    const time = String(f[1]).padStart(2, "0") + ":" + String(f[0]).padStart(2, "0");
    if (f[4] === "*") return { ...base, kind: "daily", time };
    if (f[4] === "1-5") return { ...base, kind: "weekdays", time };
    if (/^[0-6](,[0-6])*$/.test(f[4])) return { ...base, kind: "weekly", time, days: f[4].split(",").map(Number) };
    return base;
  }
  // copy: Felder des Auftrags übernehmen, aber als neuer Auftrag speichern
  async function openEditor(id, copy) {
    const j = id && data ? data.jobs.find(x => x.id === id) : null;
    let pr = { root: "", projects: [] };
    try { pr = await U().API.get("/api/projects"); } catch (_) {}
    await U().loadModels(true);
    ed = j ? { id: copy ? null : j.id, copy: !!copy, name: copy ? j.name + " (Kopie)" : j.name, cwd: j.cwd, prompt: j.prompt, engine: j.engine || "claude", model: j.model, effort: j.effort, telegram: j.telegram, tgChat: j.tgChat || "", email: j.email, enabled: j.enabled, ...fromCron(j.cron) }
      : { id: null, name: "", cwd: "", prompt: "", engine: defEngine(), model: "", effort: "", telegram: !!(data && data.telegram), tgChat: "", email: "", enabled: true, kind: "daily", time: "07:00", days: [1], minute: 0, cron: "0 7 * * *" };
    if (ed.model) Object.assign(ed, U().normPick(ed.engine, ed));
    ed.projects = pr.projects; ed.root = pr.root; ed.optBusy = false; ed.promptBefore = null;
    paintEditor();
  }
  function readForm() {
    const v = id => { const e = $("#" + id); return e ? e.value : undefined; };
    if (!ed) return;
    for (const [k, id] of [["name", "jName"], ["prompt", "jPrompt"], ["email", "jEmail"], ["time", "jTime"], ["cron", "jCron"], ["tgChat", "jTgChat"]]) { const x = v(id); if (x !== undefined) ed[k] = x; }
    const p = v("jProj"), c = v("jCwd");
    if (p !== undefined) ed.cwd = p === "__other__" ? (c || "") : p;
    const mi = v("jMin"); if (mi !== undefined) ed.minute = Math.max(0, Math.min(59, Number(mi) || 0));
  }
  // Gruppe für Nachrichten dieses Auftrags: die Kurzfassung der App und alles, was der Auftrag selbst schickt (HERDR_TELEGRAM_CHAT)
  function tgSelect(e, esc) {
    const groups = (data && data.tgGroups) || [];
    if (!groups.length) return "";
    const name = g => g ? (g.title || g.id) : "";
    const def = groups.find(g => g.id === data.tgDefault);
    const known = !e.tgChat || groups.some(g => g.id === e.tgChat);
    return '<div class="field jtgchat"><label for="jTgChat">Telegram-Gruppe</label><select id="jTgChat">' +
      '<option value=""' + (e.tgChat ? "" : " selected") + '>Standard' + (def ? " (" + esc(name(def)) + ")" : "") + '</option>' +
      groups.filter(g => g.id !== data.tgDefault).map(g => '<option value="' + esc(g.id) + '"' + (e.tgChat === g.id ? " selected" : "") + '>' + esc(name(g)) + '</option>').join("") +
      (known ? "" : '<option value="' + esc(e.tgChat) + '" selected>' + esc(e.tgChat) + ' (nicht mehr in den Einstellungen)</option>') +
      '</select></div>';
  }
  function paintEditor() {
    const esc = U().esc, e = ed;
    const root = e.root;
    if (!e.cwd && e.projects.length) e.cwd = root + "/" + e.projects[0];
    const inList = e.projects.some(p => e.cwd === root + "/" + p);
    const chip = (attr, val, label, on) => '<button type="button" ' + attr + '="' + val + '" aria-pressed="' + !!on + '">' + label + '</button>';
    const sched = e.kind === "hourly" ? '<div class="field"><label for="jMin">Zur Minute</label><input id="jMin" type="number" min="0" max="59" value="' + e.minute + '"></div>'
      : e.kind === "custom" ? '<div class="field"><label for="jCron">Cron-Ausdruck</label><input id="jCron" value="' + esc(e.cron) + '" autocapitalize="off" spellcheck="false" placeholder="Minute Stunde Tag Monat Wochentag, z. B. 30 6 * * 1-5"></div>'
      : '<div class="field"><label for="jTime">Uhrzeit</label><input id="jTime" type="time" value="' + esc(e.time) + '"></div>' +
        (e.kind === "weekly" ? '<div class="chips">' + DAYS().map(([d, l]) => chip("data-jday", d, l, e.days.includes(d))).join("") + '</div>' : "");
    const html = '<div class="sheet-wrap" data-close><div class="sheet gutter jedit" role="dialog" aria-label="Auftrag"><div class="grab"></div><h2>' + (e.id ? "Auftrag bearbeiten" : e.copy ? "Auftrag kopieren" : "Neuer Auftrag") + '</h2>' +
      '<div class="field"><label for="jName">Name</label><input id="jName" value="' + esc(e.name) + '" placeholder="z. B. Morgen-Briefing"></div>' +
      '<div class="field"><label for="jPrompt">Aufgabe</label><textarea id="jPrompt" rows="5"' + (e.optBusy ? " readonly" : "") + ' placeholder="Was soll ' + esc(engName(e.engine)) + ' tun? Zum Beispiel: Sieh meine ungelesenen Mails von heute durch und fasse das Wichtige zusammen.">' + esc(e.prompt) + '</textarea>' +
        '<div class="jopt">' + U().optSelect("jOptModel", e.optBusy) +
        '<button type="button" class="btn" data-jopt' + (e.optBusy ? " disabled" : "") + '>' + (e.optBusy ? "Verbessere …" : "✨ Mit KI verbessern") + '</button>' +
        (e.promptBefore !== null && !e.optBusy ? '<button type="button" class="btn ghost" data-jopt-undo>Rückgängig</button>' : "") + '</div></div>' +
      '<div class="field"><label for="jProj">Ordner</label><select id="jProj">' + e.projects.map(p => { const full = root + "/" + p; return '<option value="' + esc(full) + '"' + (e.cwd === full ? " selected" : "") + '>' + esc(p) + '</option>'; }).join("") +
        '<option value="__other__"' + (e.cwd && !inList ? " selected" : "") + '>Anderer Ordner …</option></select>' +
        '<input id="jCwd" class="jcwd" value="' + esc(inList ? "" : e.cwd) + '" placeholder="/home/…" autocapitalize="off" spellcheck="false"' + (e.cwd && !inList ? "" : " hidden") + '></div>' +
      '<div class="field" role="group" aria-labelledby="jWhenL"><label id="jWhenL">Wann</label><div class="chips">' + [["daily", "Täglich"], ["weekdays", "Werktags"], ["weekly", "Wöchentlich"], ["hourly", "Stündlich"], ["custom", "Eigener Zeitplan"]].map(([k, l]) => chip("data-jkind", k, l, e.kind === k)).join("") + '</div></div>' +
      sched +
      (engines().length > 1 ? '<div class="field" role="group" aria-labelledby="jAgentL"><label id="jAgentL">Agent</label><div class="chips">' + engines().map(k => chip("data-jengine", k, esc(engName(k)), e.engine === k)).join("") + '</div></div>' : "") +
      U().pickFields("job", e.engine, e) +
      '<div class="field" role="group" aria-labelledby="jToL"><label id="jToL">Ergebnis schicken an</label>' +
        // Telegram und Mail nur, wenn eingerichtet (features vom Server); Push geht immer
        (F().telegram ? '<div class="row jrow"><div class="lbl">Telegram<small>' + (data && data.telegram ? "Kurzfassung als Nachricht" : "Erst in den Einstellungen einrichten") + '</small></div><button type="button" class="switch" role="switch" aria-checked="' + !!e.telegram + '" aria-label="Telegram" data-jtg></button></div>' +
        tgSelect(e, esc) : "") +
        (F().mail ? '<input id="jEmail" type="text" inputmode="email" value="' + esc(e.email) + '" placeholder="E-Mail-Adressen (optional, mehrere mit Komma trennen)" autocapitalize="off" spellcheck="false">' : "") +
        (!F().telegram && !F().mail ? '<div class="hint">Das Ergebnis kommt als Push-Nachricht.</div>' : "") + '</div>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-jsave style="flex:1"' + (e.saving ? " disabled" : "") + '>' + (e.saving ? "Speichere …" : "Speichern") + '</button>' + (e.id ? '<button type="button" class="btn danger" data-jdel>Löschen</button>' : "") + '<button type="button" class="btn" data-close-btn>Abbrechen</button></div></div></div>';
    // Offenes Sheet: nur den Inhalt tauschen, Scrollstand und Fokus bleiben (kein Sprung nach oben bei jedem Tipp)
    const old = document.querySelector("#sheetHost .sheet.jedit");
    if (!old) { $("#sheetHost").innerHTML = html; return; }
    const tpl = document.createElement("div"); tpl.innerHTML = html;
    const top = old.scrollTop, ae = document.activeElement, sel = old.contains(ae) && U().focusSel ? U().focusSel(ae) : null;
    old.innerHTML = tpl.querySelector(".sheet").innerHTML;
    old.scrollTop = top;
    if (sel && !old.contains(document.activeElement)) { const n = old.querySelector(sel); if (n) try { n.focus({ preventScroll: true }); } catch (_) {} }
  }
  // Aufgabe von der Hintergrund-KI überarbeiten lassen; das Ergebnis ersetzt den Text, "Rückgängig" holt den alten zurück
  function optimize() {
    readForm();
    const e = ed;
    if (!e || e.optBusy) return;
    if (!e.prompt.trim()) { U().toast("Erst eine Aufgabe eintragen"); return; }
    e.optBusy = true; paintEditor();
    U().API.post("/api/jobs/optimize", { name: e.name, prompt: e.prompt, cwd: e.cwd, email: e.email, telegram: e.telegram, optEngine: U().optPick().engine, optModel: U().optPick().model })
      .then(r => { if (ed !== e) return; readForm(); e.promptBefore = e.prompt; e.prompt = r.prompt; }, err => U().toast(err.message))
      .finally(() => { if (ed !== e) return; e.optBusy = false; paintEditor(); });
  }
  let delArmed = 0;
  // Löschen braucht einen zweiten Tipp innerhalb von 4 s
  function del(t, id, done) {
    if (Date.now() - delArmed > 4000 || t.dataset.armed !== "1") {
      delArmed = Date.now(); t.dataset.armed = "1"; const was = t.textContent; t.textContent = "Wirklich löschen?";
      setTimeout(() => { if (t.isConnected && t.dataset.armed === "1") { t.dataset.armed = ""; t.textContent = was; } }, 4000);
      return;
    }
    U().API.del("/api/jobs/" + encodeURIComponent(id)).then(() => { done(); U().toast("Gelöscht"); load(); }, e => U().toast(e.message));
  }
  function save() {
    if (!ed || ed.saving) return;
    readForm();
    const e = ed, p = U().pickOf(e.engine, e), body = { name: e.name, cwd: e.cwd, prompt: e.prompt, engine: e.engine, model: p.model || "", effort: p.effort || "", telegram: e.telegram, tgChat: e.tgChat || "", email: e.email, enabled: e.enabled, cron: cronOf(e) };
    const req = e.id ? U().API.put("/api/jobs/" + encodeURIComponent(e.id), body) : U().API.post("/api/jobs", body);
    // Doppeltipp legt keinen zweiten Auftrag an
    e.saving = true; paintEditor();
    req.then(() => { if (ed === e) { $("#sheetHost").innerHTML = ""; ed = null; } U().toast("Gespeichert"); load(); },
      err => { U().toast(err.message); if (ed === e) { e.saving = false; paintEditor(); } });
  }

  function runsSheet(id) {
    const j = data && data.jobs.find(x => x.id === id); if (!j) return;
    const esc = U().esc;
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter" role="dialog" aria-label="Verlauf"><div class="grab"></div><h2>' + esc(j.name) + '</h2><div class="hint">Letzte Läufe</div><div id="jruns">Lade …</div><div class="btnrow"><button type="button" class="btn primary" data-close-btn style="flex:1">Fertig</button></div></div></div>';
    U().API.get("/api/jobs/" + encodeURIComponent(id) + "/runs").then(r => {
      const el = $("#jruns"); if (!el) return;
      const runs = Array.isArray(r && r.runs) ? r.runs : [];
      el.innerHTML = runs.length ? runs.map((x, i) => '<details class="jrun"' + (i === 0 ? " open" : "") + '><summary><span class="jstate ' + (x.ok ? "ok" : "err") + '">' + (x.ok ? "✓" : "⚠") + '</span> <span data-noi18n>' + esc(when(x.at) + " · " + dur(x.ms) + (x.cost ? " · " + U().usd(x.cost) : "") + (x.manual ? " · " + I18N.t("von Hand") : "") + (x.silent ? " · " + I18N.t("still") : "") + (Array.isArray(x.delivered) && x.delivered.length ? " · " + x.delivered.map(I18N.tr).join(", ") : "")) + '</span></summary>' +
        (x.error ? '<div class="jerr" data-noi18n>' + esc(x.error) + '</div>' : "") + '<div class="msg-text">' + (x.silent ? '<span class="muted">' + esc(I18N.t("Nichts zu melden, nichts zugestellt") + (x.text ? ": " + x.text : "")) + '</span>' : x.text ? U().mdText(x.text) : '<span data-i18n>Keine Ausgabe</span>') + '</div></details>').join("") : '<div class="hint">Noch kein Lauf.</div>';
    }, e => U().toast(e.message));
  }

  function click(t) {
    const d = t.dataset;
    if (t.hasAttribute("data-job-new")) { openEditor(null); return true; }
    if (d.jobEdit) { openEditor(d.jobEdit); return true; }
    if (d.jobCopy) { openEditor(d.jobCopy, true); return true; }
    if (d.jobDel) { del(t, d.jobDel, () => {}); return true; }
    if (d.jobRuns) { runsSheet(d.jobRuns); return true; }
    if (d.jobRun) { t.disabled = true; U().API.post("/api/jobs/" + encodeURIComponent(d.jobRun) + "/run").then(() => { U().toast("Gestartet, das Ergebnis kommt per Push"); load(); }, e => { U().toast(e.message); t.disabled = false; }); return true; }
    if (d.jobToggle) {
      const j = data.jobs.find(x => x.id === d.jobToggle); if (!j) return true;
      U().API.put("/api/jobs/" + encodeURIComponent(j.id), { enabled: !j.enabled }).then(load, e => U().toast(e.message)); return true;
    }
    if (!ed) return false;
    if (d.jkind) { readForm(); ed.kind = d.jkind; paintEditor(); return true; }
    if (d.jday) { readForm(); const n = Number(d.jday); ed.days = ed.days.includes(n) ? ed.days.filter(x => x !== n) : [...ed.days, n]; paintEditor(); return true; }
    if (d.jengine) { readForm(); if (ed.engine !== d.jengine) Object.assign(ed, { engine: d.jengine, model: "", effort: "" }); paintEditor(); return true; }
    if (d.pick === "job") { readForm(); if (d.k === "model" && !d.val) Object.assign(ed, { model: "", effort: "" }); else if (d.k === "effort" && !ed.model) ed.effort = d.val; else Object.assign(ed, U().normPick(ed.engine, Object.assign({ model: ed.model, effort: ed.effort }, { [d.k]: d.val }))); paintEditor(); return true; }
    if (t.hasAttribute("data-jtg")) { readForm(); ed.telegram = !ed.telegram; paintEditor(); return true; }
    if (t.hasAttribute("data-jsave")) { save(); return true; }
    if (t.hasAttribute("data-jopt")) { optimize(); return true; }
    if (t.hasAttribute("data-jopt-undo")) { readForm(); ed.prompt = ed.promptBefore; ed.promptBefore = null; paintEditor(); return true; }
    if (t.hasAttribute("data-jdel")) { del(t, ed.id, () => { $("#sheetHost").innerHTML = ""; ed = null; }); return true; }
    return false;
  }
  document.addEventListener("change", e => {
    if (e.target && e.target.id === "jProj") { const c = $("#jCwd"); if (c) { c.hidden = e.target.value !== "__other__"; if (!c.hidden) c.focus(); } }
  });

  window.HerdrJobs = { html, load, click };
})();
