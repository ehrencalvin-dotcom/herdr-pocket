// Einrichtungsassistent: erscheint beim ersten Besuch, solange ein gewähltes Konto (Claude, Codex, GitHub) fehlt.
// Schritt für Schritt: Willkommen, je Konto eine Anmeldung über die CLI auf dem Server, im Docker-Betrieb der Browser
// für die Agents (die App lädt Chrome und startet ihn), Abschluss mit Übersicht.
// Der Server merkt sich „fertig“ (auch nach „Später“), in den Einstellungen lässt er sich wieder öffnen.
(function () {
  const api = window.HerdrApi;
  const POLL = () => window.HERDR_SETUP_POLL || 1500;
  const ACTIVE = ["starting", "waiting", "verifying"];
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const ICON = {
    claude: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.5l1.6 6.2 5.1-3.9-3.2 5.6 6.4.4-6 2.3 4.7 4.4-6.2-1.8.9 6.3L12 16.7l-3.3 5.3.9-6.3-6.2 1.8 4.7-4.4-6-2.3 6.4-.4-3.2-5.6 5.1 3.9z"/></svg>',
    codex: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.8l8 4.6v9.2l-8 4.6-8-4.6V7.4z"/><path d="M8.5 10l2.5 2-2.5 2M12.5 14.5h3"/></svg>',
    gh: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="5.5" r="2.2"/><circle cx="6" cy="18.5" r="2.2"/><circle cx="18" cy="8.5" r="2.2"/><path d="M6 7.7v8.6M18 10.7c0 4-6 3.2-11.2 6"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    skip: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 12h12"/></svg>',
    ext: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
    copy: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h10"/></svg>',
    lock: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></svg>',
    browser: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.6 3.8 5.6 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.6-3.8-9S9.4 5.6 12 3z"/></svg>',
    hello: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7 9l3 3-3 3M13 15h4"/></svg>',
  };
  const INFO = {
    claude: { name: "Claude", title: "Claude anmelden", short: "Claude-Abo für Claude Code",
      desc: "Claude Code arbeitet mit deinem Claude-Abo (Pro oder Max). Die Anmeldung gilt für alle Claude-Agents auf diesem Server." },
    codex: { name: "Codex", title: "Codex anmelden", short: "ChatGPT-Konto für Codex",
      desc: "Codex nutzt dein ChatGPT-Konto (Plus, Pro, Business oder Enterprise). Die Anmeldung gilt für alle Codex-Agents auf diesem Server." },
    gh: { name: "GitHub", title: "GitHub verbinden", short: "Pull Requests, CI und Fehlerberichte",
      desc: "Mit GitHub zeigt die App Pull Requests und den Stand der Tests, und Agents können Pull Requests anlegen." },
    browser: { name: "Browser", title: "Browser für die Agents", short: "Chrome, den die Agents bedienen",
      desc: "Ein eigener Chrome auf dem Server, den deine Agents bedienen können, etwa um Webseiten zu prüfen oder Formulare auszufüllen. Im Tab Browser siehst du live zu und kannst selbst eingreifen." },
  };
  const BUSY = ["pull", "start", "connect", "stop"];
  const PHASE = { pull: "Chrome wird heruntergeladen", start: "Chrome wird gestartet", connect: "Agents werden mit dem Browser verbunden", stop: "Browser wird ausgeschaltet" };
  const OPTIONAL = [
    ["tgGroup", "Telegram", "Ergebnisse von Aufträgen aufs Handy"],
    ["voiceGroup", "Spracheingabe", "Sprachnachrichten statt Tippen"],
    ["mailGroup", "E-Mail", "Aufträge per Mail verschicken"],
    ["secGroup", "Anmeldung absichern", "Authenticator-App oder Passkey"],
  ];

  let W = null;   // { data, idx, skipped, timer, root, err }

  const B = () => W.data.browser || null;
  const hasBrowserStep = () => !!(B() && B().docker);
  const steps = () => ["welcome", ...W.data.steps, ...(hasBrowserStep() ? ["browser"] : []), "finish"];
  const bJob = () => (B() && B().job) || null;
  const bBusy = () => !!(bJob() && BUSY.includes(bJob().phase));
  const bOn = () => !!(B() && B().on && !bBusy());
  const isDone = s => s === "browser" ? bOn() : isLoggedIn(s);
  const isOff = s => s === "browser" ? !(B() && B().available) : !acct(s).installed;
  const acct = p => W.data.accounts.find(a => a.provider === p) || { provider: p, installed: false, loggedIn: false, account: null };
  const login = p => (W.data.logins || {})[p] || null;
  const isLoggedIn = p => acct(p).loggedIn || !!(login(p) && login(p).state === "done");
  const who = p => (login(p) && login(p).state === "done" && login(p).account) || acct(p).account;

  function chip(p) {
    const a = acct(p);
    if (isLoggedIn(p)) return '<span class="sw-chip ok">' + ICON.check + '<span>Angemeldet' + (who(p) ? ' als</span> <b data-noi18n>' + esc(who(p)) + '</b>' : '</span>') + '</span>';
    if (!a.installed) return '<span class="sw-chip off"><span>Nicht installiert</span></span>';
    if (W.skipped.has(p)) return '<span class="sw-chip off">' + ICON.skip + '<span>Übersprungen</span></span>';
    return '<span class="sw-chip todo"><span>Noch nicht angemeldet</span></span>';
  }

  function sideHTML() {
    const all = steps();
    return '<aside class="sw-side"><div class="sw-brand"><span class="sw-mark" aria-hidden="true">h</span><div><b data-noi18n>herdr</b><small>Einrichtung</small></div></div>' +
      '<ol class="sw-steps">' + all.map((s, i) => {
        const label = s === "welcome" ? "Willkommen" : s === "finish" ? "Abschluss" : INFO[s].name;
        const sub = s === "welcome" ? "Überblick" : s === "finish" ? "Zusammenfassung" : INFO[s].short;
        let cls = i === W.idx ? "cur" : i < W.idx ? "past" : "";
        let mark = String(i + 1);
        if (s !== "welcome" && s !== "finish") {
          if (isDone(s)) { cls += " ok"; mark = ICON.check; } else if (W.skipped.has(s) || isOff(s)) { cls += " skip"; mark = ICON.skip; }
        } else if (i < W.idx) { cls += " ok"; mark = ICON.check; }
        return '<li data-step-item class="' + cls.trim() + '"' + (i === W.idx ? ' aria-current="step"' : "") + '><span class="sw-dot">' + mark + '</span><span class="sw-st"><b>' + label + '</b><small>' + sub + '</small></span></li>';
      }).join("") + '</ol>' +
      '<div class="sw-note">' + ICON.lock + '<span>Die Anmeldungen bleiben auf deinem Server. Die App sieht keine Passwörter.</span></div></aside>';
  }

  function bChip() {
    const b = B();
    if (bBusy()) return '<span class="sw-chip todo"><span>Wird eingerichtet</span></span>';
    if (bOn()) return '<span class="sw-chip ok">' + ICON.check + '<span>Eingeschaltet</span></span>';
    if (!b.available) return '<span class="sw-chip off"><span>Nicht verfügbar</span></span>';
    if (W.skipped.has("browser")) return '<span class="sw-chip off">' + ICON.skip + '<span>Übersprungen</span></span>';
    return '<span class="sw-chip off"><span>Optional</span></span>';
  }
  function accountList() {
    const row = (p, c) => '<div class="sw-acct"><span class="sw-logo ' + p + '">' + ICON[p] + '</span><span class="sw-an"><b>' + INFO[p].name + '</b><small>' + INFO[p].short + '</small></span>' + c + '</div>';
    return '<div class="sw-list">' + W.data.steps.map(p => row(p, chip(p))).join("") + (hasBrowserStep() ? row("browser", bChip()) : "") + '</div>';
  }

  function welcomeHTML() {
    return '<div class="sw-hero">' + ICON.hello + '</div>' +
      '<h2 id="swTitle" tabindex="-1">Willkommen bei herdr</h2>' +
      '<p class="sw-lead">In wenigen Schritten verbindest du die Konten, mit denen deine Agents arbeiten. Jede Anmeldung läuft über die offizielle Seite des Anbieters und dauert etwa eine Minute.</p>' +
      (W.data.steps.length || hasBrowserStep() ? accountList() : '<p class="sw-muted">Für die gewählten Agents ist keine Anmeldung nötig.</p>');
  }

  function howto(items) {
    return '<ol class="sw-howto">' + items.map((it, i) => '<li><span class="sw-n">' + (i + 1) + '</span><div class="sw-hb"><b>' + it[0] + '</b>' + (it[1] ? '<span>' + it[1] + '</span>' : "") + (it[2] || "") + '</div></li>').join("") + '</ol>';
  }
  const openBtn = url => '<a class="btn primary sw-btn" data-login-open href="' + esc(url) + '" target="_blank" rel="noopener noreferrer"><span>Anmeldeseite öffnen</span>' + ICON.ext + '</a>';
  const spinner = text => '<div class="sw-wait"><span class="sw-spin" aria-hidden="true"></span><span>' + text + '</span></div>';

  function panelHTML(p) {
    const a = acct(p), l = login(p);
    if (isLoggedIn(p)) return '<div class="sw-panel ok sw-pop"><span class="sw-bigcheck">' + ICON.check + '</span><div class="sw-pt"><b>Angemeldet' + (who(p) ? ' als</b> <b class="sw-who" data-noi18n>' + esc(who(p)) + '</b>' : '</b>') + '<span>' + esc(I18N.t("{name} ist bereit.", { name: INFO[p].name })) + '</span></div></div>';
    if (!a.installed) return '<div class="sw-panel info"><div class="sw-pt"><b>' + esc(I18N.t("{name} ist auf diesem Server nicht installiert.", { name: INFO[p].name })) + '</b><span>Mit install.sh lässt es sich nachrüsten. Diesen Schritt kannst du überspringen.</span></div></div>';
    const st = l ? l.state : null;
    if (st === "starting") return spinner("Anmeldung wird vorbereitet …");
    if (st === "verifying") return spinner("Code wird geprüft …");
    if (st === "waiting" && l.needsCode) {
      return howto([
        ["Anmeldeseite öffnen", I18N.t("Melde dich mit deinem {name}-Konto an und erlaube den Zugriff.", { name: INFO[p].name }), '<div class="sw-row">' + openBtn(l.url) + '</div>'],
        ["Code einfügen", I18N.t("{name} zeigt danach einen Code an. Kopiere ihn und füge ihn hier ein.", { name: INFO[p].name }),
          '<form class="sw-codeform" data-login-form><input data-login-code type="text" autocomplete="one-time-code" autocapitalize="off" spellcheck="false" placeholder="Code einfügen" aria-label="Code von der Anmeldeseite"><button type="submit" class="btn primary sw-btn" data-login-submit>Bestätigen</button></form>'],
      ]);
    }
    if (st === "waiting") {
      return howto([
        ["Code kopieren", "Diesen Einmalcode brauchst du gleich auf der Anmeldeseite.",
          '<div class="sw-coderow"><code class="sw-code" data-login-codebox data-noi18n>' + esc(l.code) + '</code><button type="button" class="btn sw-btn" data-login-copy>' + ICON.copy + '<span>Kopieren</span></button></div>'],
        ["Anmeldeseite öffnen und Code eingeben", p === "gh" ? "Melde dich bei GitHub an und erlaube der GitHub CLI den Zugriff." : "Melde dich mit deinem ChatGPT-Konto an und bestätige die Anmeldung.", '<div class="sw-row">' + openBtn(l.url) + '</div>'],
      ]) + '<div class="sw-wait live"><span class="sw-pulse" aria-hidden="true"></span><span>Warte auf deine Bestätigung …</span></div>';
    }
    const err = st === "failed" ? '<div class="sw-alert" role="alert"><b>Anmeldung nicht gelungen</b><span data-noi18n>' + esc(l.error || "") + '</span></div>'
      : W.err ? '<div class="sw-alert" role="alert"><b>Das hat nicht geklappt</b><span data-noi18n>' + esc(W.err) + '</span></div>' : "";
    return err + '<div class="sw-start"><button type="button" class="btn primary sw-btn sw-lg" data-login-start>' + (st === "failed" ? "Erneut versuchen" : INFO[p].name + " anmelden") + '</button><span class="sw-muted">Die Anmeldeseite öffnet sich in einem neuen Tab.</span></div>';
  }

  // Browser: einschalten (ctl lädt Chrome und startet ihn), Fortschritt, danach im Browser bei den eigenen Seiten anmelden
  function browserPanelHTML() {
    const b = B(), j = bJob();
    if (!b.available) return '<div class="sw-panel info"><div class="sw-pt"><b>Der Browser ist hier nicht verfügbar.</b><span>' + esc(b.reason || "") + '</span></div></div>';
    if (bBusy()) {
      const pct = j.phase === "pull" && typeof j.percent === "number" ? j.percent : null;
      return '<div class="sw-power"><div class="sw-wait"><span class="sw-spin" aria-hidden="true"></span><span><span>' + PHASE[j.phase] + ' …</span>' + (pct !== null ? ' <b data-noi18n>' + pct + ' %</b>' : "") + '</span></div>' +
        '<div class="sw-bar' + (pct === null ? " indet" : "") + '" role="progressbar" aria-label="Fortschritt"' + (pct !== null ? ' aria-valuenow="' + pct + '" aria-valuemin="0" aria-valuemax="100"' : "") + '><span style="width:' + (pct === null ? 35 : pct) + '%"></span></div>' +
        '<span class="sw-muted">Der Download ist etwa 1,1 GB groß, das dauert je nach Leitung ein paar Minuten. Du kannst schon weitergehen, es läuft im Hintergrund weiter.</span></div>';
    }
    if (bOn()) {
      return '<div class="sw-panel ok sw-pop"><span class="sw-bigcheck">' + ICON.check + '</span><div class="sw-pt"><b>Der Browser läuft</b><span>' + (b.running ? "Claude, Codex und opencode können ihn jetzt bedienen." : "Er ist eingeschaltet, antwortet aber gerade nicht. Gleich noch einmal versuchen.") + '</span></div></div>' +
        '<div class="sw-sub">Noch ein Schritt</div>' +
        howto([["Bei deinen Seiten anmelden", "Melde dich im Browser bei den Seiten an, die deine Agents nutzen sollen, etwa GitHub oder Google. Die Anmeldungen bleiben im Browser gespeichert.",
          '<div class="sw-row"><button type="button" class="btn primary sw-btn" data-setup-browser>' + ICON.browser + '<span>Browser öffnen</span></button></div>']]);
    }
    const err = j && j.phase === "failed" && j.on ? '<div class="sw-alert" role="alert"><b>Einrichtung nicht gelungen</b><span data-noi18n>' + esc(j.error || "") + '</span></div>'
      : W.err ? '<div class="sw-alert" role="alert"><b>Das hat nicht geklappt</b><span data-noi18n>' + esc(W.err) + '</span></div>' : "";
    return err + '<ul class="sw-facts"><li>' + ICON.check + '<span>Eigener Chrome im Docker-Container, getrennt von deinem Rechner</span></li>' +
      '<li>' + ICON.check + '<span>Automatisch verbunden mit Claude, Codex und opencode</span></li>' +
      '<li>' + ICON.check + '<span>Jederzeit in den Einstellungen wieder auszuschalten</span></li></ul>' +
      '<div class="sw-start"><button type="button" class="btn primary sw-btn sw-lg" data-browser-on>' + (j && j.phase === "failed" && j.on ? "Erneut versuchen" : "Browser einrichten") + '</button><span class="sw-muted">Lädt Chrome herunter (etwa 1,1 GB, auf der Platte rund 4,5 GB) und startet ihn.</span></div>';
  }

  function stepHTML(p) {
    if (p === "browser") return '<div class="sw-head"><span class="sw-logo lg browser">' + ICON.browser + '</span><div><h2 id="swTitle" tabindex="-1">' + INFO.browser.title + '</h2><p class="sw-lead">' + INFO.browser.desc + '</p></div></div>' +
      '<div class="sw-stage" aria-live="polite">' + browserPanelHTML() + '</div>';
    return '<div class="sw-head"><span class="sw-logo lg ' + p + '">' + ICON[p] + '</span><div><h2 id="swTitle" tabindex="-1">' + INFO[p].title + '</h2><p class="sw-lead">' + INFO[p].desc + '</p></div></div>' +
      '<div class="sw-stage" aria-live="polite">' + panelHTML(p) + '</div>';
  }

  function finishHTML() {
    return '<div class="sw-hero ok sw-pop">' + ICON.check + '</div>' +
      '<h2 id="swTitle" tabindex="-1">Einrichtung abgeschlossen</h2>' +
      '<p class="sw-lead">So ist der Stand. Übersprungene Konten kannst du jederzeit in den Einstellungen nachholen.</p>' +
      (W.data.steps.length || hasBrowserStep() ? accountList() : "") +
      '<div class="sw-sub">Optional</div><div class="sw-tiles">' +
      (bOn() ? '<button type="button" class="sw-tile" data-setup-browser><b>Browser öffnen</b><small>Bei deinen Seiten anmelden</small></button>' : "") + OPTIONAL.map(o => '<button type="button" class="sw-tile" data-setup-goto="' + o[0] + '"><b>' + o[1] + '</b><small>' + o[2] + '</small></button>').join("") + '</div>';
  }

  function actionsHTML() {
    const s = steps()[W.idx];
    if (s === "welcome") return '<button type="button" class="btn ghost sw-btn" data-setup-later>Später einrichten</button><span class="sw-grow"></span><button type="button" class="btn primary sw-btn" data-setup-next>Einrichtung starten</button>';
    if (s === "finish") return '<span class="sw-grow"></span><button type="button" class="btn primary sw-btn sw-lg" data-setup-finish>Zur App</button>';
    const ready = s === "browser" ? bOn() || bBusy() || isOff(s) : isLoggedIn(s) || !acct(s).installed;
    return '<button type="button" class="btn ghost sw-btn" data-setup-back>Zurück</button><span class="sw-grow"></span>' +
      (ready ? '<button type="button" class="btn primary sw-btn" data-setup-next>Weiter</button>' : '<button type="button" class="btn ghost sw-btn" data-setup-skip>Überspringen</button>');
  }

  // Element über sein erstes data-Attribut wiederfinden (Fokus über ein Neuzeichnen retten)
  function selOf(el) {
    if (!el || !el.attributes) return null;
    for (const a of el.attributes) if (a.name.startsWith("data-") && a.name !== "data-noi18n") return el.tagName.toLowerCase() + "[" + a.name + '="' + String(a.value).replace(/["\\]/g, "\\$&") + '"]';
    return el.id ? "#" + el.id : null;
  }
  // focus: neuer Schritt (alles neu, Fokus auf die Überschrift). Sonst (Abfrage, Antwort vom Server) nur die geänderten
  // Teile tauschen: Fokus, Eingaben und die Live-Region bleiben, Ansagen kommen zuverlässig.
  function render(focus) {
    if (!W) return;
    const all = steps(), s = all[W.idx];
    const keep = W.root.querySelector("[data-login-code]");
    const kept = keep ? keep.value : null, hadFocus = !!keep && document.activeElement === keep;
    const ae = document.activeElement, fsel = !focus && ae && W.root.contains(ae) && ae !== keep ? selOf(ae) : null;
    const pct = Math.round((W.idx / (all.length - 1)) * 100);
    const html = '<div class="sw-card">' + sideHTML() +
      '<section class="sw-main"><div class="sw-progress" aria-hidden="true"><span style="width:' + pct + '%"></span></div>' +
      '<div class="sw-top"><div class="sw-kicker">' + esc(I18N.t("Schritt {n} / {m}", { n: W.idx + 1, m: all.length })) + '</div>' +
      (s !== "welcome" && s !== "finish" ? '<button type="button" class="sw-later" data-setup-later>Später einrichten</button>' : "") + '</div>' +
      '<div class="sw-body' + (focus ? " sw-enter" : "") + '">' + (s === "welcome" ? welcomeHTML() : s === "finish" ? finishHTML() : stepHTML(s)) + '</div>' +
      '<footer class="sw-actions">' + actionsHTML() + '</footer></section></div>';
    let patched = false;
    if (!focus && W.shown === s && W.root.firstElementChild) {
      const tpl = document.createElement("div"); tpl.innerHTML = html;
      const parts = [".sw-side", ".sw-stage", ".sw-actions"];
      const ok = parts.every(q => !!W.root.querySelector(q) === !!tpl.querySelector(q)) && (W.root.querySelector(".sw-stage") || W.root.querySelector(".sw-body").innerHTML === tpl.querySelector(".sw-body").innerHTML);
      if (ok) {
        for (const q of parts) { const o = W.root.querySelector(q), n = tpl.querySelector(q); if (o && n && o.innerHTML !== n.innerHTML) o.innerHTML = n.innerHTML; }
        patched = true;
      }
    }
    if (!patched) W.root.innerHTML = html;
    W.shown = s;
    const inp = W.root.querySelector("[data-login-code]");
    if (inp && kept !== null && inp !== keep) { inp.value = kept; if (hadFocus) inp.focus(); }
    if (fsel && !W.root.contains(document.activeElement)) { const n = W.root.querySelector(fsel); if (n) try { n.focus({ preventScroll: true }); } catch (_) {} }
    if (focus) { const h = W.root.querySelector("#swTitle"); if (h) try { h.focus({ preventScroll: true }); } catch (_) {} }
    poll();
  }

  // Laufende Anmeldung abfragen, bis sie fertig, gescheitert oder abgebrochen ist; den Browser, solange er umgeschaltet wird
  function poll() {
    clearTimeout(W.timer);
    if (bBusy()) {
      W.timer = setTimeout(async () => {
        if (!W) return;
        try {
          const v = await api.get("/api/browser/power");
          if (!W) return;
          const before = JSON.stringify(B());
          W.data.browser = v;
          if (JSON.stringify(v) !== before) render(false); else poll();
        } catch (e) { if (W) { W.err = e.message; render(false); } }
      }, POLL());
      return;
    }
    const s = steps()[W.idx], l = login(s);
    if (!l || !ACTIVE.includes(l.state)) return;
    W.timer = setTimeout(async () => {
      if (!W) return;
      try {
        const v = await api.get("/api/setup/login/" + s);
        if (!W || steps()[W.idx] !== s) return;
        const before = JSON.stringify(login(s));
        W.data.logins[s] = v;
        if (v && v.state === "done") { const a = acct(s); a.loggedIn = true; a.account = v.account || a.account; }
        if (JSON.stringify(v) !== before) render(false); else poll();
      } catch (e) { if (W) { W.err = e.message; render(false); } }
    }, POLL());
  }

  // Ein Klick zur Zeit: Doppeltipp startet keine zweite Anmeldung
  async function once(fn) {
    if (!W || W.busy) return;
    const w = W; w.busy = true;
    try { await fn(); } finally { w.busy = false; }
  }
  const startLogin = p => once(async () => {
    W.err = null;
    try { W.data.logins[p] = await api.post("/api/setup/login/" + p); }
    catch (e) { if (W) W.err = e.message; }
    render(false);
  });

  const submitCode = p => once(async () => {
    const inp = W.root.querySelector("[data-login-code]");
    const code = inp ? inp.value.trim() : "";
    if (!code) { if (inp) inp.focus(); return; }
    W.err = null;
    try { W.data.logins[p] = await api.post("/api/setup/login/" + p + "/code", { code }); }
    catch (e) { if (W) W.err = e.message; }
    render(false);
  });

  const browserOn = () => once(async () => {
    W.err = null;
    try { W.data.browser = await api.post("/api/browser/power", { on: true }); }
    catch (e) { if (W) W.err = e.message; }
    render(false);
  });

  // Nach dem Schließen in den Tab Browser; die App kennt ihn erst, wenn ihr Zustand den eingeschalteten Browser zeigt
  function openBrowserTab(tries) {
    if (location.hash === "#browser") return;
    const b = document.createElement("button");
    b.type = "button"; b.hidden = true; b.setAttribute("data-open-browser", "");
    document.body.appendChild(b); b.click(); b.remove();
    if (location.hash !== "#browser" && tries > 0) setTimeout(() => openBrowserTab(tries - 1), 300);
  }

  function cancelActive(p) {
    if (p === "browser") return;   // der Browser läuft im Hintergrund weiter
    const l = login(p);
    if (l && ACTIVE.includes(l.state)) { W.data.logins[p] = { ...l, state: "cancelled" }; api.del("/api/setup/login/" + p).catch(() => {}); }
  }

  function go(i) { clearTimeout(W.timer); W.err = null; W.idx = Math.max(0, Math.min(i, steps().length - 1)); render(true); }

  async function close(markDone) {
    if (!W) return;
    clearTimeout(W.timer);
    for (const p of W.data.steps) cancelActive(p);
    const root = W.root, release = W.release;
    W = null;
    root.remove();
    if (release) release();
    document.documentElement.classList.remove("sw-open");
    if (markDone) await api.post("/api/setup/done").catch(() => {});
  }

  async function copy(text, btn) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (_) {
      const t = document.createElement("textarea"); t.value = text; t.setAttribute("readonly", ""); t.style.position = "fixed"; t.style.opacity = "0";
      document.body.appendChild(t); t.select(); try { ok = document.execCommand("copy"); } catch (_) {} t.remove();
    }
    if (btn && ok) { const sp = btn.querySelector("span"); if (sp) { sp.textContent = "Kopiert"; setTimeout(() => { if (sp.isConnected) sp.textContent = "Kopieren"; }, 1600); } }
  }

  function onClick(e) {
    const t = e.target.closest("[data-setup-next],[data-setup-back],[data-setup-skip],[data-setup-later],[data-setup-finish],[data-setup-goto],[data-setup-browser],[data-browser-on],[data-login-start],[data-login-copy],[data-login-open]");
    if (!t || !W) return;
    const s = steps()[W.idx];
    // Der Link öffnet die Seite selbst (neuer Tab); den Einmalcode gleich mitkopieren
    if (t.matches("[data-login-open]")) { const l = login(s); if (l && l.code) copy(l.code); return; }
    e.preventDefault();
    if (t.matches("[data-setup-next]")) go(W.idx + 1);
    else if (t.matches("[data-setup-back]")) { cancelActive(s); go(W.idx - 1); }
    else if (t.matches("[data-setup-skip]")) { cancelActive(s); W.skipped.add(s); go(W.idx + 1); }
    else if (t.matches("[data-setup-later],[data-setup-finish]")) close(true);
    else if (t.matches("[data-login-start]")) startLogin(s);
    else if (t.matches("[data-browser-on]")) browserOn();
    else if (t.matches("[data-setup-browser]")) close(true).then(() => openBrowserTab(20));
    else if (t.matches("[data-login-copy]")) { const l = login(s); if (l && l.code) copy(l.code, t); }
    else if (t.matches("[data-setup-goto]")) {
      const id = t.dataset.setupGoto;
      close(true).then(() => {
        const tab = document.querySelector('.tabbar [data-tab="settings"]');
        if (tab) tab.click();
        // Gruppe nicht da oder versteckt (z. B. ohne eigene Anmeldung): oben in den Einstellungen bleiben
        setTimeout(() => { const g = document.getElementById(id); if (g && !g.closest("[hidden]")) g.scrollIntoView({ behavior: "smooth", block: "start" }); }, 300);
      });
    }
  }

  function open(data) {
    if (W) return;
    const root = document.createElement("div");
    root.className = "setupwiz";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-labelledby", "swTitle");
    root.addEventListener("click", onClick);
    root.addEventListener("submit", e => { if (W && e.target.matches("[data-login-form]")) { e.preventDefault(); submitCode(steps()[W.idx]); } });
    document.body.appendChild(root);
    document.documentElement.classList.add("sw-open");
    W = { data: { ...data, logins: { ...(data.logins || {}) } }, idx: 0, skipped: new Set(), timer: null, root, err: null };
    render(true);
    // Dialog der App: Fokusfalle, Escape (wie „Später einrichten“), App dahinter inert, Fokus danach zurück
    const ui = window.HerdrUI;
    W.release = ui && ui.modal ? ui.modal(root, () => close(true)) : null;
  }

  async function load(force) {
    try {
      const d = await api.get("/api/setup");
      if (d && Array.isArray(d.steps) && (force || d.show)) open(d);
    } catch (_) {}
  }

  // Aus den Einstellungen wieder öffnen
  document.addEventListener("click", e => {
    const b = e.target.closest && e.target.closest("[data-setup-open]");
    if (b) { e.preventDefault(); load(true); }
  });
  window.HerdrSetup = { open: () => load(true) };
  load(false);
})();
