// Gespeicherte Prompt-Vorlagen: auf dem Server, damit sie auf jedem Gerät gleich sind (snippets.json)
export type Snippet = { id: string; title: string; text: string };
const MAX = 100, TITLE = 60, TEXT = 8000;

export function cleanSnippets(raw: unknown): Snippet[] {
  if (!Array.isArray(raw)) return [];
  const out: Snippet[] = [], ids = new Set<string>();
  for (const x of raw) {
    if (!x || typeof x !== "object") continue;
    const text = String((x as any).text ?? "").replace(/\r\n/g, "\n").slice(0, TEXT);
    if (!text.trim()) continue;
    const title = (String((x as any).title ?? "").replace(/\s+/g, " ").trim() || text.replace(/\s+/g, " ").trim()).slice(0, TITLE);
    let id = String((x as any).id ?? "");
    if (!/^[\w-]{1,40}$/.test(id) || ids.has(id)) id = crypto.randomUUID().slice(0, 12);
    ids.add(id);
    out.push({ id, title, text });
    if (out.length >= MAX) break;
  }
  return out;
}
