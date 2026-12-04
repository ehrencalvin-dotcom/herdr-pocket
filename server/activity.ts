// Verlauf der Statuswechsel (letzte 500), für den Tab Aktivität.
import { readJson, writeJson } from "./store.ts";
import type { Status } from "./model.ts";

export type Entry = { t: string; s: Status | "end" | "sleep" | "push" | "commit" | "update" | "notify" | "answer"; pane: string; project: string; w: string; d: string };
const MAX = 500;
const FILE = "activity.json";

export const LABEL: Record<string, string> = { blocked: "Wartet auf Freigabe", done: "Fertig", working: "Arbeitet", idle: "Bereit", end: "Beendet", sleep: "Schlafen gelegt", push: "Gepusht", commit: "Commit", discard: "Änderung verworfen", notify: "Mitteilung vom Agent", answer: "Beantwortet" };

export class Activity {
  private list: Entry[] = readJson<Entry[]>(FILE, []);
  add(e: Omit<Entry, "t"> & { t?: string }): Entry {
    const entry = { t: e.t || new Date().toISOString(), ...e } as Entry;
    this.list.unshift(entry);
    if (this.list.length > MAX) this.list.length = MAX;
    writeJson(FILE, this.list);
    return entry;
  }
  recent(n = 200): Entry[] { return this.list.slice(0, n); }
}

// Protokoll der Antworten auf Fragen und Freigaben (wer hat wann was erlaubt)
export function answerLabel(option: unknown, text?: string): string {
  if (typeof text === "string") return "Antwort geschrieben";
  if (option === "esc") return "Abgelehnt";
  if (option === "submit") return "Antwort abgeschickt";
  return "Option " + Number(option) + " gewählt";
}

// Export als JSON Lines, älteste zuerst
export function toJsonl(entries: Entry[]): string {
  return [...entries].reverse().map(e => JSON.stringify(e)).join("\n") + "\n";
}
