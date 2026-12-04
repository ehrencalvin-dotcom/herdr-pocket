// herdr App: HTTP-API, WebSocket und statische Dateien.
import { DialogWatch } from "./dialogwatch.ts";
import { usageView, limitAlerts, sendAt, usageFor } from "./usage.ts";
import { cleanSnippets } from "./snippets.ts";
import { diagnose, render as renderCheck } from "./doctor.ts";
import { ensureAgentToken, agentAuthOk, NotifyLimit } from "./agentapi.ts";
import { parseTip, tipInfo, tipStoreFile } from "./tip.ts";
import { createProject, ProjectError } from "./projects.ts";
import { faviconSvg, versionPage } from "./assets.ts";
import { AppIcons, IconError, iconLetter, manifestFor, ICON_SIZES, type IconSize } from "./appicon.ts";
import { statSync, statfsSync, mkdirSync, readFileSync, readdirSync } from "fs";
import { homedir } from "os";
import { join, extname, normalize } from "path";
import { Poller } from "./poller.ts";
import { Actions, ActionError } from "./actions.ts";
import { PromptQueue } from "./queue.ts";
import { Activity, LABEL, answerLabel, toJsonl } from "./activity.ts";
import { readSession, transcriptPath, type SessionInfo } from "./transcript.ts";
import { readAgentLog, agentLogMtime, searchCodex, searchOpencode, agentSessionExists, codexSessionFallback, codexSessionFits, codexUsage } from "./agentlogs.ts";
import { codexModels } from "./codexmodels.ts";
import { catalogs, catalogOf, pick, CLAUDE_MODELS, defaultForArea, withGlobalModel, type ModelArea, type ModelDefaults } from "./models.ts";
import { nextTip, answerTip } from "./agenttips.ts";
import { describeDrop, matchSent, pruneDismissed } from "./dropped.ts";
import { sessionUsage } from "./cost.ts";
import { accessVerifier } from "./auth.ts";
import { allowedHosts, hostOk, originOk, pageHeaders, checkCsrf as csrfOk, clientIp, behindTunnel, shareOk } from "./security.ts";
import { loadConfig, ConfigError } from "./config.ts";
import { imagePath, imageName } from "./images.ts";
import { MAX_UPLOAD, saveUpload, uploadPath } from "./uploads.ts";
import { cleanOld, usage as storageUsage } from "./cleanup.ts";
import { JobStore, JobError, sendTelegram, runMessage, optimizePrompt, type Spawn } from "./jobs.ts";
import { matchRoute } from "./route.ts";
import { IntegError, telegramOf, telegramView, saveTelegram, telegramToken, telegramGroups, saveTelegramGroup, removeTelegramGroup, telegramChatTitle, TG_CHAT_RE, ttsOf, ttsView, saveTts, talkModel, talkEngine, speech } from "./integ.ts";
import { Talk, startClaude, systemPrompt, feedSince, tasksToForward } from "./talk.ts";
import { loadSmtp, saveSmtp, smtpPass, sendMail, MailError } from "./mail.ts";
import { loadAi, saveAi, aiKey, pickProvider, PROVIDERS, type Provider, canRunJobs, JOB_ENGINES, complete as aiComplete, talkStarter, runCodexJob, runOpencodeJob, AiError, type Ctx as AiCtx, type Ask } from "./ai.ts";
import { transcribe, MAX_AUDIO, TranscribeError } from "./transcribe.ts";
import { voiceProvider, voiceView, saveVoice, VoiceError } from "./voice.ts";
import { browserStatus, setMcp, restartBrowser, toolPath, BrowserCtlError, type Run } from "./browserctl.ts";
import { pinKey, setPin, isPinned, followSessions, type PaneSessions } from "./pins.ts";
import { markSeen, isSeen } from "./seen.ts";
import { pickSleepers, addSleeper, dropAwake, RESUME_KINDS, SLEEP_HOURS, DEFAULT_SLEEP_HOURS, type Sleeper } from "./sleep.ts";
import { prepareClaude } from "./claudeprep.ts";
import { parseAuth, parsePanel, parseSpinner, parseWelcome, type Welcome } from "./prompt.ts";
import { listCommands, type Cmd } from "./commands.ts";
import { STATE_DIR, ensureDir, readJson, writeJson, DEFAULT_SETTINGS, type Settings, cleanName } from "./store.ts";
import { call } from "./herdr.ts";
import { browserHealth, subPath, proxyHttp, isUpgrade, protocolsOf, targetUrl, openBridge, type Bridge } from "./browser.ts";
import { PushHub, setupVapid, shouldNotify, pushPayload as basePayload, waitingCount } from "./push.ts";
import { addWorktree, dropWorktree, WorktreeError } from "./worktree.ts";
import { handoffCommand } from "./handoff.ts";
import { gitInfo, fileDiff, push as gitPush, commit as gitCommit, discard as gitDiscard, GitError, type Exec } from "./git.ts";
import { PreviewGate, previewOrigin, previewHostRoute } from "./previewhost.ts";
import { parseSs, matchPreviews, procCwd, parsePath as previewPath, cookiePort, previewCookie, proxyPreview, upstreamOf, type Preview } from "./preview.ts";
import { activitySince, commitsSince, briefSince, summarize, summaryKey, cachedSummary, mapLimit, type BriefItem, type BriefSource } from "./brief.ts";
import { searchTranscripts, SearchError } from "./search.ts";
import { runCmd } from "./proc.ts";
import { coalesce } from "./coalesce.ts";
import { keepOnly } from "./bounded.ts";
import { isLongRequest, IDLE_TIMEOUT } from "./longreq.ts";
import { CostIndex } from "./costs.ts";
import { readTail } from "./transcript.ts";
import type { Agent, Status } from "./model.ts";
import { lookForQuestion, homeOf } from "./model.ts";
import { checkUpdate, applyUpdate, blocker, UpdateError, type UpdateInfo } from "./update.ts";
import { redact, prepare, submit, ghReady, newIssueUrl, ReportError, kindOf } from "./bugreport.ts";
import { hostname, userInfo } from "os";
import { LocalAuth, AuthError } from "./localauth.ts";
import { tr, setAppLang } from "./i18n.ts";
import { qrSvg } from "./qr.ts";
import { makeExport, readExport, applyImport, BackupError } from "./backup.ts";
import { githubRepo } from "./update.ts";
import { checkReleaseImage, checkReleaseGit, channelFor } from "./release.ts";
import { appState, checkPrUpdate, canTestPrs, listPrs, switchPr, leavePr, guardReady, unitOf, markHealthy, takeRollback, readMarker, worktreeLock, viewState, isHealthy, aliveFromThisBoot, switchGate, HEALTHY_AFTER, PR_CHANGED, type AppState } from "./prtest.ts";
import { dockerMode, checkImageUpdate, applyImageUpdate, restartAgents, syncBusy } from "./dockerops.ts";
import { ctlRequest, ctlAvailable, ctlFailure } from "./ctlclient.ts";
import { BrowserPower, PowerError } from "./browserpower.ts";
import { Accounts, AccountError, ACCOUNT_PROVIDERS, type AccountProvider } from "./accounts.ts";
import { setupSteps, setupDone, markSetupDone, shouldShow } from "./setup.ts";
import { loadFeatures, saveFeatures, availability, answersState, setAnswers, usageState, setUsage, tipsState, setTips } from "./features.ts";

const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 7683);
const DEV = process.env.HERDR_APP_DEV === "1" && HOST === "127.0.0.1";
const WEB = join(import.meta.dir, "../web");
let CFG!: ReturnType<typeof loadConfig>;
try { CFG = loadConfig(process.env, homedir(), DEV); }
catch (e) { if (e instanceof ConfigError) { console.error("Konfiguration: " + e.message); process.exit(1); } throw e; }
const ORIGIN = CFG.origin;
// Host-Header, unter denen die App antwortet (gegen DNS Rebinding), und Origin-Prüfung auch im lokalen Betrieb ohne ORIGIN
const ALLOWED_HOSTS = allowedHosts({ origin: ORIGIN, host: HOST, port: PORT, extra: process.env.HERDR_APP_ALLOWED_HOSTS });
const sameOrigin = (req: Request) => originOk(req, ORIGIN, ALLOWED_HOSTS);
// Vorschau der Dev-Server auf eigenem Host (empfohlen): dann nie im Origin der App
let PREVIEW_ORIGIN = "";
try { PREVIEW_ORIGIN = previewOrigin(process.env.HERDR_APP_PREVIEW_ORIGIN, ORIGIN); }
catch (e) { console.error("Konfiguration: " + (e as Error).message); process.exit(1); }
const PREVIEW_HOST = PREVIEW_ORIGIN ? new URL(PREVIEW_ORIGIN).host.toLowerCase() : "";
const PV_GATE = new PreviewGate();
const checkCsrf = (req: Request) => csrfOk(req, ORIGIN, ALLOWED_HOSTS);
const IMG_DIR = CFG.imageDir;
const BROWSER = CFG.browser;
const MAX_IMG = 25 * 1024 * 1024;
// Ordner, in dem die Projekte liegen (ein Unterordner je Projekt). ~ am Anfang wird aufgelöst.
const PROJECTS_ROOT = (process.env.HERDR_APP_PROJECTS || "~/src").replace(/^~(?=$|\/)/, homedir());
const UPLOAD_DIR = process.env.HERDR_APP_UPLOAD_DIR || join(STATE_DIR, "uploads");
// Sprachnachrichten: Anbieter aus den Einstellungen der App, sonst Groq mit dem Schlüssel aus dieser Datei (je Anfrage frisch gelesen)
const GROQ_KEY_FILE = process.env.HERDR_APP_GROQ_KEY_FILE;
// Befehle für die Browser-Einstellungen (docker, claude, npm): ohne Shell, mit Pfad zu ~/.local/bin und nvm
const nvmVersions = () => { try { return readdirSync(join(homedir(), ".nvm/versions/node")); } catch { return []; } };
const TOOL_ENV = { ...process.env, PATH: toolPath(homedir(), process.env.PATH || "/usr/bin:/bin", nvmVersions()) };
// Eingerichtete Bausteine (features.json vom Installationsassistenten, sonst erkannt); gilt bis zum Neustart der App
const whichTool = (c: string) => Bun.which(c, { PATH: TOOL_ENV.PATH });
let FEATURES = loadFeatures(STATE_DIR, homedir(), whichTool);
const APP_ROOT = join(import.meta.dir, "..");
// Docker-Betrieb: "image" (App aus dem Image, Update über ctl), "dev" (Quellordner eingehängt), null (ohne Docker)
const DOCKER = dockerMode(process.env);
const POCKET_REPO = process.env.HERDR_POCKET_REPO || "essendyx/herdr-pocket";
if (DOCKER) setInterval(() => { try { syncBusy(STATE_DIR, poller.snapshot.agents); } catch {} }, 3000);

// Letzte Warnungen und Fehler des Servers für Fehlermeldungen (nur im Speicher)
const LOG_RING: string[] = [];
for (const lvl of ["warn", "error"] as const) {
  const orig = console[lvl].bind(console);
  console[lvl] = (...a: any[]) => {
    try { LOG_RING.push(new Date().toISOString().slice(0, 19) + " " + lvl + " " + a.map(x => x instanceof Error ? (x.stack || x.message) : typeof x === "string" ? x : JSON.stringify(x)).join(" ").slice(0, 1500)); } catch {}
    if (LOG_RING.length > 60) LOG_RING.shift();
    orig(...a);
  };
}
const REDACT_CTX = { home: homedir(), user: (() => { try { return userInfo().username; } catch { return ""; } })(), host: hostname() };
const REPORT_REPO = process.env.HERDR_APP_REPORT_REPO || "essendyx/herdr-pocket";
async function reportRepo(): Promise<string> {
  const r = await exec(["git", "-C", APP_ROOT, "remote", "get-url", "origin"], { timeoutMs: 5000 });
  return (r.code === 0 && githubRepo(r.out)) || REPORT_REPO;
}
async function diagnostics(ua: string): Promise<string> {
  const v = async (cmd: string[]) => { const w = whichTool(cmd[0]); if (!w) return "fehlt"; const r = await exec([w, ...cmd.slice(1)], { timeoutMs: 8000 }); return (r.out || r.err).trim().split("\n")[0].slice(0, 80) || "?"; };
  const git = async (a: string[]) => (await exec(["git", "-C", APP_ROOT, ...a], { timeoutMs: 5000 })).out.trim();
  const os = (() => { try { return (readFileSync("/etc/os-release", "utf8").match(/^PRETTY_NAME="?([^"\n]*)/m) || [])[1] || ""; } catch { return ""; } })();
  const lines = [
    "App: " + (await git(["rev-parse", "--short", "HEAD"])) + " (" + (await git(["rev-parse", "--abbrev-ref", "HEAD"])) + ")",
    "System: " + [os, process.platform, process.arch].filter(Boolean).join(", ") + ", Bun " + Bun.version,
    "herdr: " + await v(["herdr", "--version"]),
    ...await Promise.all(FEATURES.kinds.map(async k => k + ": " + await v([k, "--version"]))),
    "Funktionen: " + JSON.stringify(FEATURES),
    "Zugang: " + (process.env.CF_ACCESS_TEAM_DOMAIN ? "cloudflare" : process.env.HERDR_APP_AUTH === "none" ? "vpn" : process.env.HERDR_APP_DEV ? "lokal" : "?"),
    "Browser des Nutzers: " + ua.slice(0, 200),
    "",
    "Letzte Warnungen und Fehler des Servers:",
    ...(LOG_RING.length ? LOG_RING.slice(-30) : ["(keine)"]),
  ];
  return lines.join("\n");
}
// Update: alle 30 Minuten auf GitHub nachsehen; Ergebnis geht an alle Apps
let update: UpdateInfo | null = null, updateErr = "", updateBusy = false, updateFailed = "";
let appSt: AppState | null = null;   // Zustand des App-Ordners aus der letzten Prüfung (nur ohne Docker)
// Gesundmeldung im PR-Test: eine Minute Laufzeit und einmal fertig geladene Oberfläche, was zuletzt eintritt, meldet
const STARTED_AT = Date.now();
const BOOT_ID = crypto.randomUUID();   // Startkennung dieses Prozesses, geht mit /api/update an die Seite
let uiAlive = false;
// Während eines Wechsels oder Zurück (updateBusy) nie gesund melden: der Marker gehört dann schon dem neuen Stand.
function tryHealthy() {
  if (DOCKER || updateBusy || !isHealthy(STARTED_AT, Date.now(), uiAlive) || !readMarker(STATE_DIR)) return;
  void appState(exec, APP_ROOT, STATE_DIR).then(s => { if (s.kind === "prtest" && !updateBusy) markHealthy(STATE_DIR); }).catch(e => console.error("Gesundmeldung:", e));
}
const updateView = () => ({ ...(update || {}), boot: BOOT_ID, state: viewState(DOCKER, appSt), lock: appSt?.lock ?? null, pr: appSt?.marker ? { number: appSt.marker.number, title: appSt.marker.title, state: update?.pr?.number === appSt.marker.number ? update.pr.state : undefined } : null, error: updateErr || undefined, failed: updateFailed || undefined, busy: updateBusy, blocker: update ? blocker(update) : null, available: !!update && update.behind > 0 && DOCKER !== "dev", docker: DOCKER, ctl: !!DOCKER && ctlAvailable(STATE_DIR) });
// Updates kommen nur aus Releases (server/release.ts). Ohne Docker zuerst der Zustand des App-Ordners: nur auf main
// gibt es Updates, auf einem fremden Zweig oder im PR-Test wird nicht geholt.
async function checkNow(): Promise<UpdateInfo> {
  let github = true;
  if (!DOCKER) {
    appSt = await appState(exec, APP_ROOT, STATE_DIR);
    if (appSt.kind === "prtest" && appSt.marker && !appSt.lock) {
      // Im PR-Test: Update heißt neuer Stand des PR; geschlossen oder gemergt ist kein Fehler
      const m = appSt.marker;
      const r = await checkPrUpdate(exec, APP_ROOT, POCKET_REPO, m);
      const dirty = !!(await exec(["git", "-C", APP_ROOT, "status", "--porcelain", "--untracked-files=no"], { timeoutMs: 10_000 })).out.trim();
      return { branch: appSt.branch, current: appSt.head, latest: r.latest, behind: r.behind, ahead: 0, dirty, commits: [], ci: r.ci, ciUrl: "", github: POCKET_REPO, checkedAt: Date.now(),
        channel: "release", release: null, version: null, newer: false, lock: null, pr: { number: m.number, title: m.title, state: r.prState } };
    }
    if (appSt.kind !== "production") {
      const where = appSt.branch && appSt.branch !== "HEAD" ? appSt.branch : appSt.head.slice(0, 7);
      return { branch: appSt.branch, current: appSt.head, latest: appSt.head, behind: 0, ahead: 0, dirty: false, commits: [], ci: "ok", ciUrl: "", github: null, checkedAt: Date.now(),
        channel: "release", release: null, version: null, newer: false, lock: appSt.lock, note: "Der App-Ordner steht auf " + where + ", Updates gibt es nur auf main" };
    }
    const o = await exec(["git", "-C", APP_ROOT, "remote", "get-url", "origin"], { timeoutMs: 10_000 }); github = o.code === 0 && !!githubRepo(o.out.trim());
  }
  const { channel, note } = channelFor(DOCKER, github);
  const u = channel === "release"
    ? (DOCKER === "image" ? await checkReleaseImage(process.env.HERDR_POCKET_COMMIT!, POCKET_REPO) : await checkReleaseGit(exec, APP_ROOT))
    : (DOCKER === "image" ? await checkImageUpdate(process.env.HERDR_POCKET_COMMIT!, POCKET_REPO) : await checkUpdate(exec, APP_ROOT));
  return { ...u, channel, lock: appSt?.lock ?? null, ...(note ? { note } : {}) };
}
// Wechsel auf den Kopf eines PRs (Endpunkt /api/prtest/switch und Update im PR-Test): frische Berechtigung, Wächter,
// Sperre, CI grün, dann switchPr mit dem geprüften Stand
async function prSwitch(number: number, sha: string): Promise<Response> {
  // Sperre sofort, vor dem ersten await: zwei gleichzeitige Anfragen dürfen nicht beide durchkommen
  if (updateBusy) return fail(409, "Update läuft schon");
  updateBusy = true;
  try {
    const gate = await switchGate(number, sha, { allowed: () => prAllowed(true), unit: unitOf, guardOk: u => guardReady(homedir(), u), lock: () => worktreeLock(exec, APP_ROOT) });
    if (gate instanceof UpdateError) throw gate;
    const unit = gate.unit;
    broadcast({ type: "update", data: updateView() });
    const pr = (await listPrs(exec, APP_ROOT, POCKET_REPO)).find(x => x.number === number);
    if (!pr) throw new UpdateError(409, "Diesen PR gibt es nicht mehr oder er ist geschlossen");
    if (pr.sha !== sha) throw new UpdateError(409, PR_CHANGED);
    if (pr.tooOld) throw new UpdateError(409, "Dieser PR ist zu alt zum Testen, erst auf main rebasen");
    if (pr.ci !== "ok") throw new UpdateError(409, "Die Tests auf GitHub sind für diesen PR nicht grün");
    const m = await switchPr(exec, { root: APP_ROOT, stateDir: STATE_DIR, repo: POCKET_REPO, bun: process.execPath, unit, number, expectSha: sha, title: pr.title });
    activity.add({ s: "update", pane: "", project: "herdr-pocket", w: "Testversion gestartet", d: "PR #" + m.number + " " + m.title });
    // Antwort noch rausschicken, dann beenden: systemd startet mit dem PR-Stand (Restart=on-failure)
    setTimeout(() => process.exit(75), 800);
    return json({ ok: true, marker: m, restarting: true });
  } catch (e: any) {
    updateBusy = false; broadcast({ type: "update", data: updateView() });
    if (e instanceof UpdateError) return fail(e.status, e.message);
    throw e;
  }
}
async function runUpdateCheck() {
  try { update = await checkNow(); updateErr = ""; } catch (e: any) { updateErr = e.message || "Prüfen ging nicht"; }
  broadcast({ type: "update", data: updateView() });
}
setTimeout(runUpdateCheck, 20_000);
setInterval(runUpdateCheck, 30 * 60_000);
// PR testen: Berechtigung (Schreibrecht des gh-Kontos auf POCKET_REPO, origin zeigt auf dieses Repo) eine Stunde
// im Speicher; schreibende Endpunkte fragen frisch (fresh = true)
let prPerm: { at: number; ok: boolean } | null = null;
async function prAllowed(fresh = false): Promise<boolean> {
  if (DOCKER || !FEATURES.gh) return false;
  if (!fresh && prPerm && Date.now() - prPerm.at < 60 * 60_000) return prPerm.ok;
  const o = await exec(["git", "-C", APP_ROOT, "remote", "get-url", "origin"], { timeoutMs: 10_000 });
  const ok = o.code === 0 && (githubRepo(o.out.trim()) || "").toLowerCase() === POCKET_REPO.toLowerCase() && await canTestPrs(exec, POCKET_REPO);
  // Nur Zusagen merken: nach einem Fehler (gh kurz nicht erreichbar, gerade angemeldet) beim nächsten Mal neu fragen
  prPerm = ok ? { at: Date.now(), ok } : null;
  return ok;
}
// Einrichtungsassistent: Konten von Claude, Codex und GitHub anmelden (die CLIs laufen wie die Agents unter TOOL_ENV)
const accounts = new Accounts({ env: TOOL_ENV, home: homedir() });
async function setupView() {
  const steps = setupSteps(FEATURES);
  const [acc, browser] = await Promise.all([Promise.all(steps.map(p => accounts.status(p))), browserView()]);
  const done = setupDone(STATE_DIR);
  return { show: shouldShow(done, acc), done, steps, accounts: acc, logins: Object.fromEntries(steps.map(p => [p, accounts.view(p)])), browser };
}
// Browser für die Agents aus der App an- und abschalten (nur im Docker-Betrieb: ctl startet den Chrome-Container)
const cdpReady = async () => { try { return (await fetch("http://127.0.0.1:" + (process.env.CDP_PORT || "9222") + "/json/version", { signal: AbortSignal.timeout(2000) })).ok; } catch { return false; } };
const power = DOCKER ? new BrowserPower({
  stateDir: STATE_DIR,
  // Der Download von Chrome (etwa 1,1 GB) kann bei langsamer Leitung dauern
  ctl: cmd => ctlRequest(STATE_DIR, cmd, undefined, 30 * 60_000),
  ready: cdpReady,
  after: async on => {
    saveFeatures(STATE_DIR, { browser: on });
    FEATURES = loadFeatures(STATE_DIR, homedir(), whichTool);
    // Einrichtung wie beim Start von herdr: trägt den MCP-Server browser bei Claude, Codex und opencode ein bzw. aus
    const r = await run(["pocket-setup"], 5 * 60_000);
    if (r.code !== 0) console.log("pocket-setup: " + r.out.slice(-500));
    scheduleState();
  },
}) : null;
async function browserView() {
  const x64 = process.arch === "x64";
  const available = !!DOCKER && x64 && !!BROWSER;
  const reason = !DOCKER ? "Nur mit der Docker-Installation" : !x64 ? "Chrome gibt es für Linux nur auf x86_64" : !BROWSER ? "install.sh erneut ausführen, dann lässt sich der Browser hier einschalten" : null;
  const on = available && FEATURES.browser;
  return { docker: !!DOCKER, available, reason, on, running: on ? await cdpReady() : false, job: power?.job() ?? null, ctl: !!DOCKER && ctlAvailable(STATE_DIR) };
}
const featureView = () => ({ docker: DOCKER, browserJob: power?.job() ?? null, browserX64: process.arch === "x64", features: FEATURES, avail: availability(homedir(), whichTool, !!BROWSER, STATE_DIR), answers: answersState(homedir(), FEATURES.kinds), usage: usageState(homedir()), tips: tipsState(homedir()) });
const run: Run = async (cmd, timeoutMs = 30_000) => {
  const r = await runCmd(cmd, { env: TOOL_ENV, timeoutMs });
  return { code: r.code, out: r.out + r.err };
};
const MCP_OUT = join(homedir(), ".cache/playwright-mcp");
// Wie run, aber stdout und stderr getrennt, mit Arbeitsordner und zusätzlichen Umgebungsvariablen (git, gh, claude -p)
const exec: Exec = async (cmd, o = {}) => {
  const r = await runCmd(cmd, { cwd: o.cwd, env: { ...TOOL_ENV, ...(o.env || {}) }, timeoutMs: o.timeoutMs ?? 30_000 });
  return { code: r.code, out: r.out, err: r.err };
};
const PROJECTS_DIR = join(homedir(), ".claude/projects");
// Kostenübersicht: alle Verläufe einmal im Hintergrund einlesen (ein paar Sekunden), danach nur Neues
const costIndex = new CostIndex(PROJECTS_DIR);
setTimeout(() => { costIndex.refresh().catch(e => console.error("Kosten:", e)); }, 15_000);

ensureDir();
// Ein Fehler in einem Hintergrund-Callback darf den Server nicht beenden
process.on("unhandledRejection", e => console.error("Unbehandelt:", e));
process.on("uncaughtException", e => console.error("Ausnahme:", e));
const poller = new Poller();
// Codex mit Hintergrunddienst meldet seine Sitzung ans falsche Fenster: dann selbst zuordnen (agentlogs.ts)
poller.sessionCheck = a => a.kind !== "codex" || codexSessionFits(a.sessionId!, [a.cwd, a.home]);
poller.sessionFallback = (a, all) => (a.kind === "codex" && (FEATURES.kinds || []).includes("codex") ? codexSessionFallback(a, all) : null);
const actions = new Actions(undefined as any, () => poller.snapshot);
let settings: Settings = { ...DEFAULT_SETTINGS, ...readJson<Partial<Settings>>("settings.json", {}) };
actions.beforeClaude = () => { prepareClaude(homedir(), PROJECTS_ROOT); };
// Ein Modellkatalog für alle Stellen, an denen ein Modell gewählt wird (models.ts)
// Abo-Verbrauch je Agent-Art (Senden nach dem Zurücksetzen, Warnung bei 80 und 95 Prozent)
const USAGE_SRC = { claude: () => usageView(readJson("usage.json", null)), codex: () => (FEATURES.kinds || []).includes("codex") ? codexUsage() : null };
const modelCatalogs = () => catalogs({ kinds: FEATURES.kinds || [], home: homedir(), localModel: FEATURES.localModel, apiModel: aiSettings.baseUrl ? aiSettings.model : "" });
const areaDefault = (area: ModelArea, opts: { engine?: string; engines?: string[] } = {}) => defaultForArea(modelCatalogs(), settings.modelDefaults, area, opts);
// Modell und Effort beim Start eines Agents (neuer Agent und "hier starten"): Ausdrückliches, sonst Vorgabe "Agenten"/"Allgemein"
// dieser KI, für Claude zuletzt Opus mit hohem Effort
const agentPick = (kind: string, model?: string, effort?: string) => {
  if (!model) { const d = areaDefault("agent", { engine: kind }); if (d) { model = d.model; effort = effort || d.effort; } }
  if (kind === "claude") { model = model || "opus"; effort = effort || "high"; }
  return { model, effort };
};
actions.catalogs = modelCatalogs;

// Aufräumen: angehängte Dateien und Bilder nach einer Frist (Vorgabe 30 Tage, 0 = nie), stündlich geprüft
const cleanupDays = () => { const d = Number(readJson<{ days?: number }>("storage.json", {}).days); return Number.isFinite(d) ? d : 30; };
const runCleanup = () => { try { const n = cleanOld(UPLOAD_DIR, IMG_DIR, cleanupDays()); if (n) console.log("Aufgeräumt: " + n + " alte Anhänge"); } catch (e) { console.error("Aufräumen:", e); } };
setTimeout(runCleanup, 60_000); setInterval(runCleanup, 3600_000);

// Geplante Aufträge: der Agent des Auftrags (Claude, Codex, opencode) im Ordner des Auftrags, Ergebnis per Telegram und Push
const jobSpawn: Spawn = (cmd, cwd, timeoutMs, env) => exec(cmd, { cwd, timeoutMs, env });
// Gruppe des Auftrags, sonst die Standardgruppe
const jobChat = (j: { tgChat?: string }) => j.tgChat || telegramOf(STATE_DIR)?.chat || "";
const jobs = new JobStore(STATE_DIR, jobSpawn, async (j, r) => {
  const done: string[] = [];
  if (j.telegram) {
    const token = telegramToken(STATE_DIR), chat = jobChat(j);
    if (!token || !chat) throw new Error("Telegram ist nicht eingerichtet");
    await sendTelegram(token, chat, runMessage(j, r)); done.push("telegram");
  }
  // E-Mail verschickt die App selbst (SMTP), egal welche KI den Auftrag ausgeführt hat
  if (j.email && FEATURES.mail) {
    const smtp = loadSmtp(STATE_DIR);
    if (smtp && smtpReady()) {
      const en = L() === "en";
      const text = (r.ok ? "" : tr("Der Auftrag ist fehlgeschlagen.", L()) + "\n\n") + (r.text || r.error || tr("(keine Ausgabe)", L())) + "\n\n-- \n" + appName() + ", " + (en ? "job “" : "Auftrag „") + j.name + "“, " + new Date(r.at).toLocaleString(en ? "en-US" : "de-DE");
      await sendMail(smtp, smtpPass(STATE_DIR), j.email.split(/[\s,;]+/).filter(Boolean), (r.ok ? "" : tr("Fehlgeschlagen: ", L())) + j.name, text, undefined, appName());
      done.push("mail");
    }
  }
  try { await pushHub.notifyAll({ title: tr(r.ok ? "Auftrag fertig: " : "Auftrag fehlgeschlagen: ", L()) + j.name, body: (r.text || r.error || "").slice(0, 180), pane: "" }); done.push("push"); } catch {}
  return done;
}, () => broadcastJobs(), undefined, (j): Record<string, string> => { const c = jobChat(j); return c ? { HERDR_TELEGRAM_CHAT: c } : {}; });
// Nur vollständig eingerichtet (mit Passwort, wenn ein Benutzer eingetragen ist); sonst schickt der Agent wie früher selbst
const smtpReady = () => { const s = loadSmtp(STATE_DIR); return !!s && (!s.user || !!smtpPass(STATE_DIR)); };
jobs.appMail = () => !!FEATURES.mail && smtpReady();
setInterval(() => jobs.tick(), 30_000);

// Hintergrund-KI (Stufe 3): Anbieter für Optimierer, Zusammenfassung, Gespräch und Aufträge, siehe ai.ts
let aiSettings = loadAi(STATE_DIR);
const aiProvider = () => pickProvider(aiSettings, FEATURES.kinds || ["claude"]);
// KI für einen Aufruf: ausdrücklich gewählt (Verbessern, Gespräch), sonst die Hintergrund-KI. Nur, was eingerichtet ist (Katalog).
const aiEngine = (want?: unknown, area: ModelArea = "optimize"): Provider | string => {
  const e = want ? String(want) : areaDefault(area)?.engine || aiProvider();
  if (!e) return "Kein KI-Anbieter eingerichtet";
  return catalogOf(modelCatalogs(), e) ? e as Provider : "Diese KI ist hier nicht eingerichtet";
};
const aiCtx = (engine?: Provider | null): AiCtx | null => { const provider = engine || aiProvider(); return provider ? { provider, settings: aiSettings, key: aiKey(STATE_DIR), spawn: jobSpawn } : null; };
// Für Claude eigene Aufrufe (claude -p); ask bei allen anderen
const aiAsk = (engine?: Provider | null) => { const c = aiCtx(engine); return c && c.provider !== "claude" ? (a: Ask) => aiComplete(c, a) : undefined; };
// Aufträge: jeder Auftrag hat seinen Agent (engine) mit Modell und Effort aus dem Katalog
const jobEngines = () => (FEATURES.kinds || []).filter(k => JOB_ENGINES.includes(k));
jobs.check = (engine, model, effort) => {
  if (!jobEngines().includes(engine)) return "Dieser Agent ist hier nicht eingerichtet";
  const cat = catalogOf(modelCatalogs(), engine);
  if (!cat) return "Unbekannter Agent";
  // Ohne Modell wird der Effort an dem Modell geprüft, das dann läuft (Vorgabe für Aufträge)
  const r = pick(model ? cat : withGlobalModel(cat, areaDefault("job", { engine: cat.engine })), { model, effort }, true);
  return typeof r === "string" ? r : { model: model ? r.model || "" : "", effort: effort ? r.effort || "" : "" };
};
jobs.defaultEngine = () => { const p = areaDefault("job", { engines: jobEngines() })?.engine || aiProvider(); return p && jobEngines().includes(p) ? p : jobEngines()[0] || "claude"; };
jobs.resolveModel = j => {
  const cat = catalogOf(modelCatalogs(), j.engine || "claude");
  const r = cat && pick(withGlobalModel(cat, areaDefault("job", { engine: cat.engine })), { model: j.model || undefined, effort: j.effort || undefined }, false);
  return r && typeof r !== "string" ? { ...j, model: r.model || "", effort: r.effort || "" } : j;
};
jobs.runner = (j, prompt, timeoutMs) => {
  const env: Record<string, string> = jobChat(j) ? { HERDR_TELEGRAM_CHAT: jobChat(j) } : {};
  const sp: Spawn = (cmd, cwd, t) => jobSpawn(cmd, cwd, t, env);
  // Modell inzwischen nicht mehr in der Liste (z. B. von Codex abgekündigt): Vorgabe statt Fehlschlag
  const cat = catalogOf(modelCatalogs(), j.engine);
  const r = cat ? pick(withGlobalModel(cat, areaDefault("job", { engine: cat.engine })), { model: j.model || undefined, effort: j.effort || undefined }, false) : { model: j.model || undefined, effort: j.effort || undefined };
  const mo = typeof r === "string" ? {} : r;
  if (j.engine === "codex") return runCodexJob(sp, prompt, j.cwd, timeoutMs, mo);
  if (j.engine === "opencode") return runOpencodeJob(sp, prompt, j.cwd, timeoutMs, mo.model);
  return Promise.resolve(null);
};
// Ältere Aufträge liefen über die Hintergrund-KI (Claude oder Codex): einmal so festschreiben
jobs.migrate(() => (aiProvider() === "codex" && jobEngines().includes("codex") ? "codex" : "claude"));
// Modell der Hintergrund-KI aus ihrem Katalog: strict für Auswahlen der Oberfläche, sonst Vorgabe statt Unbekanntem
function aiModel(want: unknown, strict: boolean, engine?: string | null, area: ModelArea = "optimize"): { model?: string; effort?: string } | string {
  const p = engine || aiProvider(); if (!p) return "Kein KI-Anbieter eingerichtet";
  const cat = catalogOf(modelCatalogs(), p);
  if (!cat) return {};
  return pick(withGlobalModel(cat, areaDefault(area, { engine: cat.engine })), { model: want ? String(want) : undefined }, strict);
}
const aiView = () => { const p = aiProvider(); return { ...aiSettings, hasKey: !!aiKey(STATE_DIR), effective: p, jobs: canRunJobs(FEATURES.kinds || []) }; };
function broadcastJobs() { const msg = JSON.stringify({ type: "jobs" }); for (const c of clients) { try { c.send(msg); } catch {} } }

// Gespräche je Agent; nach 10 Minuten ohne Nachricht beendet
const talks = new Map<string, Talk>();
const talkEng = new Map<string, string>();   // welche KI das Gespräch führt (für den Namen in der Oberfläche)
setInterval(() => { for (const [k, t] of talks) if (Date.now() - t.last > 10 * 60_000) { t.close(); talks.delete(k); } }, 60_000);

// Geteilte Inhalte (Teilen-Menü des Handys): bis zur Wahl des Agents eine Stunde aufgehoben
const shares = new Map<string, { at: number; title: string; text: string; url: string; files: { path: string; name: string; img: boolean }[] }>();
// Startauftrag, den ein blockierendes Terminal (z. B. Ordner-Vertrauen) aufhält: geht raus, sobald der Agent frei ist
actions.onPending = (pane, text, cwd) => { queue.push(pane, text, undefined, cwd || homeOf(agentOf(pane))); scheduleState(); };
const queue = new PromptQueue(join(STATE_DIR, "queue.json"));
// Agents, an die gerade eine Nachricht aus der Warteschlange geht (Statuswechsel und Wiederholung teilen sich das)
const delivering = new Set<string>();
const activity = new Activity();
// Sprache für Push-Nachrichten und Mails: die zuletzt in der App gewählte
const L = () => settings.lang || "en";
// Name der App (Einstellungen), auch Absendername von Mails
const appName = () => settings.name || "herdr";
const appIcons = new AppIcons(STATE_DIR);
setAppLang(L());
if (!SLEEP_HOURS.includes(settings.sleepHours)) settings.sleepHours = DEFAULT_SLEEP_HOURS;
let pins: string[] = readJson("pins.json", []);
// Stummgeschaltete Agents (Schlüssel wie beim Anheften): melden per Push nur noch Freigaben
let mutes: string[] = readJson("mutes.json", []);
// Gesendete "!"-Zeilen aus Codeblöcken: Sitzung|Zeile -> Zeitpunkt, damit jedes Gerät "Gesendet" anzeigt
const RUNSENT_MAX = 500;
let runSent: Record<string, number> = readJson("runsent.json", {});
const runSentKey = (a: Agent, line: string) => (a.sessionId || a.id) + "|" + line;
function markRunSent(a: Agent, line: string) {
  runSent[runSentKey(a, line)] = Date.now();
  const ks = Object.keys(runSent).sort((x, y) => runSent[y] - runSent[x]);
  for (const k of ks.slice(RUNSENT_MAX)) delete runSent[k];
  writeJson("runsent.json", runSent);
}
function runSentOf(a: Agent): Record<string, number> {
  const pre = (a.sessionId || a.id) + "|", out: Record<string, number> = {};
  for (const [k, v] of Object.entries(runSent)) if (k.startsWith(pre)) out[k.slice(pre.length)] = v;
  return out;
}
let seen: Record<string, number> = readJson("seen.json", {});
// Schlafende Agents: beendet, um RAM zu sparen, mit einem Tipp wieder aufzuwecken (siehe sleep.ts)
let sleeping: Sleeper[] = readJson("sleeping.json", []);
// Ausgeblendete oder erledigte verworfene Nachrichten (cache-tax), nach uuid des Verlaufseintrags
let dismissedDrops: Record<string, number> = pruneDismissed(readJson("dropped.json", {}));
function dropOf(a: Agent, i: SessionInfo | null) {
  const d = i?.dropped;
  if (!d || a.status === "working" || dismissedDrops[d.id]) return null;
  return { id: d.id, ...describeDrop(d.reason), msg: matchSent(actions.lastSent.get(a.id), d.at) };
}
export const hooks = { onStatus: [] as ((a: Agent, from: Status, to: Status, s: Settings) => void)[] };

let verify: ((r: Request) => Promise<{ email: string } | null>) | null = null;
if (CFG.auth.kind === "cloudflare") verify = accessVerifier(CFG.auth.issuer, CFG.auth.aud, CFG.auth.emails);
// Eigene Anmeldung: Sitzungs-Cookie nach Passwort plus TOTP oder Passkey
const LOCAL = CFG.auth.kind === "local" ? new LocalAuth(STATE_DIR, ORIGIN) : null;
if (LOCAL) {
  verify = async r => (LOCAL.check(r) ? { email: "" } : null);
  if (!LOCAL.configured()) console.error("Anmeldung: noch kein Passwort gesetzt. Auf dem Server: bun server/authcli.ts passwort");
}
// Ohne Anmeldung erreichbar: die Login-Seite und was sie braucht
const LOGIN_FILES = new Set(["/login.js", "/app.css", "/favicon.svg", "/favicon.ico", "/icon-192.png", "/icon-512.png", "/manifest.webmanifest", "/i18n.js", "/lang-en.js"]);
async function loginRoute(req: Request, url: URL, ok: boolean, ip: string): Promise<Response | null> {
  const p = url.pathname;
  if (req.method === "GET" && p === "/login") return ok ? new Response(null, { status: 302, headers: { location: "/" } }) : serveStatic("/login.html");
  if (req.method === "GET" && (LOGIN_FILES.has(p) || /^\/fonts\/[a-z0-9-]+\.woff2$/.test(p))) return serveStatic(p);
  if (!p.startsWith("/api/auth/") || req.method !== "POST" || ["/api/auth/logout-all"].includes(p) || p.startsWith("/api/auth/passkey/register") || p.startsWith("/api/auth/totp")) return null;
  if (!checkCsrf(req)) return fail(403, "Anfrage abgelehnt");
  const b: any = await req.json().catch(() => ({}));
  const ua = req.headers.get("user-agent") || "";
  const withCookie = (token: string) => new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "set-cookie": LOCAL!.cookie(token) } });
  try {
    if (p === "/api/auth/login") {
      const r = await LOCAL!.login(String(b.password || ""), b.code ? String(b.code) : undefined, b.ticket ? String(b.ticket) : undefined, ua, ip);
      return r.token ? withCookie(r.token) : json({ step: "totp", ticket: r.ticket });
    }
    if (p === "/api/auth/passkey/options") return json({ challenge: LOCAL!.challenge(), rpId: LOCAL!.rpId, passkeys: LOCAL!.status().passkeys.length });
    if (p === "/api/auth/passkey/login") return withCookie(await LOCAL!.passkeyLogin(b, ua, ip));
    if (p === "/api/auth/logout") { LOCAL!.logout(req); return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json; charset=utf-8", "set-cookie": LOCAL!.clearCookie() } }); }
  } catch (e) { if (e instanceof AuthError) return e.totp === undefined ? fail(e.status, e.message) : json({ error: e.message, totp: e.totp }, e.status); throw e; }
  return null;
}

// Verlaufsdaten je Agent, zwischengespeichert nach Änderungszeit der Datei
const sessions = new Map<string, { mtime: number; info: SessionInfo | null }>();
function mtimeOf(a: Agent): number {
  if (!a.sessionId) return 0;
  if (a.kind === "codex" || a.kind === "opencode") return agentLogMtime(a.kind, a.sessionId);
  try { return statSync(transcriptPath(a.cwd, a.sessionId)).mtimeMs; } catch { return 0; }
}
async function session(a: Agent): Promise<SessionInfo | null> {
  const m = mtimeOf(a);
  const c = sessions.get(a.id);
  if (c && c.mtime === m) return c.info;
  let info: SessionInfo | null = null;
  try {
    if (a.sessionId && m) info = a.kind === "codex" || a.kind === "opencode" ? await readAgentLog(a.kind, a.sessionId, a.cwd) : await readSession(a.cwd, a.sessionId);
  } catch (e) { console.error("Verlauf:", e); }
  sessions.set(a.id, { mtime: m, info });
  return info;
}

// Tipps des Plugins "You should know": Datei nur neu lesen, wenn sie sich geändert hat
const TIP_FILE = tipStoreFile();
let tipMtime = -1, usageMtime = 0;
function tipMtimeNow() { try { return TIP_FILE ? statSync(TIP_FILE).mtimeMs : 0; } catch { return 0; } }

const readVisible = async (id: string): Promise<string> => (await call("pane.read", { pane_id: id, source: "visible" }).catch(() => null))?.read?.text ?? "";

const cmdCache = new Map<string, { at: number; list: Cmd[] }>();
// Startbildschirm neuer Claude-Sitzungen (noch kein Verlauf): Modell und Effort stehen nur dort, 10 s zwischengespeichert
// Modell/Effort aus dem App-Menü: Claude startet mit --model neu, schreibt das aber erst mit der nächsten Antwort in den Verlauf.
// Bis dahin gilt die Wahl aus dem Menü, danach wieder der Verlauf.
const cfgSet = new Map<string, { model: string | null; effort: string | null; at: number }>();
function cfgOf(sid: string | null, i: { cfgAt: number } | null | undefined, k: "model" | "effort"): string | null {
  const c = sid ? cfgSet.get(sid) : undefined;
  return c && c[k] && c.at > (i?.cfgAt ?? 0) ? c[k] : null;
}
const welcomeCache = new Map<string, { at: number; w: Welcome | null }>();
async function welcomeOf(id: string): Promise<Welcome | null> {
  const c = welcomeCache.get(id);
  if (c && Date.now() - c.at < 10_000) return c.w;
  const w = parseWelcome(await readVisible(id));
  welcomeCache.set(id, { at: Date.now(), w });
  return w;
}
// Fenstertitel "Claude Code" sagt nichts, dann lieber den Projektnamen zeigen
const plainTitle = (t: string) => /^[^\p{L}]*claude( code)?[^\p{L}]*$/iu.test(t) ? "" : t;
async function stateJson() {
  const s = poller.snapshot;
  const agents = await Promise.all(s.agents.map(async (a: Agent) => {
    const i = await session(a);
    const hidden = lookForQuestion(a, !!i?.openTool);
    if (hidden) maybeBlocked.add(a.id); else maybeBlocked.delete(a.id);
    const dialog = a.status === "blocked" || hidden ? await actions.dialog(a.id).catch(() => null) : null;
    if (hidden && dialog) a = { ...a, status: "blocked" };
    const tip = tipInfo(TIP_FILE, a.sessionId);
    const lastActive = i?.last || mtimeOf(a) || null;
    // Token-Verbrauch der Sitzung samt Subagents; liest nur, was seit dem letzten Mal dazugekommen ist
    const tp = a.kind === "claude" && a.sessionId && mtimeOf(a) ? transcriptPath(a.cwd, a.sessionId) : "";
    const welcome = !i && a.kind === "claude" ? await welcomeOf(a.id) : null;
    const usage = tp ? await sessionUsage(tp, tp.replace(/\.jsonl$/, "") + "/subagents").catch(() => null) : null;
    return { ...a, title: plainTitle(a.title), welcome, usage, pinned: isPinned(pins, a), muted: isPinned(mutes, a), seen: isSeen(seen, { ...a, lastActive }), dialog, tip, lastActive, browserAt: i?.browserAt ?? 0, ctx: i?.ctx ?? 0, model: cfgOf(a.sessionId, i, "model") ?? i?.model ?? welcome?.modelId ?? null, effort: cfgOf(a.sessionId, i, "effort") ?? i?.effort ?? welcome?.effort ?? null, mode: i?.mode ?? null, plan: i?.plan ?? [], subs: i?.subs ?? 0, queue: queue.list(a.id), hasHistory: !!i, handoff: handoffCommand(a.kind, homeOf(a) || a.cwd, a.sessionId) };
  }));
  return { ...s, agents, sleeping: sleeping.map(x => ({ ...x, pinned: pins.includes(x.sessionId) })), browser: !!BROWSER && FEATURES.browser, features: FEATURES, ai: { provider: aiProvider(), jobs: canRunJobs(FEATURES.kinds || []) }, previews, previewOrigin: PREVIEW_ORIGIN, voice: !!voiceProvider(STATE_DIR, GROQ_KEY_FILE), usage: usageView(readJson("usage.json", null)), usageCodex: (FEATURES.kinds || []).includes("codex") ? codexUsage() : null };
}

// WebSocket-Verteilung
const clients = new Set<any>();
function broadcast(msg: unknown) {
  const t = JSON.stringify(msg);
  for (const c of clients) { try { c.send(t); } catch {} }
}
// Nie zwei stateJson gleichzeitig: sonst kann ein älterer Stand als letzter an die Apps gehen
const scheduleState = coalesce(async () => { broadcast({ type: "state", data: await stateJson() }); }, 50, e => console.error("Zustand:", e));
poller.addEventListener("snapshot", scheduleState);
// Wartende Agents: ändert sich die Frage ohne Statuswechsel (Teilfragen), sofort neu verteilen
const dialogWatch = new DialogWatch();
// Agents, bei denen herdr nicht "wartet" meldet, aber ein Werkzeug offen ist (siehe stateJson)
const maybeBlocked = new Set<string>();
let dialogBusy = false;
const trusted = new Set<string>();
setInterval(async () => {
  if (dialogBusy) return; dialogBusy = true;
  try {
    const blocked = poller.snapshot.agents.filter(a => a.status === "blocked" || maybeBlocked.has(a.id));
    dialogWatch.keepOnly(blocked.map(a => a.id));
    let changed = false;
    for (const a of blocked) {
      const d = await actions.dialog(a.id).catch(() => null);
      // Ordner-Vertrauen nur auf ausdrücklichen Wunsch (Einstellung) selbst bestätigen, sonst als Karte zeigen
      if (settings.autoTrust && d && d.kind === "trust" && !trusted.has(a.id + d.hash)) {
        trusted.add(a.id + d.hash);
        if (await actions.autoTrust(a.id).catch(() => false)) { console.log("Ordner-Vertrauen bestätigt:", a.id, d.detail); changed = true; continue; }
      }
      if (dialogWatch.update(a.id, d ? d.hash : null)) { changed = true; broadcast({ type: "feed", pane: a.id }); }
    }
    if (changed) scheduleState();
  } finally { dialogBusy = false; }
}, 1000);

// Verläufe beobachten: geänderte Datei heißt neuer Feed
let codexUsageKey = "";
const lastMtime = new Map<string, number>();
const lastSid = new Map<string, string>();
setInterval(() => {
  const um = (() => { try { return statSync(join(STATE_DIR, "usage.json")).mtimeMs; } catch { return 0; } })();
  if (um !== usageMtime) { usageMtime = um; scheduleState(); usageAlerts(); }
  // Codex-Abo: steht in der neuesten Verlaufsdatei, bei Änderung neu senden
  if ((FEATURES.kinds || []).includes("codex")) { const cu = JSON.stringify(codexUsage()); if (cu !== codexUsageKey) { codexUsageKey = cu; scheduleState(); usageAlerts(); } }
  const tm = tipMtimeNow();
  if (tm !== tipMtime) { const first = tipMtime < 0; tipMtime = tm; if (!first) { scheduleState(); for (const a of poller.snapshot.agents) broadcast({ type: "feed", pane: a.id }); } }
  for (const a of poller.snapshot.agents) {
    // Neustart oder /clear: herdr meldet kurz keine Sitzung. Kommt sie wieder, ohne dass der Verlauf sich ändert
    // (claude --resume schreibt erst mit der nächsten Nachricht), müssen Chat und Kopfzeile trotzdem neu laden.
    const sid = a.sessionId || "";
    if (lastSid.has(a.id) && lastSid.get(a.id) !== sid) { broadcast({ type: "feed", pane: a.id }); scheduleState(); }
    lastSid.set(a.id, sid);
    const m = mtimeOf(a);
    if (m && lastMtime.get(a.id) !== m) {
      const first = !lastMtime.has(a.id);
      lastMtime.set(a.id, m);
      if (!first) { broadcast({ type: "feed", pane: a.id }); scheduleState(); }
    }
  }
}, 1000);

poller.addEventListener("status", (e: any) => {
  const { agent, from, to } = e.detail as { agent: Agent; from: Status; to: Status };
  try {
    const entry = activity.add({ s: to, pane: agent.id, project: agent.project, w: LABEL[to], d: agent.title });
    broadcast({ type: "activity", entry });
  } catch (err) { console.error("Aktivität:", err); }
  try {
    // Läuft schon eine Zustellung (Wiederholung alle 20 s), nicht eine zweite Nachricht hinterher tippen
    dropStale(agent);
    const next = delivering.has(agent.id) ? null : queue.onStatus(agent.id, to, Date.now(), homeOf(agent));
    if (next) {
      delivering.add(agent.id);
      actions.sendPrompt(agent.id, next.text).catch(err => {
        // Nicht zugestellt: wieder vorne einreihen, nichts geht verloren
        queue.restore(agent.id, next); scheduleState();
        console.error("Warteschlange:", err.message);
      }).finally(() => { delivering.delete(agent.id); scheduleState(); });
    }
  } catch (err) { console.error("Warteschlange:", err); }
  for (const h of hooks.onStatus) { try { h(agent, from, to, settings); } catch (err) { console.error(err); } }
});

// Nachrichten für einen Agent, dessen Pane inzwischen ein anderer Agent (anderer Ordner) hat: nicht zustellen, melden
function dropStale(a: { id: string; project: string; cwd: string; home?: string }) {
  for (const e of queue.stale(a.id, homeOf(a))) {
    const entry = activity.add({ s: "end", pane: a.id, project: a.project, w: "Nachricht nicht zugestellt, der Agent dafür läuft nicht mehr", d: e.text.slice(0, 4000) });
    broadcast({ type: "activity", entry });
  }
}

// Zustellung beim Statuswechsel gescheitert und der Agent bleibt fertig: alle 20 s erneut versuchen
setInterval(() => {
  for (const id of queue.due(poller.snapshot.agents)) {
    if (delivering.has(id)) continue;
    const a = agentOf(id); if (a) dropStale(a);
    const next = a && queue.onStatus(id, a.status, Date.now(), homeOf(a));
    if (!next) continue;
    delivering.add(id);
    actions.sendPrompt(id, next.text).catch(() => queue.restore(id, next)).finally(() => { delivering.delete(id); scheduleState(); });
  }
}, 20_000);

// Rückgängig nach dem Beenden
const undo = new Map<string, { info: any; exp: number }>();
// Zwischenspeicher je Pane: Einträge geschlossener Panes und abgelaufene Rückgängig-Token aufräumen
poller.addEventListener("snapshot", () => {
  keepOnly(new Set(poller.snapshot.agents.map(a => a.id)), sessions, welcomeCache, lastMtime, lastSid, talkEng);
  for (const [k, u] of undo) if (u.exp < Date.now()) undo.delete(k);
});

// Schlafen legen: Claude beenden, Fenster schließen, Sitzung merken. Aufwecken startet "claude --resume" in einem neuen Tab.
const viewed = new Map<string, number>(); // Chat zuletzt in der App geöffnet (Feed abgerufen)
const waking = new Set<string>();
function saveSleeping(next: Sleeper[]) {
  if (next.length === sleeping.length && next.every((x, i) => x === sleeping[i])) return;
  sleeping = next; writeJson("sleeping.json", sleeping); scheduleState();
}
async function putToSleep(a: Agent, auto: boolean) {
  if (!RESUME_KINDS.has(a.kind || "claude") || !a.sessionId) throw new ActionError(400, "Schlafen legen geht nur bei Agents mit bekannter Sitzung");
  const i = await session(a);
  const info = await actions.endAgent(a.id, false);
  saveSleeping(addSleeper(sleeping, { sessionId: a.sessionId, kind: a.kind || "claude", cwd: info.cwd, project: a.project, title: plainTitle(a.title) || a.project, ws: info.ws, wsLabel: poller.snapshot.spaces.find(s => s.id === info.ws)?.label,
    model: i?.model ?? null, effort: i?.effort ?? null, mode: i?.mode ?? null, sleptAt: Date.now(), lastActive: i?.last || mtimeOf(a) || null, auto }));
  activity.add({ s: "sleep", pane: a.id, project: a.project, w: LABEL.sleep, d: a.title });
  console.log((auto ? "Automatisch schlafen gelegt: " : "Schlafen gelegt: ") + a.project + " (" + a.sessionId + ")");
}
// Laufen Sitzungen wieder (aufgeweckt oder im Terminal fortgesetzt), raus aus der Liste
poller.addEventListener("snapshot", () => saveSleeping(dropAwake(sleeping, poller.snapshot.agents.map(a => a.sessionId))));
// Neue Sitzung in derselben Pane (/clear): Pin wandert mit (siehe pins.ts)
let paneSessions: PaneSessions = readJson("pane-sessions.json", {});
poller.addEventListener("snapshot", () => {
  const r = followSessions(pins, paneSessions, poller.snapshot.agents);
  if (r.list !== pins) { pins = r.list; writeJson("pins.json", pins); scheduleState(); }
  // Stummschalten wandert genauso mit (gleiche alte Zuordnung, deshalb mit paneSessions vor dem Speichern)
  const rm = followSessions(mutes, paneSessions, poller.snapshot.agents);
  if (rm.list !== mutes) { mutes = rm.list; writeJson("mutes.json", mutes); }
  if (JSON.stringify(r.seen) !== JSON.stringify(paneSessions)) { paneSessions = r.seen; writeJson("pane-sessions.json", paneSessions); }
});
let sweeping = false;
async function sweepIdle() {
  if (sweeping || !settings.sleepHours || !poller.snapshot.ok) return;
  sweeping = true;
  try {
    const now = Date.now();
    const cands = await Promise.all(poller.snapshot.agents.map(async a => ({ ...a, pinned: isPinned(pins, a), queue: queue.list(a.id).length,
      // In der App gerade angesehen zählt wie eine Nachricht
      lastActive: Math.max((await session(a))?.last || mtimeOf(a) || 0, viewed.get(a.id) || 0) || null })));
    for (const a of pickSleepers(cands, settings.sleepHours, now)) {
      const cur = agentOf(a.id);
      if (!cur || cur.status !== a.status) continue;
      await putToSleep(cur, true).catch(e => console.error("Schlafen legen:", a.project, e?.message || e));
    }
  } finally { sweeping = false; }
}
setInterval(sweepIdle, 5 * 60_000);
setTimeout(sweepIdle, 60_000);

// Dev-Server der Agents für die Vorschau: alle 5 s nachsehen, wer im Projektordner eines Agents einen Port öffnet
let previews: Preview[] = [];
const PREVIEW_SKIP = new Set([PORT, 9222, 9223, Number(process.env.CDP_PORT) || 9222, ...(BROWSER ? [Number(new URL(BROWSER).port) || 80] : [])]);
async function scanPreviews() {
  const r = await exec(["ss", "-ltnpH"], { timeoutMs: 5000 });
  if (r.code !== 0) return previews;
  // Agents direkt im Home- oder Wurzelordner würden sonst jeden lokalen Dienst freigeben
  const roots = [...new Set(poller.snapshot.agents.map(a => a.cwd).filter(c => c && c !== "/" && c !== homedir()))];
  const next = matchPreviews(parseSs(r.out), procCwd, roots, PREVIEW_SKIP);
  if (JSON.stringify(next) !== JSON.stringify(previews)) { previews = next; scheduleState(); }
  return previews;
}
setInterval(() => { scanPreviews().catch(e => console.error("Vorschau:", e)); }, 5000);
// Vorschau nur auf Ports, die gerade als Dev-Server eines Agents erkannt sind; unbekannt: einmal frisch nachsehen
async function previewOf(port: number): Promise<Preview | null> {
  return previews.find(p => p.port === port) ?? (await scanPreviews().catch(() => previews)).find(p => p.port === port) ?? null;
}
const isAppPath = async (p: string) => p === "/" || p === "/ws" || p === "/share" || p.startsWith("/api/") || subPath(p) !== null || (await Bun.file(join(WEB, normalize(p).replace(/^(\.\.[/\\])+/, ""))).exists());

// Zusammenfassung über alle Agents seit dem letzten "Gelesen" (laufende und schlafende)
let briefSeen: number | null = readJson<{ seenAt?: number }>("brief.json", {}).seenAt ?? null;
async function briefItems(): Promise<{ since: number; items: BriefItem[] }> {
  const since = briefSince(briefSeen);
  const srcs: BriefSource[] = [
    ...poller.snapshot.agents.filter(a => a.kind === "claude" && a.sessionId).map(a => ({ pane: a.id, sessionId: a.sessionId!, cwd: a.cwd, project: a.project, title: plainTitle(a.title) || a.project, status: a.status, sleeping: false, path: transcriptPath(a.cwd, a.sessionId!) })),
    ...sleeping.filter(x => (x.kind || "claude") === "claude").map(x => ({ pane: null, sessionId: x.sessionId, cwd: x.cwd, project: x.project, title: x.title, status: "sleep", sleeping: true, path: transcriptPath(x.cwd, x.sessionId) })),
  ];
  const items = await mapLimit(srcs, 4, async s => {
    try { if (statSync(s.path).mtimeMs < since) return null; } catch { return null; }
    const act = activitySince(await readTail(s.path), since);
    if (!act.lastAt) return null;
    const { path, ...rest } = s;
    return { ...rest, ...act, commits: await commitsSince(exec, s.cwd, since), summary: cachedSummary(summaryKey(s.sessionId, since, act.lastAt)) } as BriefItem;
  });
  return { since, items: items.filter((x): x is BriefItem => !!x).sort((a, b) => b.lastAt - a.lastAt) };
}

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
// Cloudflare ersetzt 502 und 504 vom Ursprung durch eine eigene HTML-Seite, dann sähe die App nur „Server nicht erreichbar“.
// Fehler eines Dienstes hinter der App (KI, Telegram, herdr) deshalb als 424 bzw. 503 melden, damit die Meldung ankommt.
const fail = (status: number, error: string) => json({ error }, status === 502 ? 424 : status === 504 ? 503 : status);
const agentOf = (pane: string) => poller.snapshot.agents.find(a => a.id === pane);
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".json": "application/json", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8" };

async function route(req: Request, url: URL): Promise<Response> {
  const p = url.pathname;
  const m = (re: RegExp) => matchRoute(p, re);
  const body = async () => { try { return await req.json(); } catch { return {}; } };
  let r: RegExpMatchArray | null;

  if (req.method === "GET" && p === "/api/state") return json(await stateJson());
  if (req.method === "GET" && (r = m(/^\/api\/agents\/([^/]+)\/feed$/))) {
    const a0 = agentOf(r[1]); if (!a0) return fail(404, "Agent nicht gefunden");
    viewed.set(a0.id, Date.now());
    let a: Agent = a0;
    const i = await session(a);
    let screen: string | null = null;
    if (!i) screen = (await call("pane.read", { pane_id: a.id, source: "recent", lines: 80 }).catch(() => null))?.read?.text ?? null;
    const hidden = lookForQuestion(a, !!i?.openTool);
    if (hidden) maybeBlocked.add(a.id); else maybeBlocked.delete(a.id);
    const dialog = a.status === "blocked" || hidden ? await actions.dialog(a.id).catch(() => null) : null;
    if (hidden && dialog) a = { ...a, status: "blocked" };
    // Tipp-Optionen stehen nur auf dem Bildschirm (ändern sich z. B. nach "Learn more")
    const tipInfoNow = tipInfo(TIP_FILE, a.sessionId);
    const visible = await readVisible(a.id);
    const tipScreen = tipInfoNow ? parseTip(visible) : null;
    // MCP-Anmeldung im Terminal: als Karte mit sauberem Link und Feld für die Adresse aus dem Browser
    const auth = a.status === "working" || a.status === "blocked" ? parseAuth(visible) : null;
    // Maßgeblich ist das Terminal: steht dort kein Tipp mehr (z. B. nach "Dismiss"), gibt es keine Karte, auch wenn die Plugin-Datei noch hinterherhinkt
    // Codex und opencode haben kein Tipp-Plugin: eigene Tipps aus dem Katalog, nur wenn der Agent gerade nicht arbeitet
    const ownTip = (a.kind === "codex" || a.kind === "opencode") && FEATURES.agentTips && i && a.status !== "working" && a.status !== "blocked" ? nextTip(APP_ROOT, STATE_DIR, a.kind) : null;
    return json({ feed: i?.feed.slice(-300) ?? [], screen, dialog, runsent: runSentOf(a), tip: ownTip || (tipInfoNow && tipScreen ? { ...tipInfoNow, options: tipScreen.options } : null), auth,
      // Sonstiges offenes Menü im Terminal (z. B. /mcp): im Chat zeigen, sonst sieht man es nur im Terminal
      panel: !auth && !tipScreen && !dialog ? parsePanel(visible, a.kind === "claude") : null,
      // Statuszeile beim Arbeiten (Dauer, Tokens), damit man sieht, dass wirklich noch etwas passiert
      spinner: a.status === "working" ? parseSpinner(visible) : null,
      // Eingereiht, aber von Claude noch nicht aufgenommen; nach Ende der Runde ist die Liste ohnehin leer
      pending: a.status === "working" || a.status === "blocked" ? i?.pending ?? [] : [],
      // Von einem Plugin-Hook verworfene Nachricht (cache-tax bei kaltem Cache): im Chat bestätigen oder verwerfen
      dropped: dropOf(a, i) });
  }
  // Slash-Befehle für die Autovervollständigung, je Projektordner eine Minute zwischengespeichert
  if (req.method === "GET" && (r = m(/^\/api\/agents\/([^/]+)\/commands$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const key = (a.kind || "claude") + ":" + a.cwd;
    const c = cmdCache.get(key);
    if (c && Date.now() - c.at < 60_000) return json({ commands: c.list });
    const list = listCommands(homedir(), a.cwd, a.kind || "claude");
    cmdCache.set(key, { at: Date.now(), list });
    return json({ commands: list });
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/auth$/))) {
    await actions.authPaste(r[1], String((await body()).text || ""));
    setTimeout(() => broadcast({ type: "feed", pane: r![1] }), 1500);
    return json({ ok: true });
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/tip$/))) {
    const b = await body();
    if (b.own) { try { answerTip(STATE_DIR, String(b.id || ""), String(b.key || "")); } catch (e: any) { return fail(400, e.message); } return json({ ok: true }); }
    await actions.tipKey(r[1], String(b.key ?? ""));
    setTimeout(() => broadcast({ type: "feed", pane: r![1] }), 600);
    return json({ ok: true });
  }
  if (req.method === "GET" && (r = m(/^\/api\/agents\/([^/]+)\/changes$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    return json({ changes: (await session(a))?.changes ?? [] });
  }
  if (req.method === "GET" && (r = m(/^\/api\/panes\/([^/]+)\/screen$/))) {
    const source = url.searchParams.get("source") === "recent" ? "recent" : "visible";
    const res = await call("pane.read", { pane_id: r[1], source, lines: source === "recent" ? 200 : undefined }).catch(() => null);
    if (!res) return fail(404, "Fenster nicht gefunden");
    return json({ text: res.read.text });
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/prompt$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const b = await body();
    const text = String(b.text || "").trim(); if (!text) return fail(400, "Leere Nachricht");
    // Später zustellen (fester Zeitpunkt oder nach dem Zurücksetzen des Limits): immer über die Warteschlange
    let at: number | undefined;
    try { at = sendAt(b, usageFor(a.kind, USAGE_SRC)); } catch (e: any) { return fail(400, e.message); }
    if (at) { queue.push(a.id, text, at, homeOf(a)); scheduleState(); return json({ queued: true, at }); }
    if (a.status === "working" && !b.now) {
      queue.push(a.id, text, undefined, homeOf(a)); scheduleState();
      if (b.runline) { markRunSent(a, text); broadcast({ type: "feed", pane: a.id }); }
      return json({ queued: true });
    }
    await actions.sendPrompt(a.id, text);
    if (b.runline) { markRunSent(a, text); broadcast({ type: "feed", pane: a.id }); }
    return json({ ok: true });
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/dropped$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const b = await body();
    const d = dropOf(a, await session(a));
    if (!d || d.id !== String(b.id || "")) return fail(409, "Hinweis ist nicht mehr aktuell");
    if (b.send) {
      if (!d.msg) return fail(409, "Den Text kennt die App nicht, bitte neu schreiben und senden");
      await actions.sendPrompt(a.id, d.msg);
    }
    dismissedDrops = pruneDismissed({ ...dismissedDrops, [d.id]: Date.now() });
    writeJson("dropped.json", dismissedDrops);
    broadcast({ type: "feed", pane: a.id });
    return json({ ok: true, text: b.send ? undefined : d.msg });
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/queue\/([\w-]+)\/send$/))) {
    const e = queue.take(r[1], r[2]); if (!e) return fail(404, "Eintrag ist schon weg");
    scheduleState();
    try { await actions.sendPrompt(r[1], e.text); } catch (err) { queue.restore(r[1], e); scheduleState(); throw err; }
    return json({ ok: true });
  }
  if (req.method === "DELETE" && (r = m(/^\/api\/agents\/([^/]+)\/queue\/([\w-]+)$/))) {
    if (!queue.drop(r[1], r[2])) return fail(404, "Eintrag ist schon weg");
    scheduleState(); return json({ ok: true });
  }
  if (req.method === "POST" && (r = m(/^\/api\/panes\/([^/]+)\/keys$/))) { await actions.sendKeys(r[1], (await body()).keys || []); return json({ ok: true }); }
  if (req.method === "POST" && (r = m(/^\/api\/panes\/([^/]+)\/line$/))) { await actions.sendShellLine(r[1], String((await body()).text || "")); return json({ ok: true }); }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/answer$/))) {
    const b = await body();
    const who = agentOf(r[1]);
    const log = () => { if (who) activity.add({ s: "answer", pane: who.id, project: who.project, w: LABEL.answer, d: answerLabel(b.option, typeof b.text === "string" ? b.text : undefined) }); };
    if (typeof b.text === "string") { await actions.answerText(r[1], String(b.hash || ""), b.text); log(); setTimeout(scheduleState, 500); setTimeout(scheduleState, 1500); return json({ ok: true }); }
    await actions.answer(r[1], String(b.hash || ""), b.option === "esc" || b.option === "submit" ? b.option : Number(b.option));
    log();
    setTimeout(scheduleState, 500); setTimeout(scheduleState, 1500);
    return json({ ok: true });
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/config$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const b = await body();
    if ((b.model || b.effort) && !(await session(a))) return fail(409, "Modell und Effort gehen erst, wenn die Sitzung eine Nachricht hat");
    await actions.setConfig(a.id, { mode: b.mode, model: b.model, effort: b.effort });
    if (a.sessionId && (b.model || b.effort)) cfgSet.set(a.sessionId, { model: b.model || null, effort: b.effort || null, at: Date.now() });
    sessions.delete(a.id); scheduleState(); return json({ ok: true });
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/end$/))) {
    const a = agentOf(r[1]);
    const info = await actions.endAgent(r[1], !!(await body()).keepShell);
    if (a) activity.add({ s: "end", pane: a.id, project: a.project, w: LABEL.end, d: a.title });
    const token = crypto.randomUUID();
    undo.set(token, { info, exp: Date.now() + 120000 });
    return json({ undo: token });
  }
  // Hart neu starten: dieselbe Sitzung fortsetzen (fresh: neue Sitzung), Modell, Effort und Modus wie vorher
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/restart$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const fresh = !!(await body()).fresh;
    const i = await session(a);
    poller.hold(a);
    try { await actions.restartAgent(a.id, { model: cfgOf(a.sessionId, i, "model") || i?.model, effort: cfgOf(a.sessionId, i, "effort") || i?.effort, mode: i?.mode }, fresh); }
    catch (e) { poller.release(a.id); throw e; }
    activity.add({ s: "end", pane: a.id, project: a.project, w: fresh ? "Neu gestartet (neue Sitzung)" : "Neu gestartet", d: a.title });
    sessions.delete(a.id); scheduleState();
    return json({ pane: a.id });
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/sleep$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    if (a.status === "working" || a.status === "blocked") return fail(409, "Der Agent arbeitet gerade oder wartet auf dich");
    await putToSleep(a, false);
    return json({ ok: true });
  }
  if (req.method === "POST" && (r = m(/^\/api\/sleeping\/([\w-]+)\/wake$/))) {
    const sid = r[1];
    const running = poller.snapshot.agents.find(a => a.sessionId === sid);
    if (running) return json({ pane: running.id });
    const sl = sleeping.find(x => x.sessionId === sid); if (!sl) return fail(404, "Schlafender Agent nicht gefunden");
    if (waking.has(sid)) return fail(409, "Wird schon aufgeweckt");
    waking.add(sid);
    try {
      const pane = await actions.resume({ cwd: sl.cwd, sessionId: sid, kind: sl.kind, pane: null, ws: sl.ws, wsLabel: sl.wsLabel }, sl);
      // Aufwecken zählt als Aktivität, sonst legt der nächste Durchlauf ihn gleich wieder schlafen
      viewed.set(pane, Date.now());
      saveSleeping(sleeping.filter(x => x.sessionId !== sid));
      return json({ pane });
    } finally { waking.delete(sid); }
  }
  if (req.method === "DELETE" && (r = m(/^\/api\/sleeping\/([\w-]+)$/))) {
    saveSleeping(sleeping.filter(x => x.sessionId !== r![1]));
    return json({ ok: true });
  }
  if (req.method === "POST" && (r = m(/^\/api\/undo\/([\w-]+)$/))) {
    const u = undo.get(r[1]); undo.delete(r[1]);
    if (!u || u.exp < Date.now()) return fail(410, "Rückgängig ist nicht mehr möglich");
    return json({ pane: await actions.resume(u.info) });
  }
  // Agent in der Shell starten; /claude bleibt für ältere Oberflächen
  if (req.method === "POST" && (r = m(/^\/api\/shells\/([^/]+)\/(claude|agent)$/))) {
    const b = await body();
    const kind = r[2] === "claude" ? "claude" : String(b.agent || "");
    if (!(FEATURES.kinds || []).includes(kind)) return fail(400, "Dieser Agent ist nicht eingerichtet");
    await actions.agentHere(r[1], kind, { mode: b.mode, ...agentPick(kind, b.model ? String(b.model) : undefined, b.effort ? String(b.effort) : undefined) }); return json({ ok: true });
  }
  if (req.method === "DELETE" && (r = m(/^\/api\/panes\/([^/]+)$/))) { await actions.closePane(r[1]); return json({ ok: true }); }
  if (req.method === "DELETE" && (r = m(/^\/api\/spaces\/([^/]+)$/))) { await actions.closeSpace(r[1]); return json({ ok: true }); }
  // Projekt beenden: alle Fenster in diesem Ordner schließen (die App zeigt Projekte statt Spaces)
  if (req.method === "POST" && p === "/api/projects/close") {
    const b = await body();
    const dir = typeof b.dir === "string" ? b.dir.replace(/\/+$/, "") : "";
    if (!dir.startsWith("/") || dir.length < 2) return fail(400, "Ordner ungültig");
    return json({ closed: await actions.closeProject(dir) });
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/image$/))) {
    const form = await req.formData().catch(() => null);
    const f = form?.get("image");
    if (!(f instanceof Blob) || !/^image\/(png|jpeg|gif|webp|heic|heif)$/.test(f.type)) return fail(400, "Nur Bilder");
    if (f.size > MAX_IMG) return fail(413, "Bild ist größer als 25 MB");
    mkdirSync(IMG_DIR, { recursive: true });
    const ext = f.type.split("/")[1].replace("jpeg", "jpg");
    const path = join(IMG_DIR, imageName(ext));
    await Bun.write(path, f);
    return json({ path });
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/file$/))) {
    const form = await req.formData().catch(() => null);
    const f = form?.get("file");
    if (!(f instanceof Blob)) return fail(400, "Keine Datei");
    if (f.size > MAX_UPLOAD) return fail(413, "Datei ist größer als 100 MB");
    return json({ path: await saveUpload(UPLOAD_DIR, f as Blob & { name?: string }) });
  }
  if (req.method === "GET" && p === "/api/file") {
    const f = uploadPath(UPLOAD_DIR, url.searchParams.get("path") || "");
    if (!f) return fail(404, "Datei nicht gefunden");
    const name = f.split("/").pop()!;
    return new Response(Bun.file(f), { headers: { "content-type": "application/octet-stream", "content-disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(name), "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" } });
  }
  // ---------- Gespräch ----------
  // Diese Funktionen brauchen einen KI-Anbieter (Aufträge: einen Agent mit Werkzeugen); ohne klar ablehnen statt mit einem Prozessfehler
  if (req.method === "POST" && (/^\/api\/talk\//.test(p) || ["/api/optimize", "/api/jobs/optimize", "/api/brief/summarize"].includes(p)) && !aiProvider())
    return fail(409, "Kein KI-Anbieter eingerichtet: unter Einstellungen, Hintergrund-KI Claude, Codex, opencode oder eine eigene API wählen");
  if (req.method === "POST" && (p === "/api/jobs" || /^\/api\/jobs\/[^/]+\/run$/.test(p)) && !canRunJobs(FEATURES.kinds || []))
    return fail(409, "Aufträge brauchen Claude Code, Codex oder opencode");
  if (req.method === "POST" && (r = m(/^\/api\/talk\/([^/]+)$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const b = await body();
    let text = String(b.text || "").trim();
    if (b.event === "agent_done") text = "[Der Agent ist gerade fertig geworden. Sag mir kurz und gesprochen, was dabei herausgekommen ist.]";
    else if (b.event === "start") text = "[Das Gespräch beginnt. Begrüße mich in einem kurzen Satz und sag in ein bis zwei Sätzen, woran der Agent gerade ist.]";
    if (!text) return fail(400, "Leere Nachricht");
    const info = await session(a);
    let t = talks.get(a.id);
    if (!t || t.closed || b.reset) {
      t?.close();
      // KI fürs Gespräch: eingestellt (falls noch eingerichtet), sonst die Hintergrund-KI
      const te = aiEngine(talkEngine(STATE_DIR) || undefined, "talk"), tEng = PROVIDERS.includes(te as Provider) ? te as Provider : aiProvider()!;
      t = new Talk(talkStarter(aiCtx(tEng)!, startClaude("/tmp", TOOL_ENV)), (() => { const mo = aiModel(talkModel(STATE_DIR, tEng), false, tEng, "talk"); return typeof mo === "string" ? "" : mo.model || ""; })(), systemPrompt({ project: a.project, cwd: a.cwd, title: a.title, status: a.status }, info), info?.feed.length || 0);
      talks.set(a.id, t); talkEng.set(a.id, tEng);
    } else {
      const news = feedSince(info?.feed || [], t.seen);
      if (news) text = "[Neuer Stand des Agents (" + a.status + "):\n" + news + "]\n\n" + text;
    }
    t.seen = info?.feed.length || 0;
    const talk = t, enc = new TextEncoder();
    const stream = new ReadableStream({
      async start(ctl) {
        const send = (o: unknown) => { try { ctl.enqueue(enc.encode(JSON.stringify(o) + "\n")); } catch {} };
        // Lebenszeichen (Leerzeile, die App überspringt sie), damit die Verbindung beim Nachdenken nicht als still gilt
        const alive = setInterval(() => { try { ctl.enqueue(enc.encode("\n")); } catch {} }, 5000);
        try {
          await talk.say(text, async e => {
            if (e.t === "done") {
              for (const task of tasksToForward(b.event, e.tasks)) {
                const cur = agentOf(a.id);
                try {
                  if (cur && cur.status === "working") { queue.push(a.id, task, undefined, homeOf(cur)); scheduleState(); }
                  else await actions.sendPrompt(a.id, task);
                  send({ t: "handoff", v: task });
                } catch (err: any) { send({ t: "error", v: "Auftrag nicht übergeben: " + (err?.message || err) }); }
              }
            }
            send(e);
          }, () => req.signal.aborted);
        } catch (err: any) { send({ t: "error", v: String(err?.message || err) }); }
        clearInterval(alive);
        try { ctl.close(); } catch {}
      },
    });
    return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "x-herdr-talk-engine": talkEng.get(a.id) || "" } });
  }
  if (req.method === "DELETE" && (r = m(/^\/api\/talk\/([^/]+)$/))) {
    talks.get(r[1])?.close(); talks.delete(r[1]); return json({ ok: true });
  }
  if (req.method === "POST" && p === "/api/tts") {
    const t = ttsOf(STATE_DIR); if (!t) return fail(503, "Keine Stimme eingerichtet");
    const text = String((await body()).text || "").trim().slice(0, 4000); if (!text) return fail(400, "Kein Text");
    try { const res = await speech(t, text); return new Response(res.body, { headers: { "content-type": res.headers.get("content-type") || "audio/mpeg", "cache-control": "no-store" } }); }
    catch (e) { if (e instanceof IntegError) return fail(502, e.message); throw e; }
  }
  if (req.method === "GET" && p === "/api/settings/tts") return json(ttsView(STATE_DIR));
  if (req.method === "PUT" && p === "/api/settings/tts") {
    try {
      const b = await body();
      // Gesprächsmodelle gegen den Katalog der jeweiligen KI prüfen
      for (const [e, v] of Object.entries(b.talkModels && typeof b.talkModels === "object" ? b.talkModels : {})) {
        if (!v) continue;   // Leeren geht immer, auch für eine KI, die nicht mehr eingerichtet ist
        const cat = catalogOf(modelCatalogs(), e);
        if (!cat) return fail(400, "Diese KI ist hier nicht eingerichtet");
        if (v) { const r = pick(cat, { model: String(v) }, true); if (typeof r === "string") return fail(400, r); }
      }
      if (b.talkEngine && !catalogOf(modelCatalogs(), String(b.talkEngine))) return fail(400, "Diese KI ist hier nicht eingerichtet");
      saveTts(STATE_DIR, b);
    } catch (e) { if (e instanceof IntegError) return fail(400, e.message); throw e; }
    for (const t of talks.values()) t.close(); talks.clear();
    return json(ttsView(STATE_DIR));
  }
  // ---------- Telegram ----------
  if (req.method === "GET" && p === "/api/settings/telegram") return json(telegramView(STATE_DIR));
  if (req.method === "PUT" && p === "/api/settings/telegram") {
    try { saveTelegram(STATE_DIR, await body()); } catch (e) { if (e instanceof IntegError) return fail(400, e.message); throw e; }
    return json(telegramView(STATE_DIR));
  }
  // Gruppe aufnehmen: Name kommt vom Bot (getChat), das prüft zugleich, ob der Bot dort Mitglied ist
  if (req.method === "POST" && p === "/api/settings/telegram/groups") {
    const id = String((await body()).id || "").trim();
    const token = telegramToken(STATE_DIR); if (!token) return fail(400, "Erst den Bot-Token speichern");
    if (!TG_CHAT_RE.test(id)) return fail(400, "Chat-ID ist eine Zahl (bei Gruppen mit Minus) oder @kanalname");
    try { saveTelegramGroup(STATE_DIR, { id, title: await telegramChatTitle(token, id) }); } catch (e) { if (e instanceof IntegError) return fail(400, e.message); throw e; }
    return json(telegramView(STATE_DIR));
  }
  if (req.method === "DELETE" && (r = m(/^\/api\/settings\/telegram\/groups\/([^/]+)$/))) {
    const id = decodeURIComponent(r[1]);
    const used = jobs.jobs.filter(j => j.tgChat === id).map(j => j.name);
    if (used.length) return fail(409, "Wird noch von Aufträgen genutzt: " + used.join(", "));
    removeTelegramGroup(STATE_DIR, id);
    return json(telegramView(STATE_DIR));
  }
  if (req.method === "POST" && p === "/api/settings/telegram/test") {
    const token = telegramToken(STATE_DIR), chat = String((await body()).chat || "") || telegramOf(STATE_DIR)?.chat;
    if (!token || !chat) return fail(400, "Erst Bot-Token und eine Gruppe speichern");
    try { await sendTelegram(token, chat, "herdr: Testnachricht, Telegram funktioniert."); return json({ ok: true }); }
    catch (e: any) { return fail(502, e?.message || String(e)); }
  }
  // ---------- Aufträge ----------
  if (req.method === "GET" && p === "/api/jobs") return json({ jobs: jobs.view(), telegram: !!telegramToken(STATE_DIR) && telegramGroups(STATE_DIR).length > 0, tgGroups: telegramGroups(STATE_DIR), tgDefault: telegramOf(STATE_DIR)?.chat || "" });
  if (req.method === "POST" && p === "/api/jobs") {
    try { return json(jobs.upsert(await body())); } catch (e) { if (e instanceof JobError) return fail(e.status, e.message); throw e; }
  }
  if (req.method === "POST" && p === "/api/optimize") {
    try { const b = await body(); const e = aiEngine(b.engine); if (!PROVIDERS.includes(e as Provider)) return fail(400, e);
      const mo = aiModel(b.model, true, e); if (typeof mo === "string") return fail(400, mo);
      return json({ prompt: await optimizePrompt(jobSpawn, { prompt: b.prompt, cwd: b.cwd }, mo.model || "opus", "agent", aiAsk(e as Provider)) }); }
    catch (e: any) { if (e instanceof JobError) return fail(e.status, e.message); return fail(502, e?.message || String(e)); }
  }
  if (req.method === "POST" && p === "/api/jobs/optimize") {
    try { const b = await body(); const e = aiEngine(b.optEngine); if (!PROVIDERS.includes(e as Provider)) return fail(400, e);
      const mo = aiModel(b.optModel, true, e); if (typeof mo === "string") return fail(400, mo);
      return json({ prompt: await optimizePrompt(jobSpawn, b, mo.model || "opus", "job", aiAsk(e as Provider)) }); }
    catch (e: any) { if (e instanceof JobError) return fail(e.status, e.message); return fail(502, e?.message || String(e)); }
  }
  if ((r = m(/^\/api\/jobs\/([\w-]+)(\/run|\/runs)?$/))) {
    try {
      if (req.method === "PUT" && !r[2]) return json(jobs.upsert(await body(), r[1]));
      if (req.method === "DELETE" && !r[2]) { jobs.remove(r[1]); return json({ ok: true }); }
      if (req.method === "GET" && r[2] === "/runs") { if (!jobs.get(r[1])) return fail(404, "Auftrag nicht gefunden"); return json({ runs: jobs.runs(r[1]) }); }
      if (req.method === "POST" && r[2] === "/run") {
        if (!jobs.get(r[1])) return fail(404, "Auftrag nicht gefunden");
        if (jobs.running.has(r[1])) return fail(409, "Läuft schon");
        jobs.run(r[1], true).catch(e => console.error("Auftrag:", e));
        return json({ ok: true });
      }
    } catch (e) { if (e instanceof JobError) return fail(e.status, e.message); throw e; }
  }
  // ---------- Speicher ----------
  // ---------- Update aus GitHub ----------
  if (req.method === "GET" && p === "/api/update") return json(updateView());
  // ---------- Fehler melden ----------
  if (req.method === "POST" && (p === "/api/report/preview" || p === "/api/report")) {
    const b = await body();
    try {
      const diag = b.diag ? await diagnostics(String(req.headers.get("user-agent") || "")) : undefined;
      const gh = FEATURES.gh ? whichTool("gh") : null;
      const prep = prepare({ title: String(b.title || ""), text: String(b.text || ""), diag, kind: kindOf(b.kind) }, await reportRepo(), REDACT_CTX, await ghReady(exec, gh));
      if (p === "/api/report/preview" || prep.via === "web") return json({ ...prep, url: prep.via === "web" ? newIssueUrl(prep.repo, prep.title, prep.body, undefined, prep.label) : undefined });
      const issue = await submit(exec, gh!, prep);
      return json({ ...prep, created: true, url: issue });
    } catch (e: any) { if (e instanceof ReportError) return fail(e.status, e.message); return fail(500, e?.message || String(e)); }
  }
  if (req.method === "POST" && p === "/api/update/check") { await runUpdateCheck(); return json(updateView()); }
  if (req.method === "POST" && p === "/api/update/apply") {
    if (updateBusy) return fail(409, "Update läuft schon");
    if (DOCKER === "dev") return fail(409, "Entwicklungsmodus, Update über git im Quellordner");
    if (!DOCKER) {
      // Im PR-Test heißt Update: auf den neuen Stand desselben PRs, mit denselben Prüfungen wie beim Wechsel
      const st = await appState(exec, APP_ROOT, STATE_DIR);
      if (st.kind === "prtest" && st.marker) {
        try {
          const u = await checkNow();
          const why = blocker(u);
          if (why) return fail(409, why);
          return await prSwitch(st.marker.number, u.latest);
        } catch (e: any) { if (e instanceof UpdateError) return fail(e.status, e.message); throw e; }
      }
      // Nach dem await oben erneut prüfen: ein Wechsel kann inzwischen begonnen haben
      if (updateBusy) return fail(409, "Update läuft schon");
    }
    updateBusy = true; broadcast({ type: "update", data: updateView() });
    if (DOCKER === "image") {
      try {
        const r = await applyImageUpdate(STATE_DIR, await checkNow());
        activity.add({ s: "update", pane: "", project: "herdr-pocket", w: "Aktualisiert", d: r.from.slice(0, 7) + " auf " + r.to.slice(0, 7) });
        // Scheitert der Neustart in ctl (Rücksprung auf das alte Image), läuft dieser Prozess weiter: dann wieder freigeben
        setTimeout(() => { updateBusy = false; broadcast({ type: "update", data: updateView() }); }, 3 * 60_000);
        return json({ ok: true, ...r, restarting: true });   // ctl startet die App mit dem neuen Image neu
      } catch (e: any) {
        updateBusy = false; broadcast({ type: "update", data: updateView() });
        if (e instanceof UpdateError) return fail(e.status, e.message);
        throw e;
      }
    }
    try {
      const u = await checkNow();
      const r = await applyUpdate(exec, APP_ROOT, process.execPath, u);
      activity.add({ s: "update", pane: "", project: "herdr-pocket", w: "Aktualisiert", d: r.from.slice(0, 7) + " auf " + r.to.slice(0, 7) });
      // Antwort noch rausschicken, dann beenden: systemd startet mit dem neuen Stand (Restart=on-failure)
      setTimeout(() => process.exit(75), 800);
      return json({ ok: true, ...r, restarting: true });
    } catch (e: any) {
      updateBusy = false; broadcast({ type: "update", data: updateView() });
      if (e instanceof UpdateError) return fail(e.status, e.message);
      throw e;
    }
  }
  // Hinweis auf ein gescheitertes Update oder einen Rückfall aus dem PR-Test bleibt, bis er weggetippt wird
  if (req.method === "POST" && p === "/api/update/failed/dismiss") { updateFailed = ""; broadcast({ type: "update", data: updateView() }); return json(updateView()); }
  // ---------- PR testen (nur ohne Docker, nur mit Schreibrecht auf das Repo der App) ----------
  if (p === "/api/prtest" || p.startsWith("/api/prtest/")) {
    if (DOCKER) return fail(409, "PR testen gibt es nur ohne Docker");
    if (req.method === "GET" && p === "/api/prtest") {
      if (!(await prAllowed())) return json({ allowed: false });
      const unit = unitOf();
      const state = await appState(exec, APP_ROOT, STATE_DIR);
      try {
        return json({ allowed: true, guard: !!unit && guardReady(homedir(), unit), lock: state.lock, state, prs: await listPrs(exec, APP_ROOT, POCKET_REPO) });
      } catch (e: any) { if (e instanceof UpdateError) return fail(e.status, e.message); throw e; }
    }
    if (req.method === "POST" && p === "/api/prtest/switch") {
      if (updateBusy) return fail(409, "Update läuft schon");
      const b = await body();
      return prSwitch(Number(b?.number), String(b?.sha || ""));
    }
    // Die Oberfläche hat im PR-Test einmal fertig geladen: zusammen mit einer Minute Laufzeit heißt das gesund.
    // Keine PR-Berechtigung nötig (Anmeldung wie überall in der App), wirkt nur mit Marker im Zustand PR-Test.
    if (req.method === "POST" && p === "/api/prtest/alive") {
      const b = await req.json().catch(() => ({})) as { boot?: unknown };
      if (!aliveFromThisBoot(b.boot, BOOT_ID) || !readMarker(STATE_DIR)) return json({ ok: false });
      const st = await appState(exec, APP_ROOT, STATE_DIR);
      if (st.kind !== "prtest") return json({ ok: false });
      uiAlive = true;
      tryHealthy();
      return json({ ok: true });
    }
    if (req.method === "POST" && p === "/api/prtest/leave") {
      // Sperre sofort, vor dem ersten await; bei einem Fehler unten wieder frei
      if (updateBusy) return fail(409, "Update läuft schon");
      updateBusy = true;
      try {
        const b = await body();
        // Zurück geht auch, wenn gh inzwischen abgemeldet ist, solange ein PR-Test läuft: es führt nur auf den
        // gesicherten Production-Stand, nie auf fremden Code
        if (!readMarker(STATE_DIR) && !(await prAllowed(true))) throw new UpdateError(403, "Keine Berechtigung, PRs zu testen");
        broadcast({ type: "update", data: updateView() });
        const finish = await leavePr(exec, { root: APP_ROOT, stateDir: STATE_DIR, bun: process.execPath, restore: b?.restore === true });
        activity.add({ s: "update", pane: "", project: "herdr-pocket", w: "Zurück zu Production", d: b?.restore === true ? "Daten von vor dem Test zurückgespielt" : "" });
        // Daten erst unmittelbar vor dem Beenden zurückspielen, synchron, ohne await dazwischen
        setTimeout(() => { try { finish(); } catch (e) { console.error("Zurückspielen:", e); } process.exit(75); }, 800);
        return json({ ok: true, restarting: true });
      } catch (e: any) {
        updateBusy = false; broadcast({ type: "update", data: updateView() });
        if (e instanceof UpdateError) return fail(e.status, e.message);
        throw e;
      }
    }
  }
  // Einrichtungsassistent: Stand der Konten, Anmeldung über die CLIs, „fertig“ merkt sich der Server
  if (req.method === "GET" && p === "/api/setup") return json(await setupView());
  if (req.method === "POST" && p === "/api/setup/done") { markSetupDone(STATE_DIR); return json({ ok: true }); }
  if (req.method === "GET" && p === "/api/browser/power") return json(await browserView());
  if (req.method === "POST" && p === "/api/browser/power") {
    const v = await browserView();
    if (!power || !v.available) return fail(409, v.reason || "Nicht verfügbar");
    if (!v.ctl) return fail(503, "Der Steuerdienst ctl läuft nicht");
    const b = await body();
    if (typeof b?.on !== "boolean") return fail(400, "on fehlt");
    try { power.start(b.on); } catch (e) { if (e instanceof PowerError) return fail(e.status, e.message); throw e; }
    return json(await browserView());
  }
  const lm = p.match(/^\/api\/setup\/login\/([a-z]+)(\/code)?$/);
  if (lm) {
    const prov = lm[1] as AccountProvider;
    if (!ACCOUNT_PROVIDERS.includes(prov)) return fail(404, "Unbekanntes Konto");
    try {
      if (!lm[2] && req.method === "POST") return json(await accounts.start(prov));
      if (!lm[2] && req.method === "GET") return json(accounts.view(prov));
      if (!lm[2] && req.method === "DELETE") { accounts.cancel(prov); return json(accounts.view(prov)); }
      if (lm[2] && req.method === "POST") { const b = await body(); return json(await accounts.submitCode(prov, typeof b?.code === "string" ? b.code : "")); }
    } catch (e) {
      if (e instanceof AccountError) return fail(e.status, e.message);
      throw e;
    }
  }
  // Funktionen an- und abschalten (wie install.sh): features.json, dazu Antwortknöpfe und Abo-Anzeige in Claudes Einstellungen
  if (req.method === "GET" && p === "/api/settings/features") return json(featureView());
  // E-Mail per SMTP: Server, Absender, Benutzer; das Passwort wird nie zurückgegeben
  if (req.method === "GET" && p === "/api/settings/mail") return json({ smtp: loadSmtp(STATE_DIR), hasPass: !!smtpPass(STATE_DIR) });
  if (req.method === "PUT" && p === "/api/settings/mail") {
    try { const s = saveSmtp(STATE_DIR, await body()); return json({ smtp: s, hasPass: !!smtpPass(STATE_DIR) }); }
    catch (e) { if (e instanceof MailError) return fail(e.status, e.message); throw e; }
  }
  if (req.method === "POST" && p === "/api/settings/mail/test") {
    const s = loadSmtp(STATE_DIR); if (!s) return fail(409, "Kein Mailserver eingerichtet");
    const to = String((await body()).to || s.from).trim();
    try { await sendMail(s, smtpPass(STATE_DIR), [to], appName() + ": " + tr("Testmail", L()), tr("Wenn du das liest, kann herdr Ergebnisse von Aufträgen per E-Mail schicken.", L()).replace("herdr", appName()), undefined, appName()); return json({ ok: true, to }); }
    catch (e: any) { return fail(e instanceof MailError ? e.status : 424, String(e?.message || e).slice(0, 300)); }
  }
  // Zustand sichern und umziehen: Export als JSON (Geheimnisse nur verschlüsselt), Import mit Vorschau, danach Neustart
  if (req.method === "POST" && p.startsWith("/api/backup/")) {
    const b: any = await body();
    try {
      if (p === "/api/backup/export") return json(await makeExport(STATE_DIR, b.secrets ? String(b.password || "") : undefined));
      const r: any = await readExport(b.file, b.password ? String(b.password) : undefined, !!b.skipSecrets);
      const summary = { files: Object.keys(r.files), secret: r.secret, hasSecrets: r.hasSecrets, created: r.created, jobs: r.files["jobs.json"] ? ((j: unknown) => Array.isArray(j) ? j.length : 0)(JSON.parse(r.files["jobs.json"])) : 0 };
      if (p === "/api/backup/check") return json(summary);
      if (p === "/api/backup/import") {
        const done = applyImport(STATE_DIR, r.files);
        console.log("Import: " + done.join(", ") + ", Neustart");
        setTimeout(() => process.exit(75), 800);
        return json({ ...summary, done });
      }
    } catch (e) { if (e instanceof BackupError) return fail(e.status, e.message); throw e; }
    return fail(404, "Nicht gefunden");
  }
  // Eigene Anmeldung verwalten (nur angemeldet): Passwort, Authenticator-App, Passkeys, alle Geräte abmelden
  if (p.startsWith("/api/auth/")) {
    // Ohne eigene Anmeldung (Cloudflare Access, VPN): die Einstellungen fragen trotzdem nach, kein Fehler im Browser
    if (!LOCAL && req.method === "GET" && p === "/api/auth/security") return json(null);
    if (!LOCAL) return fail(404, "Eigene Anmeldung ist nicht eingeschaltet");
    try {
      if (req.method === "GET" && p === "/api/auth/security") return json(LOCAL.status());
      if (req.method === "PUT" && p === "/api/auth/password") { const b = await body(); await LOCAL.setPassword(String(b.password || ""), String(b.old || ""), req); return json({ ok: true }); }
      if (req.method === "POST" && p === "/api/auth/totp/start") { const t = LOCAL.totpStart(); return json({ ...t, svg: qrSvg(t.uri) }); }
      if (req.method === "POST" && p === "/api/auth/totp/confirm") { LOCAL.totpConfirm(String((await body()).code || "")); return json(LOCAL.status()); }
      if (req.method === "POST" && p === "/api/auth/totp/remove") { await LOCAL.totpRemove(String((await body()).password || "")); return json(LOCAL.status()); }
      if (req.method === "POST" && p === "/api/auth/passkey/register-options") return json(LOCAL.registerOptions());
      if (req.method === "POST" && p === "/api/auth/passkey/register") { LOCAL.register(await body()); return json(LOCAL.status()); }
      if (req.method === "DELETE" && (r = p.match(/^\/api\/auth\/passkey\/([\w-]{16,1400})$/))) { LOCAL.removePasskey(r[1]); return json(LOCAL.status()); }
      if (req.method === "POST" && p === "/api/auth/logout-all") { LOCAL.logout(req, true); for (const c of clients) { try { c.close(4001, "abgemeldet"); } catch {} } return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json; charset=utf-8", "set-cookie": LOCAL.clearCookie() } }); }
    } catch (e) { if (e instanceof AuthError) return fail(e.status, e.message); throw e; }
    return fail(404, "Nicht gefunden");
  }
  // Hintergrund-KI: Anbieter, Adresse und Modell der eigenen API; der Schlüssel wird nie zurückgegeben
  if (req.method === "GET" && p === "/api/settings/ai") return json(aiView());
  if (req.method === "PUT" && p === "/api/settings/ai") {
    try { aiSettings = saveAi(STATE_DIR, await body()); talks.forEach(t => t.close()); talks.clear(); scheduleState(); return json(aiView()); }
    catch (e) { if (e instanceof AiError) return fail(e.status, e.message); throw e; }
  }
  if (req.method === "POST" && p === "/api/settings/ai/test") {
    const c = aiCtx(); if (!c) return fail(409, "Kein KI-Anbieter eingerichtet");
    try { const t = await aiComplete(c, { system: "Antworte mit genau einem Wort.", user: "Sag: bereit", claudeModel: "haiku", timeoutMs: 120_000 }); return json({ ok: true, provider: c.provider, text: t.slice(0, 200) }); }
    catch (e: any) { return fail(502, String(e?.message || e).slice(0, 300)); }
  }
  if (req.method === "PUT" && p === "/api/settings/features") {
    const b = await body();
    try {
      const was = answersState(homedir(), FEATURES.kinds).state !== "aus";
      saveFeatures(STATE_DIR, b);
      // Regel folgt den Agents: neu eingeschaltete bekommen sie, abgeschaltete verlieren sie
      if (typeof b.answers === "boolean" || Array.isArray(b.kinds))
        setAnswers(homedir(), loadFeatures(STATE_DIR, homedir(), whichTool).kinds, typeof b.answers === "boolean" ? b.answers : was, join(APP_ROOT, "install", "claude-md", "antworten.md"));
      if (typeof b.tips === "boolean") setTips(homedir(), b.tips);
      if (typeof b.usage === "boolean") setUsage(homedir(), b.usage, "sh " + join(APP_ROOT, "bin", "usage-statusline.sh"));
    } catch (e: any) { return fail(400, e.message || "Ging nicht"); }
    FEATURES = loadFeatures(STATE_DIR, homedir(), whichTool);
    scheduleState();
    return json(featureView());
  }
  if (req.method === "GET" && p === "/api/settings/storage") return json({ days: cleanupDays(), ...storageUsage(UPLOAD_DIR, IMG_DIR) });
  if (req.method === "PUT" && p === "/api/settings/storage") {
    const d = Number((await body()).days);
    if (![0, 7, 14, 30, 90].includes(d)) return fail(400, "Ungültige Frist");
    writeJson("storage.json", { days: d }); runCleanup();
    return json({ days: d, ...storageUsage(UPLOAD_DIR, IMG_DIR) });
  }
  // ---------- Teilen ----------
  if (req.method === "GET" && (r = m(/^\/api\/share\/([\w-]+)$/))) {
    const sh = shares.get(r[1]); if (!sh) return fail(404, "Geteilter Inhalt ist abgelaufen");
    return json(sh);
  }
  if (req.method === "POST" && p === "/api/transcribe") {
    const prov = voiceProvider(STATE_DIR, GROQ_KEY_FILE);
    if (!prov) return fail(503, "Kein Schlüssel für die Spracheingabe hinterlegt (Einstellungen)");
    const form = await req.formData().catch(() => null);
    const f = form?.get("audio");
    if (!(f instanceof Blob) || !f.size) return fail(400, "Keine Aufnahme");
    if (f.size > MAX_AUDIO) return fail(413, "Aufnahme ist größer als 25 MB");
    try { return json({ text: await transcribe(f, prov) }); }
    catch (e) { if (e instanceof TranscribeError) return fail(e.status, e.message); throw e; }
  }
  // Einstellungen: Spracheingabe (Anbieter, Modell, Sprache, Schlüssel)
  if (req.method === "GET" && p === "/api/settings/voice") return json(voiceView(STATE_DIR, GROQ_KEY_FILE));
  if (req.method === "PUT" && p === "/api/settings/voice") {
    try { saveVoice(STATE_DIR, await body()); } catch (e) { if (e instanceof VoiceError) return fail(400, e.message); throw e; }
    scheduleState();
    return json(voiceView(STATE_DIR, GROQ_KEY_FILE));
  }
  // Probe: eine Sekunde Stille umwandeln lassen, prüft Adresse, Modell und Schlüssel
  if (req.method === "POST" && p === "/api/settings/voice/test") {
    const prov = voiceProvider(STATE_DIR, GROQ_KEY_FILE);
    if (!prov) return fail(400, "Kein Schlüssel hinterlegt");
    const n = 16000, w = Buffer.alloc(44 + n * 2);
    w.write("RIFF", 0); w.writeUInt32LE(36 + n * 2, 4); w.write("WAVEfmt ", 8); w.writeUInt32LE(16, 16); w.writeUInt16LE(1, 20); w.writeUInt16LE(1, 22);
    w.writeUInt32LE(16000, 24); w.writeUInt32LE(32000, 28); w.writeUInt16LE(2, 32); w.writeUInt16LE(16, 34); w.write("data", 36); w.writeUInt32LE(n * 2, 40);
    const t0 = Date.now();
    try { await transcribe(new Blob([w], { type: "audio/wav" }), prov); return json({ ok: true, ms: Date.now() - t0 }); }
    catch (e) { if (e instanceof TranscribeError) return fail(e.status, e.message); throw e; }
  }
  // Einstellungen: Browser-Integration (Chrome-Container, DevTools, MCP-Server in Claude Code)
  if (req.method === "GET" && p === "/api/settings/browser") return json({ ...(await browserStatus(run, fetch, FEATURES.kinds || ["claude"], homedir(), { docker: !!DOCKER })), canRestart: !DOCKER || ctlAvailable(STATE_DIR) });
  if (req.method === "PUT" && p === "/api/settings/browser/mcp") {
    try { const mcp = await setMcp(run, await body(), MCP_OUT); return json({ mcp }); }
    catch (e) { if (e instanceof BrowserCtlError) return fail(400, e.message); throw e; }
  }
  if (req.method === "POST" && p === "/api/settings/browser/restart") {
    try { await restartBrowser(run, DOCKER ? cmd => ctlRequest(STATE_DIR, cmd, undefined, 90_000) : undefined); return json({ ok: true }); }
    catch (e) { if (e instanceof BrowserCtlError) return fail(502, e.message); throw e; }
  }
  if (req.method === "GET" && p === "/api/image") {
    const f = imagePath(IMG_DIR, url.searchParams.get("path") || "");
    if (!f) return fail(404, "Bild nicht gefunden");
    const ext = extname(f).slice(1).toLowerCase().replace("jpg", "jpeg");
    return new Response(Bun.file(f), { headers: { "content-type": "image/" + ext, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" } });
  }
  // Modelle und Effort-Stufen von Codex (aus dem Cache, den Codex selbst pflegt) für den Dialog "Neuer Agent"
  if (req.method === "GET" && p === "/api/codex/models") return json(codexModels());
  if (req.method === "GET" && p === "/api/models") return json({ engines: modelCatalogs(), ai: aiProvider() });
  if (req.method === "GET" && p === "/api/projects") {
    const root = PROJECTS_ROOT;
    try { mkdirSync(root, { recursive: true }); } catch {}
    const dirs = readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith(".")).map(d => d.name).sort((x, y) => x.localeCompare(y, "de"));
    return json({ root, shown: root.startsWith(homedir() + "/") ? "~" + root.slice(homedir().length) : root, projects: dirs });
  }
  // Im Container: herdr samt Agent-Werkzeugen neu starten (über ctl, nur wenn kein Agent arbeitet)
  if (req.method === "POST" && p === "/api/agents/restart-all") {
    if (!DOCKER) return fail(404, "Nur im Docker-Betrieb");
    if (!ctlAvailable(STATE_DIR)) return fail(503, "Steuerdienst läuft nicht");
    try { const r = await restartAgents(STATE_DIR, poller.snapshot.agents); return r.ok ? json({ ok: true }) : fail(502, r.msg); }
    catch (e) { if (e instanceof UpdateError) return fail(e.status, e.message); throw e; }
  }
  if (req.method === "POST" && p === "/api/agents") {
    const b = await body();
    if (!b.shell && !(FEATURES.kinds || []).includes(b.agent ? String(b.agent) : "claude")) return fail(400, "Dieser Agent ist nicht eingerichtet");
    let name = String(b.project || "");
    if (b.newProject) {
      try { name = createProject(PROJECTS_ROOT, String(b.newProject)); }
      catch (e) { if (e instanceof ProjectError) return fail(e.status, e.message); throw e; }
      if (b.newSpace === true) b.newSpace = name;
    }
    if (!/^[^/\\]+$/.test(name) || name.startsWith(".")) return fail(400, "Projekt ungültig");
    let cwd = join(PROJECTS_ROOT, name);
    try { if (!statSync(cwd).isDirectory()) throw 0; } catch { return fail(404, "Projektordner fehlt"); }
    // Eigener Worktree: neuer Ordner <projekt>-<branch> neben dem Projekt, der Agent startet dort
    let worktree: string | undefined, wt: Awaited<ReturnType<typeof addWorktree>> | undefined;
    const repoDir = cwd;
    if (typeof b.worktree === "string" && b.worktree.trim()) { wt = await addWorktree(exec, cwd, PROJECTS_ROOT, b.worktree); cwd = wt.dir; worktree = wt.name; }
    const agent = b.agent ? String(b.agent) : "claude";
    // Modell und Effort gelten für den gewählten Agent und werden gegen seinen Katalog geprüft (Actions.startAgent).
    // Ältere Oberflächen schicken immer Claudes Modell mit und Codex in eigenen Feldern: das hier abfangen.
    let model = b.model ? String(b.model) : undefined, effort = b.effort ? String(b.effort) : undefined;
    if (agent !== "claude") {
      if (b.codexModel || b.codexEffort) { model = b.codexModel ? String(b.codexModel) : undefined; effort = b.codexEffort ? String(b.codexEffort) : undefined; }
      else if (model && CLAUDE_MODELS.some(x => x.id === model) && !catalogOf(modelCatalogs(), agent)?.models.some(x => x.id === model)) { model = undefined; effort = undefined; }
    }
    ({ model, effort } = agentPick(agent, model, effort));
    let pane;
    try { pane = await actions.startAgent({ ws: b.ws || undefined, newSpace: b.newSpace || undefined, cwd, mode: b.mode, model, effort, prompt: b.prompt, shell: !!b.shell, agent }); }
    catch (e) { if (wt) await dropWorktree(exec, repoDir, wt).catch(() => {}); throw e; }
    return json({ pane, worktree });
  }
  // Git-Stand des Agent-Ordners, Diff einer Datei, Push
  if (req.method === "GET" && (r = m(/^\/api\/agents\/([^/]+)\/git$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    return json(await gitInfo(exec, homeOf(a)!, FEATURES.gh && url.searchParams.get("pr") !== "0"));
  }
  if (req.method === "GET" && (r = m(/^\/api\/agents\/([^/]+)\/git\/diff$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    return json(await fileDiff(exec, homeOf(a)!, url.searchParams.get("path") || ""));
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/git\/push$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const out = await gitPush(exec, homeOf(a)!);
    activity.add({ s: "push", pane: a.id, project: a.project, w: LABEL.push, d: out.split("\n")[0] || a.title });
    return json({ ok: true, out });
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/git\/discard$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const b = await body();
    await gitDiscard(exec, homeOf(a)!, String(b.path || ""));
    activity.add({ s: "commit", pane: a.id, project: a.project, w: LABEL.discard, d: String(b.path || "").slice(0, 200) });
    return json({ ok: true });
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/git\/commit$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const b = await req.json().catch(() => ({}));
    const paths = Array.isArray(b.paths) ? b.paths.filter((x: unknown) => typeof x === "string").slice(0, 500) : undefined;
    const subject = await gitCommit(exec, homeOf(a)!, String(b.message || ""), paths);
    activity.add({ s: "commit", pane: a.id, project: a.project, w: LABEL.commit, d: subject.slice(0, 200) });
    return json({ ok: true, subject });
  }
  // Vorschau auf eigenem Host: Einmal-Link, mit dem sich der iframe dort anmeldet
  if (req.method === "POST" && p === "/api/preview/ticket") {
    if (!PREVIEW_ORIGIN) return fail(404, "Keine eigene Vorschau-Adresse eingerichtet");
    const port = Number((await req.json().catch(() => ({}))).port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return fail(400, "Port fehlt");
    return json({ url: PREVIEW_ORIGIN + "/__herdr/auth?t=" + encodeURIComponent(PV_GATE.ticket()) + "&to=" + encodeURIComponent("/preview/" + port + "/") });
  }
  // Vorschau schließen: Cookie für absolute Pfade des Dev-Servers löschen
  if (req.method === "DELETE" && p === "/api/preview") return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json", "set-cookie": previewCookie(null, ORIGIN.startsWith("https:")) } });
  // Zusammenfassung über alle Agents
  if (req.method === "GET" && p === "/api/brief") return json(await briefItems());
  if (req.method === "POST" && p === "/api/brief/seen") { briefSeen = Date.now(); writeJson("brief.json", { seenAt: briefSeen }); return json({ ok: true }); }
  if (req.method === "POST" && p === "/api/brief/summarize") {
    const b = await briefItems();
    const errors: string[] = [];
    await mapLimit(b.items.filter(x => !x.summary), 3, async it => {
      try { it.summary = await summarize(exec, it, b.since, aiAsk()); } catch (e: any) { errors.push(it.project + ": " + (e?.message || e)); }
    });
    return json({ ...b, errors });
  }
  // Volltextsuche über alle Verläufe; laufende und schlafende Sitzungen bekommen ihre Pane bzw. eine Markierung
  if (req.method === "GET" && p === "/api/search") {
    try {
      const q = url.searchParams.get("q") || "";
      const r2 = await searchTranscripts(PROJECTS_DIR, q);
      // Codex und opencode dazu, wenn eingeschaltet; alle zusammen nach letzter Aktivität
      const kinds = FEATURES.kinds || ["claude"];
      const more = [
        ...(kinds.includes("codex") ? await searchCodex(q.trim()).catch(() => []) : []),
        ...(kinds.includes("opencode") ? searchOpencode(q.trim()) : []),
      ];
      r2.sessions = [...r2.sessions.map(s => ({ ...s, kind: "claude" })), ...more].sort((a, b) => b.last - a.last).slice(0, 40);
      return json({ ...r2, sessions: r2.sessions.map(s => ({ ...s, pane: poller.snapshot.agents.find(a => a.sessionId === s.sessionId)?.id ?? null, sleeping: sleeping.some(x => x.sessionId === s.sessionId) })) });
    } catch (e) { if (e instanceof SearchError) return fail(e.status, e.message); throw e; }
  }
  // Beendete Sitzung aus der Suche fortsetzen (claude --resume im Projektordner, eigener Space mit Projektnamen)
  if (req.method === "POST" && (r = m(/^\/api\/sessions\/([\w-]+)\/resume$/))) {
    const sid = r[1];
    const running = poller.snapshot.agents.find(a => a.sessionId === sid);
    if (running) return json({ pane: running.id });
    if (sleeping.some(x => x.sessionId === sid)) return fail(409, "Der Agent schläft, bitte aufwecken");
    const b = await body();
    const cwd = String(b.cwd || ""), kind = ["codex", "opencode"].includes(b.kind) ? b.kind : "claude";
    if (!cwd.startsWith("/") || normalize(cwd) !== cwd) return fail(400, "Ordner ungültig");
    try { if (!statSync(cwd).isDirectory() || !(kind === "claude" ? statSync(transcriptPath(cwd, sid)).isFile() : agentSessionExists(kind, sid))) throw 0; } catch { return fail(404, "Sitzung oder Ordner nicht gefunden"); }
    if (waking.has(sid)) return fail(409, "Wird schon fortgesetzt");
    waking.add(sid);
    try {
      const i = kind === "claude" ? await readSession(cwd, sid) : null;
      const name = cwd.split("/").filter(Boolean).pop() || "Agent";
      const pane = await actions.resume({ cwd, sessionId: sid, kind, pane: null, ws: "", wsLabel: poller.snapshot.spaces.find(s => s.label === name)?.label ?? name }, { model: i?.model, effort: i?.effort, mode: i?.mode });
      viewed.set(pane, Date.now());
      return json({ pane });
    } finally { waking.delete(sid); }
  }
  // Kosten zu API-Listenpreisen über die Zeit, je Tag, Projekt, Sitzung und Modell
  if (req.method === "GET" && p === "/api/costs") {
    const days = [7, 30, 90].includes(Number(url.searchParams.get("days"))) ? Number(url.searchParams.get("days")) : 30;
    await costIndex.refresh();
    const r2 = costIndex.report(days);
    return json({ ...r2, bySession: r2.bySession.map(s => ({ ...s, pane: poller.snapshot.agents.find(a => a.sessionId === s.sessionId)?.id ?? null, sleeping: sleeping.some(x => x.sessionId === s.sessionId) })) });
  }
  if (req.method === "GET" && p === "/api/doctor") {
    const kinds = FEATURES.kinds || ["claude"];
    let disk: { free: number; total: number } | null = null;
    try { const st = statfsSync(homedir()); disk = { free: st.bavail * st.bsize, total: st.blocks * st.bsize }; } catch {}
    const tools: Record<string, boolean> = {};
    for (const t of ["claude", "codex", "opencode", "git", "gh", "rg"]) tools[t] = !!whichTool(t);
    return json({ checks: diagnose({
      herdr: poller.snapshot.ok, kinds, tools, diskFreeBytes: disk?.free ?? null, diskTotalBytes: disk?.total ?? null,
      origin: ORIGIN, auth: CFG.auth.kind, pushSubs: pushHub.count(),
      browser: { configured: !!BROWSER, on: !!FEATURES.browser, running: !!BROWSER && !!FEATURES.browser ? await cdpReady() : false },
      usageStatusline: usageState(homedir()) === "an", update: update ? { behind: update.behind } : null, commit: process.env.HERDR_POCKET_COMMIT || "",
    }).map(c => renderCheck(c, x => tr(x, L()), L())) });
  }
  if (req.method === "GET" && p === "/api/snippets") return json({ snippets: cleanSnippets(readJson("snippets.json", [])) });
  if (req.method === "PUT" && p === "/api/snippets") {
    const snippets = cleanSnippets((await body()).snippets);
    writeJson("snippets.json", snippets); return json({ snippets });
  }
  if (req.method === "GET" && p === "/api/activity") return json({ entries: activity.recent(200) });
  if (req.method === "GET" && p === "/api/activity/export") return new Response(toJsonl(activity.recent(500)), { headers: { "content-type": "application/x-ndjson; charset=utf-8", "content-disposition": "attachment; filename=herdr-aktivitaet.jsonl", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  if (req.method === "GET" && p === "/api/settings") return json(settings);
  // App-Icons: welcher Buchstabe gilt und ob passende Icons gespeichert sind; die Seite zeichnet sie sonst und schickt sie
  if (req.method === "GET" && p === "/api/app-icon") { const letter = iconLetter(appName()); return json({ letter, v: appIcons.version(letter) }); }
  if (req.method === "POST" && p === "/api/app-icon") {
    const b: any = await body();
    const letter = iconLetter(appName());
    if (b.letter !== letter) return fail(409, "Der Name der App hat sich geändert");
    const png = {} as Record<IconSize, Uint8Array>;
    for (const s of ICON_SIZES) png[s] = typeof b["png" + s] === "string" && b["png" + s].length < 500_000 ? new Uint8Array(Buffer.from(b["png" + s], "base64")) : new Uint8Array(0);
    try { return json({ letter, v: appIcons.save(letter, png) }); } catch (e) { if (e instanceof IconError) return fail(e.status, e.message); throw e; }
  }
  if (req.method === "PUT" && (r = m(/^\/api\/agents\/([^/]+)\/pin$/))) {
    const a = poller.snapshot.agents.find(x => x.id === r![1]);
    if (!a) return fail(404, "Agent nicht gefunden");
    const b = await body();
    pins = setPin(pins, pinKey(a), !!b.pinned);
    writeJson("pins.json", pins); scheduleState();
    return json({ pinned: !!b.pinned });
  }
  if (req.method === "PUT" && (r = m(/^\/api\/agents\/([^/]+)\/mute$/))) {
    const a = poller.snapshot.agents.find(x => x.id === r![1]);
    if (!a) return fail(404, "Agent nicht gefunden");
    const b = await body();
    mutes = setPin(mutes, pinKey(a), !!b.muted);
    writeJson("mutes.json", mutes); scheduleState();
    return json({ muted: !!b.muted });
  }
  // Anheften über die Claude-Sitzung, auch für schlafende Agents (die haben keine Pane)
  if (req.method === "PUT" && (r = m(/^\/api\/sessions\/([\w-]+)\/pin$/))) {
    const b = await body();
    pins = setPin(pins, r[1], !!b.pinned);
    writeJson("pins.json", pins); scheduleState();
    return json({ pinned: !!b.pinned });
  }
  // Fertige Agents als gesehen markieren (Chat geöffnet oder "Als gesehen markieren"), gilt für alle Geräte
  if (req.method === "POST" && p === "/api/seen") {
    const b = await body();
    const ids = Array.isArray(b.ids) ? b.ids.map(String) : [];
    let n = 0;
    for (const a of poller.snapshot.agents) {
      if (!ids.includes(a.id) || a.status !== "done") continue;
      seen = markSeen(seen, { ...a, lastActive: (await session(a))?.last || mtimeOf(a) || null }); n++;
    }
    if (n) { writeJson("seen.json", seen); scheduleState(); }
    return json({ marked: n });
  }
  if (req.method === "PUT" && p === "/api/settings") {
    const b = await body();
    const sleepHours = SLEEP_HOURS.includes(Number(b.sleepHours)) ? Number(b.sleepHours) : settings.sleepHours;
    const lang = b.lang === "de" || b.lang === "en" ? b.lang : settings.lang || "en";
    let modelDefaults = settings.modelDefaults;
    if (b.modelDefaults !== undefined) {
      if (!b.modelDefaults || typeof b.modelDefaults !== "object" || Array.isArray(b.modelDefaults)) return fail(400, "Modellvorgaben sind ungültig");
      // Geprüft wird nur, was sich ändert: eine früher gültige Vorgabe, deren Modell inzwischen fehlt
      // (Codex entfernt, API-Modell gewechselt), darf das Speichern anderer Einstellungen nicht blockieren.
      // Sie bleibt stehen und wird beim Auflösen übersprungen (defaultForArea).
      const prev: any = settings.modelDefaults || {}, next: any = {};
      const allowed: Record<string, string[] | null> = { global: null, optimize: null, talk: null, agent: FEATURES.kinds || [], job: jobEngines() };
      for (const [area, value] of Object.entries(b.modelDefaults)) {
        if (!(area in allowed)) return fail(400, "Unbekannter Modellbereich");
        if (value === null) continue;
        const v = value as any, old = prev[area];
        if (old && v?.engine === old.engine && v?.model === old.model) { next[area] = old; continue; }
        const cat = typeof v?.engine === "string" ? catalogOf(modelCatalogs(), v.engine) : null;
        if (!cat || typeof v.model !== "string" || !cat.models.some(m => m.id === v.model)) return fail(400, "Unbekanntes Modell");
        if (allowed[area] && !allowed[area]!.includes(cat.engine)) return fail(400, "Diese KI kann das hier nicht");
        next[area] = { engine: cat.engine, model: v.model };
      }
      modelDefaults = next;
    }
    settings = { notify: { blocked: !!b.notify?.blocked, done: !!b.notify?.done, working: !!b.notify?.working, detail: typeof b.notify?.detail === "boolean" ? b.notify.detail : settings.notify.detail === true }, quiet: !!b.quiet, sleepHours, lang, name: cleanName(b.name, settings.name || "herdr"), autoTrust: typeof b.autoTrust === "boolean" ? b.autoTrust : !!settings.autoTrust, modelDefaults };
    setAppLang(lang);
    writeJson("settings.json", settings);
    return json(settings);
  }
  for (const h of extraRoutes) { const res = await h(req, url); if (res) return res; }
  return fail(404, "Nicht gefunden");
}
export const extraRoutes: ((req: Request, url: URL) => Promise<Response | null>)[] = [];

async function serveStatic(p: string): Promise<Response> {
  if (p === "/favicon.svg") return new Response(faviconSvg(appName()), { headers: { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "no-store" } });
  // App-Icons mit dem Buchstaben des Namens (von der Seite gezeichnet, siehe appicon.ts), sonst die festen aus web/
  const ic = /^\/icon-(192|512)\.png$/.exec(p);
  const own = ic ? appIcons.file(Number(ic[1]) as IconSize, iconLetter(appName())) : null;
  if (own) return new Response(own as unknown as BodyInit, { headers: { "content-type": "image/png", "cache-control": "no-cache" } });
  if (p === "/manifest.webmanifest") {
    const base = await Bun.file(join(WEB, "manifest.webmanifest")).json();
    return new Response(JSON.stringify(manifestFor(base, appName(), appIcons.version(iconLetter(appName())))), { headers: { "content-type": "application/manifest+json", "cache-control": "no-cache" } });
  }
  const rel = normalize(p === "/" ? "/index.html" : p).replace(/^(\.\.[/\\])+/, "");
  const f = Bun.file(join(WEB, rel));
  if (!rel.startsWith("/") || !(await f.exists())) return new Response("Nicht gefunden", { status: 404 });
  if (rel.endsWith(".html")) {
    const html = versionPage(await f.text(), WEB);
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...pageHeaders(PREVIEW_ORIGIN) } });
  }
  return new Response(f, { headers: { "content-type": MIME[extname(rel)] || "application/octet-stream", "cache-control": rel.startsWith("/fonts/") ? "public, max-age=31536000, immutable" : "no-cache", "x-content-type-options": "nosniff" } });
}

export const server = Bun.serve({
  hostname: HOST,
  port: PORT,
  idleTimeout: IDLE_TIMEOUT,
  async fetch(req, srv) {
    const url = new URL(req.url);
    if (isLongRequest(url.pathname)) srv.timeout(req, 0);
    if (url.pathname === "/api/health") return json({ ok: true, herdr: poller.snapshot.ok, commit: process.env.HERDR_POCKET_COMMIT || undefined });
    if (url.pathname === "/api/health/browser") {
      if (!BROWSER) return fail(404, "Browser nicht eingerichtet");
      const up = await browserHealth(BROWSER);
      return json({ ok: up }, up ? 200 : 503);
    }
    // Schnittstelle für die Agents (MCP-Server herdr): eigener Token statt Browser-Anmeldung, nur von diesem Rechner
    if (url.pathname.startsWith("/api/agent/")) {
      if (!hostOk(req, ALLOWED_HOSTS) || !agentAuthOk(req, AGENT_TOKEN, srv.requestIP(req)?.address, [HOST])) return fail(401, "Nicht angemeldet");
      return agentRoute(req, url);
    }
    // Eigener Vorschau-Host: nur Dev-Server, nie Seiten oder API der App
    if (PREVIEW_HOST && (req.headers.get("host") || "").toLowerCase() === PREVIEW_HOST) {
      srv.timeout(req, 0);
      return (await previewHostRoute(req, url, {
        gate: PV_GATE, origin: PREVIEW_ORIGIN, appOrigin: ORIGIN, secure: PREVIEW_ORIGIN.startsWith("https:"),
        find: previewOf,
        proxy: (r, t, path, via) => proxyPreview(r, t, path, via, PREVIEW_ORIGIN.startsWith("https:")),
        upgrade: (r, t, path) => {
          const protocols = protocolsOf(r);
          const ok = srv.upgrade(r, { data: { browser: upstreamOf(t).replace(/^http/, "ws") + path, origin: upstreamOf(t), protocols }, headers: protocols.length ? { "Sec-WebSocket-Protocol": protocols[0] } : undefined });
          return ok ? undefined : fail(400, "WebSocket erwartet");
        },
      })) as any;
    }
    // Fremder Host-Header: DNS Rebinding oder falsch eingerichteter Proxy (HERDR_APP_ALLOWED_HOSTS ergänzt die Liste)
    if (!hostOk(req, ALLOWED_HOSTS)) return fail(421, "Unbekannter Host. Zusätzliche Adressen in HERDR_APP_ALLOWED_HOSTS eintragen");
    if (LOCAL) {
      // Adresse für die Bremse: kommt die Verbindung von diesem Rechner (Tunnel), zählt die von Cloudflare gemeldete
      const sock = srv.requestIP(req)?.address;
      const ip = clientIp(req, sock, behindTunnel(sock, process.env.HERDR_APP_TRUST_CF_IP));
      const r = await loginRoute(req, url, LOCAL.check(req), ip); if (r) return r;
    }
    if (verify && !(await verify(req))) {
      // Eigene Anmeldung: Seitenaufrufe zur Login-Seite umleiten, API und WebSocket bekommen 401
      if (LOCAL && req.method === "GET" && !isUpgrade(req) && !url.pathname.startsWith("/api/")) return new Response(null, { status: 302, headers: { location: "/login" } });
      return fail(401, "Nicht angemeldet");
    }
    // Browser-Ansicht: eigene Oberfläche, deshalb ohne X-Herdr-App, aber nur vom eigenen Origin (Schreiben und WebSocket)
    if (subPath(url.pathname) !== null) {
      if (!BROWSER) return fail(404, "Nicht gefunden");
      const write = req.method !== "GET" && req.method !== "HEAD";
      if ((write || isUpgrade(req)) && !sameOrigin(req)) return fail(403, "Anfrage abgelehnt");
      if (isUpgrade(req)) {
        const protocols = protocolsOf(req);
        const ok = srv.upgrade(req, { data: { browser: targetUrl(BROWSER, url, true), protocols }, headers: protocols.length ? { "Sec-WebSocket-Protocol": protocols[0] } : undefined });
        return ok ? undefined as any : fail(400, "WebSocket erwartet");
      }
      return proxyHttp(req, url, BROWSER);
    }
    // Vorschau eines Dev-Servers: /preview/<port>/..., absolute Pfade des Dev-Servers über das Cookie
    // Mit eigenem Vorschau-Host gibt es unter der App keine Vorschau
    const pv = PREVIEW_ORIGIN ? null : previewPath(url.pathname);
    const cport = pv || PREVIEW_ORIGIN ? null : cookiePort(req);
    // WebSockets der Dev-Server (Vite-HMR verbindet sich auf "/"): alles außer /ws und /browser
    const toDev = !!cport && (isUpgrade(req) ? url.pathname !== "/ws" && subPath(url.pathname) === null : !(await isAppPath(url.pathname)));
    if (pv || toDev) {
      if (toDev) srv.timeout(req, 0);
      const target = await previewOf(pv ? pv.port : cport!);
      if (!target) return pv ? fail(404, "Kein Dev-Server auf diesem Port") : fail(404, "Nicht gefunden");
      if (pv && pv.rest === null) return new Response(null, { status: 308, headers: { location: url.pathname + "/" + url.search } });
      const write = req.method !== "GET" && req.method !== "HEAD";
      if ((write || isUpgrade(req)) && !sameOrigin(req)) return fail(403, "Anfrage abgelehnt");
      const path = (pv ? pv.rest! : url.pathname) + url.search;
      if (isUpgrade(req)) {
        const protocols = protocolsOf(req);
        const ok = srv.upgrade(req, { data: { browser: upstreamOf(target).replace(/^http/, "ws") + path, origin: upstreamOf(target), protocols }, headers: protocols.length ? { "Sec-WebSocket-Protocol": protocols[0] } : undefined });
        return ok ? undefined as any : fail(400, "WebSocket erwartet");
      }
      return proxyPreview(req, target, path, !!pv, ORIGIN.startsWith("https:"));
    }
    // Teilen-Ziel der installierten App: das Handy schickt ein Formular ohne X-Herdr-App. Nur ablegen, gesendet wird erst nach Wahl des Agents.
    if (req.method === "POST" && url.pathname === "/share") {
      if (!shareOk(req, ORIGIN)) return fail(403, "Anfrage abgelehnt");
      const form = await req.formData().catch(() => null);
      if (!form) return new Response(null, { status: 303, headers: { location: "/" } });
      const files: { path: string; name: string; img: boolean }[] = [];
      // Höchstens 20 Dateien je Teilen, zusammen höchstens 4 Uploads
      let total = 0;
      for (const f of form.getAll("files").slice(0, 20)) {
        if (!(f instanceof Blob) || !f.size || f.size > MAX_UPLOAD || (total += f.size) > 4 * MAX_UPLOAD) continue;
        const name = (f as any).name || "datei";
        if (/^image\/(png|jpeg|gif|webp|heic|heif)$/.test(f.type) && f.size <= MAX_IMG) {
          mkdirSync(IMG_DIR, { recursive: true });
          const path = join(IMG_DIR, imageName(f.type.split("/")[1].replace("jpeg", "jpg")));
          await Bun.write(path, f); files.push({ path, name, img: true });
        } else files.push({ path: await saveUpload(UPLOAD_DIR, f as any), name, img: false });
      }
      const id = crypto.randomUUID().slice(0, 12);
      for (const [k, v] of shares) if (Date.now() - v.at > 3600_000) shares.delete(k);
      shares.set(id, { at: Date.now(), title: String(form.get("title") || ""), text: String(form.get("text") || ""), url: String(form.get("url") || ""), files });
      return new Response(null, { status: 303, headers: { location: "/?share=" + id } });
    }
    if (!checkCsrf(req)) return fail(403, "Anfrage abgelehnt");
    if (url.pathname === "/ws" && !sameOrigin(req)) return fail(403, "Anfrage abgelehnt");
    if (url.pathname === "/ws") return srv.upgrade(req) ? undefined as any : fail(400, "WebSocket erwartet");
    if (!url.pathname.startsWith("/api/")) return serveStatic(url.pathname);
    try {
      return await route(req, url);
    } catch (e: any) {
      if (e instanceof ActionError || e instanceof GitError || e instanceof WorktreeError) return fail(e.status, e.message);
      console.error(e);
      return fail(500, "Interner Fehler");
    }
  },
  websocket: {
    async open(ws: any) {
      if (ws.data?.browser) { ws.data.bridge = openBridge(ws.data.browser, ws.data.origin ?? ORIGIN, ws.data.protocols || [], ws); return; }
      clients.add(ws);
      try { ws.send(JSON.stringify({ type: "state", data: await stateJson() })); } catch (e) { console.error("WebSocket:", e); }
    },
    close(ws: any, code: number, reason: string) { if (ws.data?.bridge) (ws.data.bridge as Bridge).close(code, reason); else clients.delete(ws); },
    message(ws: any, m) { if (ws.data?.bridge) (ws.data.bridge as Bridge).send(m as any); },
  },
});

// Abo fast aufgebraucht (80 und 95 Prozent): einmal je Fenster eine Push-Nachricht, gemerkt in usage-alerts.json
// Je Abo (Claude, Codex) eigene Liste der gemeldeten Schwellen
function usageAlerts() {
  if (!settings.notify.blocked) return;
  for (const kind of ["claude", "codex"] as const) {
    const file = kind === "claude" ? "usage-alerts.json" : "usage-alerts-codex.json";
    const r = limitAlerts(usageFor(kind, USAGE_SRC), readJson<string[]>(file, []));
    writeJson(file, r.sent);
    for (const al of r.alerts) {
      const at = new Date(al.resetsAt).toLocaleTimeString(L() === "en" ? "en-GB" : "de-DE", { hour: "2-digit", minute: "2-digit", weekday: al.win === "week" ? "short" : undefined });
      pushHub.notifyAll({ title: `${tr(kind === "claude" ? "Claude-Abo fast aufgebraucht" : "Codex-Abo fast aufgebraucht", L())}: ${al.pct} %`, body: `${tr(al.win === "five" ? "5-Stunden-Fenster" : "Wochenlimit", L())}, ${tr("wird zurückgesetzt um", L())} ${at}`, pane: "" }).catch(e => console.error("Push:", e));
    }
  }
}

// Agents schicken dem Nutzer selbst eine Mitteilung oder fragen, was die anderen Agents tun
const AGENT_TOKEN = ensureAgentToken(STATE_DIR);
const agentNotifyLimit = new NotifyLimit(10, 60_000);
async function agentRoute(req: Request, url: URL): Promise<Response> {
  if (req.method === "GET" && url.pathname === "/api/agent/agents")
    return json({ agents: poller.snapshot.agents.map(a => ({ id: a.id, project: a.project, status: a.status, kind: a.kind || "claude", cwd: a.cwd })) });
  if (req.method === "POST" && url.pathname === "/api/agent/notify") {
    const b: any = await req.json().catch(() => ({}));
    const message = String(b.message || "").replace(/\s+/g, " ").trim().slice(0, 300);
    if (!message) return fail(400, "message fehlt");
    if (!agentNotifyLimit.take()) return fail(429, "Zu viele Mitteilungen, bitte später");
    const cwd = String(b.cwd || "");
    const a = cwd ? poller.snapshot.agents.find(x => x.cwd === cwd) : undefined;
    const title = String(b.title || "").replace(/\s+/g, " ").trim().slice(0, 80) || (a ? a.project : settings.name || "herdr");
    await pushHub.notifyAll({ title, body: message, pane: a?.id || "" });
    activity.add({ s: "notify", pane: a?.id || "", project: a?.project || "", w: LABEL.notify, d: message });
    return json({ ok: true, devices: pushHub.count() });
  }
  return fail(404, "Nicht gefunden");
}

// Web Push
const vapidKey = setupVapid(/^https:/.test(ORIGIN) ? ORIGIN : "mailto:herdr-app@localhost");
const pushHub = new PushHub();
// Gescheitertes Update mit Rücksprung (ctl hat diese App mit dem vorigen Image neu gestartet): einmal melden
{
  const seen = readJson<string[]>("ctl-seen.json", []);
  const f = DOCKER === "image" ? ctlFailure(STATE_DIR, seen) : null;
  if (f) {
    updateFailed = f.msg;
    writeJson("ctl-seen.json", [f.id, ...seen].slice(0, 20));
    activity.add({ s: "update", pane: "", project: "herdr-pocket", w: "Update fehlgeschlagen", d: f.msg });
    void pushHub.notifyAll({ title: tr("Update fehlgeschlagen", L()), body: tr(f.msg, L()), pane: "" }).catch(() => {});
  }
}
// PR-Test: der Wächter hat auf Production zurückgesetzt (pr-rollback.json), einmal melden; läuft ein PR-Test,
// meldet sich dieser Stand nach einer Minute ohne Absturz gesund (Spec Abschnitte 6 und 7)
if (!DOCKER) {
  const rb = takeRollback(STATE_DIR);
  if (rb) {
    const msg = "PR #" + rb.number + " ließ sich nicht starten, zurück auf Production. Grund: " + rb.reason + (rb.codeReset || rb.reason.includes("Code nicht zurückgesetzt") ? "" : " Code nicht zurückgesetzt, bitte von Hand.");
    updateFailed = msg;
    activity.add({ s: "update", pane: "", project: "herdr-pocket", w: "Rückfall auf Production", d: msg + (rb.log ? "\n\n" + rb.log.slice(-3000) : "") });
    void pushHub.notifyAll({ title: tr("Rückfall auf Production", L()), body: tr(msg, L()).slice(0, 180), pane: "" }).catch(() => {});
    const token = telegramToken(STATE_DIR), chat = telegramOf(STATE_DIR)?.chat;
    if (token && chat) void sendTelegram(token, chat, tr(msg, L())).catch(e => console.error("Telegram:", e));
  }
  // Zustand des App-Ordners sofort prüfen, nicht erst mit der Update-Prüfung nach 20 s: sonst fehlt der Seite direkt
  // nach einem Wechsel das Banner samt Zurück
  void appState(exec, APP_ROOT, STATE_DIR).then(s => { if (!appSt) appSt = s; broadcast({ type: "update", data: updateView() }); }).catch(e => console.error("Zustand des App-Ordners:", e));
  if (readMarker(STATE_DIR)) setTimeout(tryHealthy, HEALTHY_AFTER);
}
hooks.onStatus.push((a, _from, to, s) => {
  if (!shouldNotify(to, s, new Date(), isPinned(mutes, a))) return;
  const waiting = waitingCount(poller.snapshot.agents, a.id, to);
  const pushPayload = (...x: Parameters<typeof basePayload>) => ({ ...basePayload(...x), waiting });
  if (to === "done" && settings.notify.detail === true) {
    // Fertig: letzte Antwort des Agents als Text, damit man ohne Öffnen sieht, was rausgekommen ist
    void session(a).then(i => { const t = [...(i?.feed || [])].reverse().find(f => f.t === "text") as { v: string } | undefined; return pushHub.notifyAll(pushPayload(a, to, L(), null, true, t?.v || "")); }).catch(e => console.error("Push:", e));
    return;
  }
  if (to !== "blocked") { pushHub.notifyAll(pushPayload(a, to, L())).catch(e => console.error("Push:", e)); return; }
  // Freigabe: den Dialog kurz abwarten (erscheint oft erst nach dem Statuswechsel), damit Befehl und Knöpfe mitkommen
  void (async () => {
    let d: Awaited<ReturnType<typeof actions.dialog>> | null = null;
    for (let i = 0; i < 4 && !d; i++) { d = await actions.dialog(a.id).catch(() => null); if (!d) await Bun.sleep(400); }
    await pushHub.notifyAll(pushPayload(a, to, L(), d, settings.notify.detail === true));
  })().catch(e => console.error("Push:", e));
});
extraRoutes.push(async (req, url) => {
  if (req.method === "GET" && url.pathname === "/api/push/key") return json({ key: vapidKey, subscribed: pushHub.count() });
  if (req.method === "POST" && url.pathname === "/api/push/subscribe") {
    try { pushHub.subscribe(await req.json()); } catch { return fail(400, "Ungültiges Abo"); }
    return json({ ok: true });
  }
  if (req.method === "POST" && url.pathname === "/api/push/test") {
    await pushHub.notifyAll({ title: settings.name || "herdr", body: tr("Testnachricht: Push funktioniert.", L()), pane: "" });
    return json({ ok: true, subscribed: pushHub.count() });
  }
  return null;
});

poller.start(1000);
console.log(`herdr App lauscht auf http://${HOST}:${PORT}${DEV ? " (DEV, ohne Access-Prüfung)" : ""}`);
