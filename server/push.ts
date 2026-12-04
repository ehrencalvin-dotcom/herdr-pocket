// Web Push: VAPID-Schlüssel, Abos und Regeln, wann eine Nachricht rausgeht.
import { tr, type Lang } from "./i18n.ts";
import webpush from "web-push";
import { readJson, writeJson, STATE_DIR, type Settings } from "./store.ts";
import type { Status } from "./model.ts";
import type { Dialog } from "./prompt.ts";

// status: neuer Zustand des Agents; waiting: so viele Agents warten gerade (Zähler am App-Symbol, Service Worker)
export type Payload = { title: string; body: string; pane: string; hash?: string; actions?: boolean; status?: Status; waiting?: number };
type Sub = { endpoint: string; keys: { p256dh: string; auth: string } };
type Sender = (sub: Sub, data: string) => Promise<unknown>;

// Ruhezeit 22:00 bis 7:00: dann nur noch Freigaben
// muted: Agent stummgeschaltet, dann nur noch Freigaben
export function shouldNotify(to: Status, s: Settings, now: Date, muted = false): boolean {
  if (to === "blocked") return !!s.notify.blocked;
  if (muted || (to !== "done" && to !== "working")) return false;
  if (!s.notify[to]) return false;
  const h = now.getHours();
  return !(s.quiet && (h >= 22 || h < 7));
}

export class PushHub {
  private subs: Sub[];
  constructor(private dir = STATE_DIR, private send: Sender = (sub, data) => webpush.sendNotification(sub, data, { TTL: 3600 })) {
    this.subs = readJson<Sub[]>("push-subs.json", [], dir);
  }
  count() { return this.subs.length; }
  subscribe(sub: Sub) {
    if (!sub?.endpoint?.startsWith("https://") || !sub.keys?.p256dh || !sub.keys?.auth) throw new Error("Ungültiges Abo");
    this.subs = this.subs.filter(s => s.endpoint !== sub.endpoint).concat([{ endpoint: sub.endpoint, keys: sub.keys }]);
    writeJson("push-subs.json", this.subs, this.dir);
  }
  async notifyAll(p: Payload) {
    const data = JSON.stringify(p);
    const gone: string[] = [];
    await Promise.all(this.subs.map(s => this.send(s, data).catch((e: any) => {
      if (e?.statusCode === 404 || e?.statusCode === 410) gone.push(s.endpoint);
      else console.error("Push fehlgeschlagen:", e?.statusCode || e?.message);
    })));
    if (gone.length) {
      this.subs = this.subs.filter(s => !gone.includes(s.endpoint));
      writeJson("push-subs.json", this.subs, this.dir);
    }
  }
}

const PUSH_TEXT: Record<string, string> = { blocked: "wartet auf dich", done: "ist fertig", working: "arbeitet" };
// Projekt und Status, nie Sitzungstitel. Bei einer Freigabe auf Wunsch (Einstellung notify.detail) der Befehl, gekürzt,
// und dann Knöpfe Erlauben/Ablehnen; ohne sichtbaren oder bei gekürztem Befehl keine Knöpfe, damit niemand blind freigibt.
// reply: letzte Antwort des Agents, bei "fertig" als Text der Mitteilung (nur mit notify.detail)
export function pushPayload(a: { id: string; project: string }, to: Status, lang: Lang = "de", d?: Dialog | null, detail = false, reply = ""): Payload {
  const p: Payload = { title: `${a.project} ${tr(PUSH_TEXT[to] || to, lang)}`, body: to === "blocked" ? tr("Freigabe nötig", lang) : "", pane: a.id, status: to };
  if (to === "done" && detail && reply) { const t = plainReply(reply); p.body = t.length > 160 ? t.slice(0, 159) + "…" : t; }
  if (to === "blocked" && d && detail) {
    const text = (d.detail || d.question || "").replace(/\s+/g, " ").trim();
    if (text) p.body = text.length > 160 ? text.slice(0, 159) + "…" : text;
    // Knöpfe nur, wenn der ganze Befehl in der Mitteilung steht: sonst könnte das Gefährliche hinter dem "…" stehen
    if (d.kind === "permission" && text && text.length <= 160) { p.hash = d.hash; p.actions = true; }
  }
  return p;
}

// Wartende Agents nach dem Wechsel von pane auf to; zählt pane genau einmal, auch wenn der Schnappschuss noch den alten Stand hat
export function waitingCount(agents: { id: string; status: string }[], pane: string, to: Status): number {
  return agents.filter(x => x.id !== pane && x.status === "blocked").length + (to === "blocked" ? 1 : 0);
}

// VAPID-Schlüssel einmal erzeugen und behalten
// subject: https-Adresse der App (oder mailto:), Pflicht für Web Push
export function setupVapid(subject: string): string {
  let k = readJson<{ publicKey: string; privateKey: string } | null>("vapid.json", null);
  if (!k) { k = webpush.generateVAPIDKeys(); writeJson("vapid.json", k); }
  webpush.setVapidDetails(subject, k.publicKey, k.privateKey);
  return k.publicKey;
}

// Markdown grob zu Klartext für eine Mitteilung: Codeblöcke weg, Links als Text, Auszeichnung und Zeilenumbrüche weg
export function plainReply(md: string): string {
  return md.replace(/```[\s\S]*?(```|$)/g, " ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*_~>#|]/g, "").replace(/\s+/g, " ").trim();
}
