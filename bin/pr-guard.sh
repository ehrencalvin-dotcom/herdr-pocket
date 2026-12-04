#!/usr/bin/env bash
# Wächter für PR-Tests (Spec 2026-12-04-pr-testen, Abschnitt 7). Läuft außerhalb der App, eingerichtet von
# bin/pr-guard-setup.sh als Kopie unter ~/.local/share/herdr-pocket/pr-guard.sh, damit ein getesteter PR ihn nicht ändert.
#
#   pr-guard.sh pre  <stateDir> <bun>   ExecStartPre der App-Unit: zählt Startversuche, ab dem dritten Rückfall
#   pr-guard.sh tick <stateDir> <bun>   Timer jede Minute: keine Gesundmeldung nach 3 Minuten, dann Rückfall
#
# Marker <stateDir>/pr-test.json (einzeilig, von server/prtest.ts geschrieben). Ohne Marker oder mit "healthy":true
# greift der Wächter nie ein. JSON liest und schreibt er nur über "<bun> -e", ohne jq oder python3.
# Rückfall: App-Ordner zurück auf main bei prodSha, bun install, <stateDir> nach <stateDir>.pr-broken, Sicherung
# zurück nach <stateDir>, Notiz <stateDir>/pr-rollback.json für die App. Der Marker bleibt im verschobenen Ordner.
# Im Modus pre endet das Skript immer mit 0: der Start der App darf nie am Wächter scheitern.
set -u

MODE=${1:-}
STATE_DIR=${2:-}
BUN=${3:-}
STATE_DIR=${STATE_DIR%/}
DEFAULT_UNIT=herdr-pocket.service
MAX_ATTEMPTS=3
GRACE_MS=180000

log() { printf 'pr-guard: %s\n' "$*" >&2; }

# Ein einziges Bun-Skript für alle JSON-Zugriffe, gesteuert über Umgebungsvariablen (G_OP, G_MARKER, ...).
#   read:  gibt healthy (1/0), attempts, Alter in ms, prodSha, appDir, unit, backup zeilenweise aus
#   incr:  attempts + 1 (atomar über Umbenennen), gibt den neuen Wert aus; bei healthy:true unverändert
#   note:  schreibt G_OUT = {number,title,reason,log,at} aus dem Marker G_MARKER
# shellcheck disable=SC2016
JS='const fs=require("fs");const e=process.env;
const m=JSON.parse(fs.readFileSync(e.G_MARKER,"utf8"));
if(!m||typeof m!=="object"||Array.isArray(m))throw new Error("Marker ist kein Objekt");
const one=v=>String(v??"").replace(/[\r\n]/g," ");
const put=(f,o)=>{const t=f+".tmp";fs.writeFileSync(t,JSON.stringify(o)+"\n",{mode:0o600});fs.renameSync(t,f);};
if(e.G_OP==="incr"){if(m.healthy!==true){m.attempts=(Number(m.attempts)||0)+1;put(e.G_MARKER,m);}console.log(Number(m.attempts)||0);}
else if(e.G_OP==="note"){put(e.G_OUT,{number:m.number,title:String(m.title??""),reason:e.G_REASON,log:e.G_LOG??"",at:Date.now()});}
else{console.log([m.healthy===true?1:0,Number(m.attempts)||0,Date.now()-(Number(m.switchedAt)||0),one(m.prodSha),one(m.appDir),one(m.unit),one(m.backup)].join("\n"));}'

js() { "$BUN" -e "$JS"; }

# Marker lesen; setzt HEALTHY ATTEMPTS AGE PROD_SHA APP_DIR UNIT BACKUP. Fehler: Rückgabe 1, nichts geändert.
read_marker() {
  local out
  out=$(G_OP=read G_MARKER="$MARKER" js) || { log "Marker $MARKER ließ sich nicht lesen, keine Änderung"; return 1; }
  { IFS= read -r HEALTHY; IFS= read -r ATTEMPTS; IFS= read -r AGE; IFS= read -r PROD_SHA
    IFS= read -r APP_DIR; IFS= read -r UNIT; IFS= read -r BACKUP; } <<< "$out"
  case "$HEALTHY" in 0|1) ;; *) log "Marker $MARKER unverständlich, keine Änderung"; return 1 ;; esac
  [[ "$ATTEMPTS" =~ ^[0-9]+$ ]] || ATTEMPTS=0
  [[ "$AGE" =~ ^-?[0-9]+$ ]] || AGE=0
  [[ "$UNIT" =~ ^[A-Za-z0-9@._:-]+$ ]] || { log "Unit im Marker ungültig, nehme $DEFAULT_UNIT"; UNIT=$DEFAULT_UNIT; }
  return 0
}

# Ein App-Ordner, in dem reset --hard erlaubt ist: eigenes .git-Verzeichnis, keine weiteren Worktrees.
app_dir_ok() {
  local d=$1 n
  case "$d" in /*) ;; *) log "App-Ordner im Marker ist kein absoluter Pfad: $d"; return 1 ;; esac
  [ -d "$d/.git" ] || { log "$d ist kein eigener Git-Klon (Worktree oder fehlt), Code bleibt unverändert"; return 1; }
  n=$(git -C "$d" worktree list --porcelain 2>/dev/null | grep -c '^worktree ')
  [ "$n" = 1 ] || { log "$d hat weitere Worktrees, Code bleibt unverändert"; return 1; }
  return 0
}

# Code zurück auf Production. Fehler werden gemeldet, der Rest des Rückfalls läuft trotzdem.
reset_code() {
  if ! [[ "$PROD_SHA" =~ ^[0-9a-f]{7,64}$ ]]; then log "prodSha im Marker ungültig, Code bleibt unverändert"; return 1; fi
  app_dir_ok "$APP_DIR" || return 1
  if ! git -C "$APP_DIR" checkout -q main 2>/dev/null; then
    git -C "$APP_DIR" checkout -q -f main || { log "git checkout main in $APP_DIR fehlgeschlagen"; return 1; }
  fi
  git -C "$APP_DIR" reset -q --hard "$PROD_SHA" || { log "git reset --hard $PROD_SHA in $APP_DIR fehlgeschlagen"; return 1; }
  (cd "$APP_DIR" && "$BUN" install --frozen-lockfile >/dev/null) || { log "bun install in $APP_DIR fehlgeschlagen"; return 1; }
  return 0
}

# Daten zurück: Sicherung erst daneben kopieren, dann tauschen. So fehlt STATE_DIR nie länger als zwischen zwei mv,
# und ohne brauchbare Sicherung bleiben die Daten, wie sie sind (nur der Marker geht).
# Gibt den Pfad aus, unter dem der Marker danach liegt.
restore_state() {
  local broken="$STATE_DIR.pr-broken" tmp="$STATE_DIR.pr-restore"
  rm -rf "$tmp"
  if [ -n "$BACKUP" ] && [ -d "$BACKUP" ] && [ "$BACKUP" != "$STATE_DIR" ] && cp -a "$BACKUP" "$tmp"; then
    rm -f "$tmp/pr-test.json"
    if rm -rf "$broken" && mv "$STATE_DIR" "$broken"; then
      if mv "$tmp" "$STATE_DIR"; then echo "$broken/pr-test.json"; return 0; fi
      log "Sicherung ließ sich nicht nach $STATE_DIR legen, alter Stand zurück"
      mv "$broken" "$STATE_DIR" || log "$STATE_DIR fehlt, Daten liegen in $broken"
    else
      log "$STATE_DIR ließ sich nicht nach $broken verschieben"
    fi
    rm -rf "$tmp"
  else
    rm -rf "$tmp"
    log "Sicherung ${BACKUP:-?} fehlt oder ließ sich nicht kopieren, Daten bleiben unverändert"
  fi
  echo "$MARKER"
}

# Vollständiger Rückfall. $1 Grund, $2 Protokollzeilen.
rollback() {
  local reason=$1 journal=$2 marker_now
  log "Rückfall auf Production ($reason)"
  reset_code
  marker_now=$(restore_state)
  mkdir -p "$STATE_DIR"
  G_OP=note G_MARKER="$marker_now" G_OUT="$STATE_DIR/pr-rollback.json" G_REASON="$reason" G_LOG="$journal" js \
    || log "pr-rollback.json ließ sich nicht schreiben"
  # Marker ist im verschobenen Ordner; liegt er noch in STATE_DIR (keine Sicherung), hier entfernen
  rm -f "$STATE_DIR/pr-test.json" "$STATE_DIR/pr-test.json.tmp"
}

journal() { journalctl --user -u "$UNIT" -n 30 --no-pager 2>&1 | tail -n 30; }

# Sperre gegen gleichzeitiges pre und tick; liegt neben STATE_DIR, weil STATE_DIR beim Rückfall verschoben wird
lock() {
  command -v flock >/dev/null 2>&1 || return 0
  exec 9>>"$STATE_DIR.pr-guard.lock" || return 0
  flock -w 120 9 || log "Sperre $STATE_DIR.pr-guard.lock nicht bekommen, mache trotzdem weiter"
}
unlock() { exec 9>&-; }

# Muss der Wächter eingreifen? pre: jeder Start ohne Gesundmeldung zählt. tick: erst nach Ablauf der Frist.
due() {
  [ "$HEALTHY" = 1 ] && return 1
  [ "$MODE" = pre ] && return 0
  [ "$AGE" -gt "$GRACE_MS" ]
}

main() {
  case "$MODE" in pre|tick) ;; *) log "Aufruf: pr-guard.sh pre|tick <stateDir> <bun>"; return 2 ;; esac
  [ -n "$STATE_DIR" ] && [ -n "$BUN" ] || { log "Aufruf: pr-guard.sh $MODE <stateDir> <bun>"; return 2; }
  MARKER="$STATE_DIR/pr-test.json"
  [ -f "$MARKER" ] || return 0
  command -v "$BUN" >/dev/null 2>&1 || { log "Bun fehlt unter $BUN"; return 1; }
  # Erst ohne Sperre prüfen, ob überhaupt etwas zu tun ist: im Normalfall (gesund, Frist läuft) bleibt alles unberührt.
  # Danach mit Sperre erneut lesen, falls pre und tick gleichzeitig laufen.
  read_marker || return 1
  due || return 0
  lock
  [ -f "$MARKER" ] || return 0
  read_marker || return 1
  due || return 0

  if [ "$MODE" = pre ]; then
    local n
    n=$(G_OP=incr G_MARKER="$MARKER" js) || { log "attempts ließ sich nicht schreiben"; return 1; }
    [[ "$n" =~ ^[0-9]+$ ]] || return 1
    [ "$n" -ge "$MAX_ATTEMPTS" ] || return 0
    rollback "$MAX_ATTEMPTS Startversuche" "$(journal)"
    return 0
  fi

  local j
  j=$(journal)
  systemctl --user stop "$UNIT" || log "systemctl --user stop $UNIT fehlgeschlagen"
  rollback "keine Gesundmeldung nach 3 Minuten" "$j"
  # Sperre vor dem Start lösen: der Start führt pre aus, das sonst auf die Sperre warten würde
  unlock
  systemctl --user start "$UNIT" || log "systemctl --user start $UNIT fehlgeschlagen"
  return 0
}

main
rc=$?
[ "$MODE" = pre ] && exit 0
exit "$rc"
