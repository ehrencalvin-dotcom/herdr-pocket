// Bündelt Aufrufe: nach delayMs läuft fn einmal; kommen währenddessen neue Aufrufe, läuft fn danach genau noch einmal.
// Zwei Läufe überlappen nie, damit nie ein älterer Stand nach einem neueren ankommt.
export function coalesce(fn: () => Promise<void>, delayMs: number, onError: (e: unknown) => void = e => console.error(e)): () => void {
  let scheduled = false, running = false, again = false;
  const go = async () => {
    scheduled = false; running = true;
    try { await fn(); } catch (e) { onError(e); }
    running = false;
    if (again) { again = false; schedule(); }
  };
  function schedule() {
    if (running) { again = true; return; }
    if (scheduled) return;
    scheduled = true;
    setTimeout(go, delayMs);
  }
  return schedule;
}
