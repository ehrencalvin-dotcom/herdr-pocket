// Sprache der Oberfläche: Englisch als Standard, Deutsch umschaltbar (Einstellungen, auf jedem Gerät gemerkt).
// Die Texte stehen im Code auf Deutsch. lang-en.js ordnet ihnen die englische Fassung zu, und ein Beobachter tauscht
// sichtbare Texte und die Attribute title, placeholder und aria-label aus, sobald sie im Dokument erscheinen.
// Zuerst ganze Texte, sonst bekannte Teilstücke (Texte, die der Code mit Zahlen oder Namen zusammensetzt).
// Inhalte bleiben, wie sie sind: Chat, Terminal, Code, Diffs, Eingabefelder und Namen von Agents und Spaces.
(function () {
  const KEY = "herdr-lang";
  let lang = "en";
  try { lang = localStorage.getItem(KEY) || "en"; } catch (_) {}
  if (lang !== "de") lang = "en";
  document.documentElement.lang = lang;
  const EN = window.I18N_EN || {};
  const has = k => Object.prototype.hasOwnProperty.call(EN, k);
  const SKIP = ".msg-text,.msg-user,.msg-bash,.term,.screenfeed,.codeblock,.codewrap,.diff,.tablewrap,.compact,.thinking,.ask,.opts,.gcommit,.prt,.rp-body,.rp-diag,.secret,.title,.space-h,.nm,pre,code,textarea,input,script,style,[data-noi18n]";

  // Teilstücke, längste zuerst; an Wortgrenzen nur, wenn das Stück dort mit einem Buchstaben beginnt oder endet
  let frag = null;
  function fragments() {
    if (frag !== null) return frag;
    // Einzelne Wörter erst ab 4 Buchstaben als Teilstück (sonst träfe z. B. "aus" zu viel), ganze Wendungen immer
    const keys = Object.keys(EN).filter(k => EN[k] !== k && !k.includes("{") && (/\s/.test(k.trim()) ? k.trim().length >= 3 : k.trim().length >= 4)).sort((a, b) => b.length - a.length);
    if (!keys.length) return (frag = false);
    const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const L = /^\p{L}/u, R = /\p{L}$/u;
    frag = new RegExp(keys.map(k => (L.test(k) ? "(?<!\\p{L})" : "") + esc(k) + (R.test(k) ? "(?!\\p{L})" : "")).join("|"), "gu");
    return frag;
  }

  // Satzbau, den Teilstücke nicht abbilden: "vor 5 Min" wird "5 min ago"
  const UNIT = { Min: "min", Std: "hr", Sek: "s", Tag: "day", Tagen: "days", Tage: "days", Woche: "week", Wochen: "weeks", Monat: "month", Monaten: "months" };
  const PATTERNS = [
    [/^vor (\d+) (Min|Std|Sek|Tag|Tagen|Tage|Woche|Wochen|Monat|Monaten)\.?$/, (_, n, u) => n + " " + UNIT[u] + " ago"],
    [/^in (\d+) (Min|Std|Sek|Tag|Tagen|Tage|Woche|Wochen)\.?$/, (_, n, u) => "in " + n + " " + UNIT[u]],
  ];
  // Ein Text: ganz bekannt, oder Teilstücke ersetzen. Leerraum am Rand bleibt.
  function tr(s) {
    if (lang !== "en" || !s) return s;
    const t = s.trim();
    if (!t) return s;
    if (has(t)) return s.replace(t, () => EN[t]);
    for (const [re, f] of PATTERNS) if (re.test(t)) return s.replace(t, () => t.replace(re, f));
    const re = fragments();
    return re ? s.replace(re, m => (has(m) ? EN[m] : m)) : s;
  }
  // Für Code: t("Noch {n} Minuten", { n: 5 })
  function t(s, vars) {
    let r = lang === "en" && has(s) ? EN[s] : s;
    if (vars) r = r.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m));
    return r;
  }

  const done = new WeakMap();
  const skip = el => !!(el && el.closest && el.closest(SKIP));
  function textNode(n) {
    if (done.get(n) === n.data || skip(n.parentElement)) return;
    const v = tr(n.data);
    if (v !== n.data) n.data = v;
    done.set(n, n.data);
  }
  const ATTRS = ["title", "placeholder", "aria-label"];
  function attrs(el) {
    if (skip(el) && !(el.matches && el.matches("input,textarea,select"))) return;
    for (const a of ATTRS) {
      const v = el.getAttribute && el.getAttribute(a);
      if (v) { const w = tr(v); if (w !== v) el.setAttribute(a, w); }
    }
  }
  function walk(root) {
    if (root.nodeType === 3) return textNode(root);
    if (root.nodeType === 1) { attrs(root); if (root.matches(SKIP)) { root.querySelectorAll("[title],[placeholder],[aria-label]").forEach(attrs); return; } }
    else if (root.nodeType !== 9 && root.nodeType !== 11) return;
    for (let c = root.firstChild; c; c = c.nextSibling) walk(c);
  }
  function apply(root) { if (lang === "en") walk(root || document.body); }

  if (lang === "en") {
    const start = () => {
      walk(document.body);
      document.title = tr(document.title);
      new MutationObserver(list => {
        // Fehler bei einem Knoten dürfen die übrigen Änderungen nicht liegen lassen
        for (const m of list) {
          try {
            if (m.type === "characterData") textNode(m.target);
            else if (m.type === "attributes") attrs(m.target);
            else m.addedNodes.forEach(walk);
          } catch (e) { console.error("i18n:", e && e.message); }
        }
      }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    };
    if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);
  }

  function set(l) { try { localStorage.setItem(KEY, l === "de" ? "de" : "en"); } catch (_) {} location.reload(); }
  window.I18N = { t, tr, apply, set, get lang() { return lang; }, locale: () => (lang === "de" ? "de-DE" : "en-US") };
})();
