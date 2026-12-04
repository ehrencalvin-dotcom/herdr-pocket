// Anzeigenamen sind unabhängig vom Ordner und werden ohne Berücksichtigung der Großschreibung verglichen.
export const nameKey = (name: string) => name.normalize("NFKC").toLocaleLowerCase();
export function cleanAgentName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return name && name.length <= 60 ? name : null;
}
