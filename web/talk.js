// Live-Gespräch über einen Agent: Mikrofon offen, die App merkt selbst, wann du redest und wann du fertig bist,
// Groq macht daraus Text, Claude antwortet Wort für Wort, jeder fertige Satz wird sofort vorgelesen.
// Reinreden unterbricht die Antwort. Aufträge, die Claude an den Agent gibt, erscheinen im Verlauf.
(function () {
  const U = () => window.HerdrUI;
  // Wer im Gespräch antwortet: die Hintergrund-KI (Claude, Codex oder eigene API)
  // Name der KI, die das Gespräch führt (vom Server gemeldet), sonst die Hintergrund-KI
  const WHO = { claude: "Claude", codex: "Codex", opencode: "Lokale KI", openai: "KI" };
  let talkWho = "";
  const aiWho = () => { if (WHO[talkWho]) return WHO[talkWho]; const n = U().aiName ? U().aiName() : "KI"; return n === "die KI" ? "KI" : n; };
  const $ = s => document.querySelector(s);
  const enc = encodeURIComponent;
  let T = null;

  // ---------- Hilfen ----------
  const SILENT = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
  function wav(chunks, rate, outRate = 16000) {
    let n = 0; for (const c of chunks) n += c.length;
    const all = new Float32Array(n); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
    const ratio = rate / outRate, len = Math.floor(all.length / ratio);
    const buf = new ArrayBuffer(44 + len * 2), v = new DataView(buf);
    const str = (p, s) => { for (let i = 0; i < s.length; i++) v.setUint8(p + i, s.charCodeAt(i)); };
    str(0, "RIFF"); v.setUint32(4, 36 + len * 2, true); str(8, "WAVE"); str(12, "fmt ");
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, outRate, true);
    v.setUint32(28, outRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, len * 2, true);
    for (let i = 0; i < len; i++) {
      // einfacher Tiefpass: Mittel über das Fenster
      const a = Math.floor(i * ratio), b = Math.min(all.length, Math.floor((i + 1) * ratio)); let s = 0;
      for (let k = a; k < b; k++) s += all[k];
      const x = Math.max(-1, Math.min(1, s / Math.max(1, b - a)));
      v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
    }
    return new Blob([new Uint8Array(buf)], { type: "audio/wav" });
  }
  // Fertige Sätze vom Anfang des Puffers lösen
  function takeSentences(buf, final) {
    const out = [];
    while (true) {
      const m = /[.!?…](?=\s)|[:;](?=\s)|\n/.exec(buf);
      let cut = m ? m.index + 1 : -1;
      if (cut < 0 && buf.length > 160) { const c = buf.lastIndexOf(", ", 160); if (c > 40) cut = c + 1; }
      if (cut < 0) break;
      const s = buf.slice(0, cut).trim(); buf = buf.slice(cut);
      if (s) out.push(s);
    }
    if (final && buf.trim()) { out.push(buf.trim()); buf = ""; }
    return [out, buf];
  }

  // ---------- Vorlesen ----------
  function Speaker(onIdle) {
    const audio = new Audio(); audio.setAttribute("playsinline", ""); audio.src = SILENT; audio.play().catch(() => {});
    let queue = [], playing = false, gen = 0, browserVoice = false, audible = false;
    const fetchClip = text => window.HerdrApi && fetch("/api/tts", { method: "POST", headers: { "X-Herdr-App": "1", "Content-Type": "application/json" }, body: JSON.stringify({ text }), credentials: "same-origin" })
      .then(r => { if (r.status === 503) { browserVoice = true; return null; } if (!r.ok) throw new Error("Stimme: " + r.status); return r.blob(); });
    function next() {
      if (playing) return;
      const item = queue.shift();
      if (!item) { onIdle && onIdle(); return; }
      playing = true; const g = gen;
      item.clip.then(blob => {
        if (g !== gen) return;
        if (!blob) return browserSay(item.text, g);
        audio.src = URL.createObjectURL(blob);
        audio.onplaying = () => { if (g === gen) audible = true; };
        audio.onended = () => { URL.revokeObjectURL(audio.src); audible = false; if (g === gen) { playing = false; next(); } };
        audio.onerror = audio.onended;
        return audio.play();
      }).catch(e => { if (g === gen) { playing = false; U().toast(e.message); next(); } });
    }
    function browserSay(text, g) {
      if (!("speechSynthesis" in window)) { playing = false; next(); return; }
      const u = new SpeechSynthesisUtterance(text); u.lang = I18N.locale(); u.rate = 1.08;
      const v = U().voice && U().voice(); if (v) u.voice = v;
      u.onstart = () => { if (g === gen) audible = true; };
      u.onend = u.onerror = () => { audible = false; if (g === gen) { playing = false; next(); } };
      speechSynthesis.speak(u);
    }
    return {
      say(text) { queue.push({ text, clip: browserVoice ? Promise.resolve(null) : fetchClip(text) }); next(); },
      stop() { gen++; queue = []; playing = false; audible = false; try { audio.pause(); if (String(audio.src).startsWith("blob:")) URL.revokeObjectURL(audio.src); } catch (_) {} if ("speechSynthesis" in window) speechSynthesis.cancel(); },
      get busy() { return playing || queue.length > 0; },
      // Kommt gerade wirklich Ton aus dem Lautsprecher (nicht nur: der nächste Satz wird noch geladen)?
      get audible() { return audible; },
    };
  }

  // ---------- Oberfläche ----------
  const STATUS = { connecting: "Verbinde …", listening: "Ich höre zu", hearing: "Du sprichst …", transcribing: "Verstehe …", thinking: "Denke nach …", speaking: "Spreche", muted: "Mikrofon aus", error: "Fehler" };
  function setState(s, extra) {
    if (!T) return; T.state = s;
    const el = $(".talk"); if (!el) return;
    el.dataset.state = s;
    $(".talk .tstatus").textContent = extra || STATUS[s] || s;
  }
  function log(who, text, cls) {
    const el = $(".talk .tlog"); if (!el) return null;
    // Gesprochenes und Antworten sind Inhalt; App-Texte kommen schon übersetzt aus t()
    const d = document.createElement("div"); d.className = "tline " + (cls || who); d.setAttribute("data-noi18n", "");
    d.innerHTML = (who === "you" ? "<b>" + U().esc(I18N.t("Du")) + "</b> " : who === "ai" ? "<b>" + U().esc(aiWho()) + "</b> " : "") + U().esc(text);
    el.appendChild(d); el.scrollTop = el.scrollHeight;
    return d;
  }

  async function open(a) {
    if (T) close();
    const host = document.createElement("div");
    host.className = "talk"; host.dataset.state = "connecting";
    host.setAttribute("role", "dialog"); host.setAttribute("aria-modal", "true"); host.setAttribute("aria-labelledby", "talkTitle");
    host.innerHTML = '<div class="talkhead gutter"><div class="t"><b id="talkTitle" data-noi18n>' + U().esc(a.project) + '</b><small>' + U().esc(I18N.t("Live-Gespräch")) + ' · <span data-noi18n>' + U().esc(a.title || "") + '</span></small></div><button type="button" class="iconbtn" data-talk-close aria-label="Beenden">✕</button></div>' +
      '<div class="orbwrap"><div class="orb"><i></i><i></i><i></i></div><div class="tstatus" role="status" aria-live="polite">Verbinde …</div></div>' +
      '<div class="tlog gutter" aria-live="polite"></div>' +
      '<div class="tbtns"><button type="button" class="round tmute" data-talk-mute aria-label="Mikrofon stumm" title="Mikrofon stumm"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>' +
      '<button type="button" class="round tskip" data-talk-skip aria-label="Antwort abbrechen" title="Antwort abbrechen"><svg viewBox="0 0 24 24" fill="currentColor"><rect x="7" y="7" width="10" height="10" rx="2"/></svg></button>' +
      '<button type="button" class="tend" data-talk-close>Beenden</button></div>';
    document.getElementById("app").appendChild(host);
    T = { agent: a.id, status: a.status, state: "connecting", muted: false, ctl: null, turn: 0, pendingDone: false, buf: [], pre: [] };
    const t = T;
    // Dialog: Fokus hinein, Hintergrund inert, beim Schließen Fokus zurück
    t.release = U().modal ? U().modal(host, close) : null;
    // Im Tippen: Ton freischalten (iOS) und Audio vorbereiten
    t.speaker = Speaker(() => { if (!t.ctl) t.cur = null; if (T === t && t.state === "speaking" && !t.ctl) setState(t.muted ? "muted" : "listening"); maybeDone(); });
    let ctx;
    try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (_) {}
    if (!ctx || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { setState("error", "Dieser Browser kann kein Mikrofon"); return; }
    t.ctx = ctx; ctx.resume && ctx.resume();
    await lockScreen(t);
    try {
      t.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (e) { setState("error", "Kein Zugriff aufs Mikrofon"); return; }
    if (T !== t) { t.stream.getTracks().forEach(x => x.stop()); return; }
    // iOS hält den Audio-Kontext an, wenn das Mikrofon die Audio-Sitzung umschaltet ("interrupted"): wieder anwerfen
    const wake = () => { if (T === t && ctx.state !== "running" && ctx.state !== "closed") ctx.resume().catch(() => {}); };
    ctx.onstatechange = wake; wake();
    const src = ctx.createMediaStreamSource(t.stream);
    const proc = ctx.createScriptProcessor(2048, 1, 1);
    const mute = ctx.createGain(); mute.gain.value = 0;
    src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
    t.proc = proc;
    vad(t, proc, ctx.sampleRate);
    say(t, { event: "start" });
  }

  // Sprecherkennung über die Lautstärke je Block (2048 Samples, etwa 43 ms).
  // Ohne Wiedergabe: Schwelle über dem Grundrauschen. Während der Wiedergabe hört das Mikrofon die eigene Stimme
  // (Echo, am Handy trotz Echo-Unterdrückung). Dafür gibt es eine eigene Hüllkurve des Echos; das Grundrauschen
  // lernt nur in echter Stille, sonst schaukelt sich die Schwelle am Echo hoch und Reinreden kommt nie durch.
  function makeVad(frameMs) {
    const MIN = 0.012;
    const v = { floor: 0.004, echo: 0, on: false, score: 0, quiet: 0, len: 0, playMs: 0, idleMs: 1e9, warm: false };
    v.threshold = playing => playing ? Math.max(MIN * 1.5, v.floor * 3, v.echo * 1.5) : Math.max(MIN, v.floor * 3);
    // Liefert "start", "end", "short" (zu kurz, verwerfen) oder null
    v.push = (rms, playing) => {
      if (playing) {
        // Neue Wiedergabe nach Stille: die ersten 250 ms nur das Echo lernen, noch nichts als Reinreden werten
        if (v.playMs === 0) v.warm = v.idleMs > 800;
        v.playMs += frameMs; v.idleMs = 0;
        if (v.warm && v.playMs > 250) v.warm = false;
      } else { v.playMs = 0; v.idleMs += frameMs; v.warm = false; v.echo *= 0.9; }
      if (v.on) {
        v.len++;
        if (rms > Math.max(MIN, v.floor * 3) * 0.7) v.quiet = 0; else v.quiet++;
        if (v.quiet * frameMs >= 750 || v.len * frameMs > 30_000) {
          v.on = false; v.score = 0;
          return (v.len - v.quiet) * frameMs < 350 ? "short" : "end";
        }
        return null;
      }
      if (v.warm) { v.echo = Math.max(v.echo, rms * 0.8); return null; }
      const thr = v.threshold(playing);
      if (rms > thr) v.score++;
      else {
        // Pausen zwischen Silben setzen nicht gleich zurück
        v.score = Math.max(0, v.score - 0.5);
        // Grundrauschen nur in echter Stille lernen, Echo nur während der Wiedergabe (schnell rauf, langsam runter)
        if (playing) v.echo += (rms - v.echo) * (rms > v.echo ? 0.3 : 0.05);
        else v.floor = v.floor * 0.97 + rms * 0.03;
      }
      if (v.score * frameMs >= (playing ? 200 : 120)) { v.on = true; v.quiet = 0; v.len = v.score; v.score = 0; return "start"; }
      return null;
    };
    return v;
  }

  function vad(t, proc, rate) {
    const frameMs = 2048 / rate * 1000;
    const v = makeVad(frameMs);
    let frames = [];
    t.vad = v;
    proc.onaudioprocess = ev => {
      if (T !== t) return;
      const x = ev.inputBuffer.getChannelData(0);
      let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i];
      const rms = Math.sqrt(s / x.length);
      const copy = new Float32Array(x);
      if (t.muted) { v.on = false; v.score = 0; frames = []; t.pre = []; return; }
      const ev2 = v.push(rms, t.speaker.audible);
      if (!v.on && ev2 === null) { t.pre.push(copy); if (t.pre.length > 8) t.pre.shift(); return; }
      if (ev2 === "start") {
        frames = t.pre.concat([copy]); t.pre = [];
        // Reinreden: laufende Antwort sofort abbrechen, das Gesagte merken (gegen Echo in der Abschrift)
        if (t.speaker.busy || t.ctl) { t.cutText = t.spoken || ""; interrupt(t); } else t.cutText = "";
        setState("hearing");
        return;
      }
      frames.push(copy);
      if (ev2 === "short") { frames = []; setState(t.speaker.busy ? "speaking" : "listening"); return; }
      if (ev2 === "end") { const speech = frames; frames = []; transcribe(t, wav(speech, rate)); }
    };
  }

  // Hat die Abschrift im Wesentlichen nur die eigene Stimme aufgefangen? Dann ignorieren.
  const words = s => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(w => w.length > 2);
  function isEcho(heard, spoken) {
    const h = words(heard), sp = new Set(words(spoken));
    if (!h.length || !sp.size) return false;
    return h.filter(w => sp.has(w)).length / h.length >= 0.7;
  }

  function interrupt(t) {
    t.speaker.stop();
    if (t.ctl) { t.ctl.abort(); t.ctl = null; }
    if (t.cur) { t.cur.classList.add("cut"); t.cur = null; }
  }

  async function transcribe(t, blob) {
    setState("transcribing");
    const form = new FormData(); form.append("audio", blob, "aufnahme.wav");
    let text = "";
    try { text = (await U().API.upload("/api/transcribe", form)).text || ""; }
    catch (e) { if (T === t) setState("listening", e.message); return; }
    if (T !== t) return;
    text = text.trim();
    if (!text || text.length < 2) { setState("listening"); return; }
    if (t.cutText && isEcho(text, t.cutText)) { t.cutText = ""; setState("listening", "Das war wohl meine eigene Stimme"); return; }
    t.cutText = "";
    log("you", text);
    say(t, { text });
  }

  async function say(t, body) {
    interrupt(t);
    const ctl = new AbortController(); t.ctl = ctl;
    const turn = ++t.turn;
    t.spoken = "";
    setState("thinking");
    let buf = "", full = "", line = null;
    try {
      const r = await fetch("/api/talk/" + enc(t.agent), { method: "POST", headers: { "X-Herdr-App": "1", "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin", signal: ctl.signal });
      if (!r.ok || !r.body) { const d = await r.json().catch(() => ({})); throw new Error(d.error || "Fehler " + r.status); }
      talkWho = r.headers.get("x-herdr-talk-engine") || "";
      const rd = r.body.getReader(), dec = new TextDecoder(); let rest = "";
      while (true) {
        const { done, value } = await rd.read(); if (done) break;
        rest += dec.decode(value, { stream: true });
        let i; while ((i = rest.indexOf("\n")) >= 0) {
          const l = rest.slice(0, i); rest = rest.slice(i + 1); if (!l.trim()) continue;
          const e = JSON.parse(l);
          if (turn !== t.turn) return;
          if (e.t === "delta") {
            full += e.v; buf += e.v;
            if (!line) { line = log("ai", ""); t.cur = line; }
            line.innerHTML = "<b>" + U().esc(aiWho()) + "</b> " + U().esc(full);
            const [ss, b] = takeSentences(buf, false); buf = b;
            for (const s of ss) { t.speaker.say(s); setState("speaking"); }
            t.spoken = full;
          } else if (e.t === "done") {
            const [ss] = takeSentences(buf, true); buf = "";
            for (const s of ss) { t.speaker.say(s); setState("speaking"); }
            if (!full && e.text) { line = log("ai", e.text); t.speaker.say(e.text); setState("speaking"); }
          } else if (e.t === "handoff") {
            log("sys", I18N.t("→ An den Agent: {text}", { text: e.v }), "handoff");
          } else if (e.t === "error") {
            log("sys", e.v, "err");
          }
        }
      }
    } catch (e) {
      if (e.name === "AbortError") return;
      if (T === t) { log("sys", e.message, "err"); setState("listening"); }
      return;
    } finally { if (t.ctl === ctl) t.ctl = null; if (t.cur === line && !t.speaker.busy) t.cur = null; }
    if (T === t && !t.speaker.busy) setState(t.muted ? "muted" : "listening");
    maybeDone();
  }

  // Agent fertig geworden, während wir reden: kurz Bescheid geben, sobald gerade nichts läuft
  function maybeDone() {
    const t = T; if (!t || !t.pendingDone || t.ctl || t.speaker.busy || t.state === "hearing" || t.state === "transcribing") return;
    t.pendingDone = false;
    say(t, { event: "agent_done" });
  }
  function onState(s) {
    const t = T; if (!t) return;
    const a = (s.agents || []).find(x => x.id === t.agent);
    if (!a) return;
    if (t.status === "working" && a.status !== "working") { t.pendingDone = true; log("sys", I18N.t(a.status === "blocked" ? "Der Agent wartet auf eine Freigabe." : "Der Agent ist fertig."), "info"); maybeDone(); }
    t.status = a.status;
  }

  // Bildschirm wach halten; das System gibt die Sperre beim Wechsel in den Hintergrund frei, beim Zurückkommen neu holen
  async function lockScreen(t) {
    if (!navigator.wakeLock || T !== t) return;
    try { const l = await navigator.wakeLock.request("screen"); if (T === t) t.lock = l; else l.release().catch(() => {}); } catch (_) {}
  }
  document.addEventListener("visibilitychange", () => { if (T && document.visibilityState === "visible" && (!T.lock || T.lock.released)) lockScreen(T); });

  function close() {
    const t = T; if (!t) return;
    T = null;
    try { t.speaker.stop(); } catch (_) {}
    if (t.ctl) t.ctl.abort();
    if (t.proc) t.proc.onaudioprocess = null;
    if (t.stream) t.stream.getTracks().forEach(x => x.stop());
    if (t.ctx) t.ctx.close().catch(() => {});
    if (t.lock) t.lock.release().catch(() => {});
    const el = $(".talk"); if (el) el.remove();
    if (t.release) t.release();
  }

  // Probehören in den Einstellungen
  function sample(text) { const s = Speaker(); s.say(text); }

  document.addEventListener("click", e => {
    const b = e.target.closest && e.target.closest("[data-talk-close], [data-talk-mute], [data-talk-skip]");
    if (!b || !T) return;
    if (b.hasAttribute("data-talk-close")) { close(); return; }
    if (b.hasAttribute("data-talk-skip")) { interrupt(T); setState(T.muted ? "muted" : "listening"); return; }
    if (b.hasAttribute("data-talk-mute")) {
      T.muted = !T.muted; b.classList.toggle("on", T.muted);
      if (T.state === "listening" || T.state === "muted" || T.state === "hearing") setState(T.muted ? "muted" : "listening");
    }
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && T) close(); });

  window.HerdrTalk = { open, close, onState, sample, _test: { wav, takeSentences, makeVad, isEcho } };
})();
