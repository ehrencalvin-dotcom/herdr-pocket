// Bun.serve trennt eine Anfrage, wenn 10 s lang nichts passiert (Voreinstellung). Für alle gilt deshalb das Maximum
// IDLE_TIMEOUT (255 s); Anfragen, die länger still rechnen dürfen (claude -p, git fetch, bun install, Agent starten,
// Gespräch, Vorschau und Browser mit SSE/Long-Poll), bekommen in main.ts srv.timeout(req, 0) und damit gar keins.
export const IDLE_TIMEOUT = 255;

const LONG = /^\/api\/(?:optimize|jobs\/optimize|jobs\/[^/]+\/run|brief\/summarize|settings\/ai\/test|update\/(?:check|apply)|report|transcribe|settings\/browser\/restart|agents\/restart-all|agents|search|costs|talk\/[^/]+|sessions\/[^/]+\/resume|sleeping\/[^/]+\/wake|agents\/[^/]+\/(?:config|restart|sleep|end|git\/push))$|^\/preview\/|^\/browser(?:\/|$)/;

export const isLongRequest = (pathname: string) => LONG.test(pathname);
