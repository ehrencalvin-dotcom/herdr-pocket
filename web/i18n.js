// Sprache der Oberfläche: Englisch als Standard, Deutsch umschaltbar (Einstellungen, auf jedem Gerät gemerkt).
// Die Texte stehen im Code auf Deutsch; lang-en.js ordnet ihnen die englische Fassung zu. Fehlt ein Eintrag,
// bleibt der deutsche Text stehen. Platzhalter: t("Noch {n} Minuten", { n: 5 }).
(function () {
  const KEY = "herdr-lang";
  let lang = "en";
  try { lang = localStorage.getItem(KEY) || "en"; } catch (_) {}
  if (lang !== "de") lang = "en";
  document.documentElement.lang = lang;
  const EN = window.I18N_EN || {};
  function t(s, vars) {
    let r = lang === "en" && Object.prototype.hasOwnProperty.call(EN, s) ? EN[s] : s;
    if (vars) r = r.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m));
    return r;
  }
  // Statische Texte im HTML: data-i18n (Inhalt), data-i18n-title, data-i18n-placeholder, data-i18n-aria
  function apply(root) {
    (root || document).querySelectorAll("[data-i18n]").forEach(el => { el.textContent = t(el.getAttribute("data-i18n")); });
    for (const [attr, target] of [["data-i18n-title", "title"], ["data-i18n-placeholder", "placeholder"], ["data-i18n-aria", "aria-label"]])
      (root || document).querySelectorAll("[" + attr + "]").forEach(el => el.setAttribute(target, t(el.getAttribute(attr))));
  }
  function set(l) { try { localStorage.setItem(KEY, l === "de" ? "de" : "en"); } catch (_) {} location.reload(); }
  window.I18N = { t, apply, set, get lang() { return lang; }, locale: () => (lang === "de" ? "de-DE" : "en-US") };
})();
