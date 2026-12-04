// Sprache der Oberfläche: Englisch als Standard, Deutsch umschaltbar (Einstellungen, auf jedem Gerät gemerkt).
// Die Texte stehen im Code auf Deutsch. lang-en.js ordnet ihnen die englische Fassung zu, und ein Beobachter tauscht
// sichtbare Texte und die Attribute title, placeholder und aria-label aus, sobald sie im Dokument erscheinen.
// Zuerst ganze Texte, sonst bekannte Teilstücke (Texte, die der Code mit Zahlen oder Namen zusammensetzt).
// Inhalte bleiben, wie sie sind: Chat, Terminal, Code, Diffs, Eingabefelder und Namen von Agents und Spaces. Inhalt steht in
// den Klassen von SKIP oder trägt data-noi18n; App-Texte innerhalb solcher Inhalte (Knöpfe an einer Antwort) tragen data-i18n.
// Texte, die der Code mit Zahlen oder Namen zusammensetzt, kommen fertig aus t() mit Platzhaltern.
(function () {
  const KEY = "herdr-lang";
  let lang = "en";
  try { lang = localStorage.getItem(KEY) || "en"; } catch (_) {}
  if (lang !== "de") lang = "en";
  document.documentElement.lang = lang;
  const EN = window.I18N_EN || {};
  const has = k => Object.prototype.hasOwnProperty.call(EN, k);
  const SKIP = ".msg-text,.msg-user,.term,.screenfeed,.codeblock,.dwrap,.tablewrap,.prt,.rp-body,.secret,.title,.space-h,.nm,pre,code,textarea,input,script,style,[data-noi18n]";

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
  // Für Code: t("Noch {n} Minuten", { n: 5 }). Zahlen in den Platzhaltern werden nach der Sprache formatiert.
  const loc = () => (lang === "de" ? "de-DE" : "en-US");
  const nf = {};
  function num(x, opts) {
    const k = JSON.stringify(opts || {});
    if (!nf[k]) try { nf[k] = new Intl.NumberFormat(loc(), opts); } catch (_) { nf[k] = { format: v => String(v) }; }
    return nf[k].format(x);
  }
  function t(s, vars) {
    let r = lang === "en" && has(s) ? EN[s] : s;
    if (vars) r = r.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined ? m : typeof vars[k] === "number" ? num(vars[k]) : vars[k]));
    return r;
  }
  // Einzahl oder Mehrzahl: pl(3, "{n} Datei", "{n} Dateien")
  const pl = (n, one, other, vars) => t(n === 1 ? one : other, Object.assign({ n }, vars));

  const done = new WeakMap();
  // Übersprungen, wenn ein Inhalt (SKIP) das Element umschließt, außer ein data-i18n liegt näher dran als der Inhalt
  const skip = el => {
    const s = el && el.closest && el.closest(SKIP);
    if (!s) return false;
    const k = el.closest("[data-i18n]");
    return !(k && k !== s && s.contains(k));
  };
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
    if (root.nodeType === 1) {
      attrs(root);
      if (skip(root)) {
        root.querySelectorAll("[title],[placeholder],[aria-label]").forEach(attrs);
        root.querySelectorAll("[data-i18n]").forEach(k => { if (!skip(k)) for (let c = k.firstChild; c; c = c.nextSibling) walk(c); });
        return;
      }
    }
    else if (root.nodeType !== 9 && root.nodeType !== 11) return;
    for (let c = root.firstChild; c; c = c.nextSibling) walk(c);
  }
  function apply(root) { if (lang === "en") walk(root || document.body); }

  if (lang === "en") {
    const start = () => {
      walk(document.body);
      document.title = tr(document.title);
      // Festgehalten am body: ohne Referenz darf die Speicherbereinigung den Beobachter einsammeln
      document.body._i18nObserver = new MutationObserver(list => {
        // Fehler bei einem Knoten dürfen die übrigen Änderungen nicht liegen lassen
        for (const m of list) {
          try {
            if (m.type === "characterData") textNode(m.target);
            else if (m.type === "attributes") attrs(m.target);
            else m.addedNodes.forEach(walk);
          } catch (e) { console.error("i18n:", e && e.message); }
        }
      });
      document.body._i18nObserver.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    };
    if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);
  }

  function set(l) { try { localStorage.setItem(KEY, l === "de" ? "de" : "en"); } catch (_) {} location.reload(); }
  window.I18N = { t, tr, pl, num, apply, set, get lang() { return lang; }, locale: loc };
})();
