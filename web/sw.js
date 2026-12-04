// Service Worker: zeigt Push-Nachrichten, öffnet beim Antippen den Agent und beantwortet Freigaben direkt aus der Mitteilung.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

// Ohne Verbindung zum Server: statt der leeren Fehlerseite des Browsers eine kleine Seite, die es von selbst
// wieder versucht. Nur Seitenaufrufe der App; API, Vorschau und Dateien laufen unverändert am Worker vorbei,
// nichts wird zwischengespeichert.
function offlinePage() {
  const de = /^de\b/i.test(self.navigator.language || "");
  const t = de
    ? { title: "Keine Verbindung", text: "Der Server ist gerade nicht erreichbar. Die App versucht es gleich noch einmal.", btn: "Neu laden" }
    : { title: "No connection", text: "The server cannot be reached right now. The app will try again shortly.", btn: "Reload" };
  const html = '<!DOCTYPE html><html lang="' + (de ? "de" : "en") + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="color-scheme" content="light dark"><title>' + t.title + '</title>' +
    '<style>body{font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;box-sizing:border-box;text-align:center}' +
    'main{max-width:360px}h1{font-size:20px;margin:0 0 8px}p{margin:0 0 16px}button{font:inherit;font-weight:600;padding:10px 18px;border-radius:10px;border:1px solid currentColor;background:none;color:inherit;cursor:pointer}</style></head>' +
    '<body><main><h1>' + t.title + '</h1><p role="status">' + t.text + '</p><button type="button" onclick="location.reload()">' + t.btn + '</button></main>' +
    '<script>setTimeout(function(){location.reload()},15000);addEventListener("online",function(){location.reload()});</script></body></html>';
  return new Response(html, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.mode !== "navigate" || req.method !== "GET") return;
  const p = new URL(req.url).pathname;
  if (p.startsWith("/api/") || p.startsWith("/preview/") || p.startsWith("/browser")) return;
  e.respondWith(fetch(req).catch(() => offlinePage()));
});

// Texte des Workers in der Sprache des Geräts (die App-Einstellung kennt er nicht)
const isDe = () => /^de\b/i.test(self.navigator.language || "");
const swText = () => isDe()
  ? { approve: "Erlauben", deny: "Ablehnen", approved: "Erlaubt", denied: "Abgelehnt", failed: "Ging nicht, bitte in der App antworten" }
  : { approve: "Allow", deny: "Deny", approved: "Allowed", denied: "Denied", failed: "Did not work, please answer in the app" };

self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { title: "herdr", body: e.data ? e.data.text() : "" }; }
  const opts = {
    body: d.body || "",
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    tag: d.pane || "herdr",
    data: { pane: d.pane || "" },
  };
  // Freigabefrage mit sichtbarem Befehl: Erlauben und Ablehnen direkt an der Mitteilung
  if (d.actions === true && typeof d.hash === "string" && d.hash && d.pane) {
    const t = swText();
    opts.actions = [{ action: "approve", title: t.approve }, { action: "deny", title: t.deny }];
    opts.data.hash = d.hash;
    opts.requireInteraction = true;
  }
  e.waitUntil(Promise.all([self.registration.showNotification(d.title || "herdr", opts), setBadge(d)]));
});

// Zähler am App-Symbol: so viele Agents warten (vom Server mitgeschickt), bei älteren Servern nur ein Punkt für wartend.
// Ohne Badging-API (Firefox, ältere Browser) passiert nichts.
// badgeNow: zuletzt gesetzte Zahl (null: unbekannt), damit eine Antwort aus der Mitteilung den Zähler senken kann.
// Geht verloren, wenn der Browser den Service Worker beendet; die App setzt beim Öffnen ohnehin den richtigen Wert.
let badgeNow = null;
function setBadge(d) {
  const nav = self.navigator || {};
  try {
    if (typeof d.waiting === "number") {
      badgeNow = Math.max(0, d.waiting);
      if (d.waiting > 0 && nav.setAppBadge) return nav.setAppBadge(d.waiting).catch(() => {});
      if (d.waiting <= 0 && nav.clearAppBadge) return nav.clearAppBadge().catch(() => {});
    } else if (d.status === "blocked" && nav.setAppBadge) { badgeNow = null; return nav.setAppBadge().catch(() => {}); }
  } catch (_) {}
  return Promise.resolve();
}
// Eine Freigabe weniger offen: Zähler um 1 senken, bei 0 wegräumen
function badgeDown() {
  if (badgeNow == null || badgeNow <= 0) return Promise.resolve();
  badgeNow -= 1;
  return setBadge({ waiting: badgeNow });
}

async function openApp(pane) {
  const url = pane ? "/#agent-" + pane.replace(/:/g, "-") : "/";
  const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const c of all) {
    if ("focus" in c) { c.postMessage({ type: "open", pane }); return c.focus(); }
  }
  return self.clients.openWindow(url);
}

// Antwort auf die Freigabe an den Server; der Hash sorgt dafür, dass nur genau diese Frage beantwortet wird
async function answerFromNotification(pane, hash, approve) {
  const t = swText();
  let ok = false;
  try {
    const r = await fetch("/api/agents/" + encodeURIComponent(pane) + "/answer", {
      method: "POST", credentials: "same-origin",
      headers: { "content-type": "application/json", "X-Herdr-App": "1" },
      body: JSON.stringify({ hash, option: approve ? 1 : "esc" }),
    });
    ok = !!r && r.ok;
  } catch (_) { ok = false; }
  if (ok) return Promise.all([self.registration.showNotification(approve ? t.approved : t.denied, { icon: "/icon-192.png", badge: "/icon-192.png", tag: pane, data: { pane } }), badgeDown()]);
  await self.registration.showNotification(t.failed, { icon: "/icon-192.png", badge: "/icon-192.png", tag: pane, data: { pane } });
  return openApp(pane);
}

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const data = e.notification.data || {};
  const pane = data.pane || "";
  if ((e.action === "approve" || e.action === "deny") && pane && data.hash) {
    e.waitUntil(answerFromNotification(pane, data.hash, e.action === "approve"));
    return;
  }
  e.waitUntil(openApp(pane));
});
