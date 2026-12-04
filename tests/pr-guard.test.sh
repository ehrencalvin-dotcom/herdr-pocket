#!/usr/bin/env bash
# Tests für bin/pr-guard.sh (Wächter für PR-Tests) und bin/pr-guard-setup.sh (Einrichtung): temporäres Git-Repo als
# App-Ordner, gefälschtes systemctl, journalctl und bun im PATH (bun leitet "-e" an das echte Bun weiter, "install"
# protokolliert nur). HOME zeigt auf einen temporären Ordner, echte Units werden nie angefasst.
set -uo pipefail
cd "$(dirname "$0")/.."
REPO=$PWD
REAL_BUN=$(command -v bun) || { echo "FEHL bun fehlt"; exit 1; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
FAIL=0
check() { local name=$1; shift; if "$@"; then echo "ok   $name"; else echo "FEHL $name"; FAIL=1; fi; }
not() { ! "$@"; }

export HOME="$T/home"; mkdir -p "$HOME"
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
export GIT_CONFIG_NOSYSTEM=1
mkdir -p "$T/bin"
cat > "$T/bin/systemctl" <<'S'
#!/bin/bash
echo "$*" >> "$FAKE_LOG/systemctl.log"
S
cat > "$T/bin/journalctl" <<'S'
#!/bin/bash
echo "$*" >> "$FAKE_LOG/journalctl.log"
printf '%s\n' 'Dez 04 10:00:01 host bun[1]: Fehler: "kaputt"' 'Dez 04 10:00:02 host systemd[1]: Main process exited'
S
cat > "$T/bin/bun" <<S
#!/bin/bash
if [ "\${1:-}" = install ]; then echo "install \$* in \$PWD" >> "\$FAKE_LOG/bun.log"; exit "\${FAKE_BUN_INSTALL_RC:-0}"; fi
exec "$REAL_BUN" "\$@"
S
chmod +x "$T/bin/systemctl" "$T/bin/journalctl" "$T/bin/bun"
export PATH="$T/bin:$PATH"
export FAKE_LOG="$T/log"
BUN="$T/bin/bun"
GUARD="$REPO/bin/pr-guard.sh"
UNITNAME=herdr-pocket-test.service

APP="$T/app"
CFG="$T/cfg"
STATE="$CFG/herdr-app"
BACKUP="$CFG/herdr-app.pr-backup"
git init -q -b main "$APP"
echo eins > "$APP/f"; git -C "$APP" add f; git -C "$APP" commit -q -m eins
PROD=$(git -C "$APP" rev-parse HEAD)
git -C "$APP" checkout -q -b pr
echo zwei > "$APP/f"; git -C "$APP" commit -q -am zwei
PRSHA=$(git -C "$APP" rev-parse HEAD)

# Ausgangslage: App auf dem PR-Stand (losgelöst), STATE_DIR mit Datei a, Sicherung mit Datei b
fresh() {
  git -C "$APP" checkout -q --detach "$PRSHA"
  rm -rf "$CFG" "$FAKE_LOG"; mkdir -p "$STATE" "$BACKUP" "$FAKE_LOG"
  echo a > "$STATE/a"; echo b > "$BACKUP/b"
}
now_ms() { echo $(( $(date +%s) * 1000 )); }
marker() { # healthy attempts switchedAt
  printf '{"number":26,"title":"Neue \\"Ansicht\\"","sha":"%s","prodSha":"%s","switchedAt":%s,"healthy":%s,"attempts":%s,"backup":"%s","appDir":"%s","unit":"%s"}\n' \
    "$PRSHA" "$PROD" "$3" "$1" "$2" "$BACKUP" "$APP" "$UNITNAME" > "$STATE/pr-test.json"
}
snap() { { git -C "$APP" rev-parse HEAD; git -C "$APP" rev-parse --abbrev-ref HEAD; find "$CFG" -type f -exec sha256sum {} + | sort; ls -la "$CFG"; } 2>&1 | sha256sum; }
attempts() { "$REAL_BUN" -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).attempts)' "$STATE/pr-test.json"; }
note() { "$REAL_BUN" -e 'const n=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(n[process.argv[2]])' "$STATE/pr-rollback.json" "$1"; }
head_is() { test "$(git -C "$APP" rev-parse HEAD)" = "$1"; }
branch_is() { test "$(git -C "$APP" rev-parse --abbrev-ref HEAD)" = "$1"; }
log_has() { grep -qF -- "$2" "$FAKE_LOG/$1" 2>/dev/null; }
rolled_back() { head_is "$PROD" && branch_is main && test -f "$STATE/b" && test ! -e "$STATE/a" && test -f "$STATE/pr-rollback.json" \
  && test ! -e "$STATE/pr-test.json" && test -f "$STATE.pr-broken/a" && test -f "$STATE.pr-broken/pr-test.json"; }

# ---------- pre ----------
fresh
before=$(snap)
check "pre ohne Marker: Exit 0" "$GUARD" pre "$STATE" "$BUN"
check "pre ohne Marker: nichts geändert" test "$(snap)" = "$before"
check "pre ohne Marker: kein bun install" test ! -e "$FAKE_LOG/bun.log"

fresh; marker true 0 "$(now_ms)"
before=$(snap)
for _ in 1 2 3; do "$GUARD" pre "$STATE" "$BUN"; done
check "pre mit healthy:true dreimal: nichts geändert" test "$(snap)" = "$before"

fresh; marker false 0 "$(now_ms)"
"$GUARD" pre "$STATE" "$BUN"
check "pre 1: attempts 1" test "$(attempts)" = 1
check "pre 1: HEAD unverändert" head_is "$PRSHA"
"$GUARD" pre "$STATE" "$BUN"
check "pre 2: attempts 2" test "$(attempts)" = 2
check "pre 2: HEAD unverändert" head_is "$PRSHA"
check "pre 2: Daten unverändert" test -f "$STATE/a"
check "pre 3: Exit 0" "$GUARD" pre "$STATE" "$BUN"
check "pre 3: Rückfall (HEAD prodSha, main, Sicherung zurück, alter Ordner unter .pr-broken)" rolled_back
check "pre 3: bun install --frozen-lockfile im App-Ordner" log_has bun.log "install --frozen-lockfile in $APP"
check "pre 3: Grund 3 Startversuche" test "$(note reason)" = "3 Startversuche"
check "pre 3: Nummer und Titel in der Rückfallnotiz" test "$(note number) $(note title)" = '26 Neue "Ansicht"'
check "pre 3: Protokoll in der Rückfallnotiz" bash -c '[[ "$1" == *"Fehler: \"kaputt\""*"Main process exited"* ]]' _ "$(note log)"
check "pre 3: Protokoll der Unit aus dem Marker" log_has journalctl.log "--user -u $UNITNAME -n 30"
check "pre 3: codeReset true" test "$(note codeReset)" = true
check "pre 3: Zeitpunkt in ms" test "$(note at)" -ge $(( $(now_ms) - 60000 ))
check "pre: startet die Unit nicht selbst" not log_has systemctl.log "start"
before=$(snap)
check "pre nach Rückfall erneut: Exit 0" "$GUARD" pre "$STATE" "$BUN"
check "pre nach Rückfall erneut: nichts geändert" test "$(snap)" = "$before"

# alte .pr-broken wird ersetzt
fresh; mkdir -p "$STATE.pr-broken"; echo alt > "$STATE.pr-broken/alt"; marker false 2 "$(now_ms)"
"$GUARD" pre "$STATE" "$BUN"
check "Rückfall ersetzt alten .pr-broken" bash -c 'test -f "$1/a" && test ! -e "$1/alt"' _ "$STATE.pr-broken"
check "Rückfall mit altem .pr-broken" rolled_back

# Ohne Sicherung: Daten bleiben, Marker weg, Rückfallnotiz da
fresh; rm -rf "$BACKUP"; marker false 2 "$(now_ms)"
"$GUARD" pre "$STATE" "$BUN"
check "ohne Sicherung: Code zurück" head_is "$PROD"
check "ohne Sicherung: Daten bleiben, Marker weg, Notiz da" bash -c 'test -f "$1/a" && test ! -e "$1/pr-test.json" && test -f "$1/pr-rollback.json"' _ "$STATE"

# pre darf den App-Start nie scheitern lassen
fresh; echo '{kaputt' > "$STATE/pr-test.json"
before=$(snap)
check "pre mit kaputtem Marker: Exit 0" "$GUARD" pre "$STATE" "$BUN" 2>/dev/null
check "pre mit kaputtem Marker: nichts geändert" test "$(snap)" = "$before"
fresh; marker false 0 "$(now_ms)"
check "pre ohne bun: Exit 0" "$GUARD" pre "$STATE" "$T/gibtsnicht" 2>/dev/null
check "pre ohne Argumente: Exit 0" "$GUARD" pre 2>/dev/null

# App-Ordner mit weiterem Worktree: nie reset --hard dort
fresh; git -C "$APP" worktree add -q "$T/wt" main 2>/dev/null; marker false 2 "$(now_ms)"
"$GUARD" pre "$STATE" "$BUN" 2>/dev/null
check "App-Ordner mit Worktree: HEAD unangetastet" head_is "$PRSHA"
check "App-Ordner mit Worktree: Marker trotzdem weg, Notiz da" bash -c 'test ! -e "$1/pr-test.json" && test -f "$1/pr-rollback.json"' _ "$STATE"
check "App-Ordner mit Worktree: codeReset false, im Grund erwähnt" test "$(note codeReset) $(note reason)" = "false 3 Startversuche (Code nicht zurückgesetzt)"
git -C "$APP" worktree remove --force "$T/wt"

# bun install scheitert: Rückfall der Daten trotzdem, Notiz sagt codeReset false
fresh; marker false 2 "$(now_ms)"
FAKE_BUN_INSTALL_RC=1 "$GUARD" pre "$STATE" "$BUN" 2>/dev/null
check "bun install scheitert: Marker weg, Daten zurück" bash -c 'test ! -e "$1/pr-test.json" && test -f "$1/b"' _ "$STATE"
check "bun install scheitert: codeReset false" test "$(note codeReset)" = false

# Sicherung ohne uploads/ (zu groß): laufendes uploads/ kommt in den wiederhergestellten Stand
fresh; mkdir -p "$STATE/uploads"; echo bild > "$STATE/uploads/u.png"; marker false 2 "$(now_ms)"
"$GUARD" pre "$STATE" "$BUN" 2>/dev/null
check "Sicherung ohne uploads: Rückfall" rolled_back
check "Sicherung ohne uploads: uploads/ bleibt im Stand" test "$(cat "$STATE/uploads/u.png" 2>/dev/null)" = bild
check "Sicherung ohne uploads: nicht in .pr-broken, kein Merkzeichen, kein .pr-restore" \
  bash -c 'test ! -e "$1.pr-broken/uploads" && test -z "$(ls -A "$1" | grep pr-guard)" && test ! -e "$1.pr-restore"' _ "$STATE"
# Sicherung mit uploads/: die gesicherten gelten, die laufenden landen in .pr-broken
fresh; mkdir -p "$STATE/uploads" "$BACKUP/uploads"; echo neu > "$STATE/uploads/u.png"; echo alt > "$BACKUP/uploads/u.png"; marker false 2 "$(now_ms)"
"$GUARD" pre "$STATE" "$BUN" 2>/dev/null
check "Sicherung mit uploads: gesicherte zurück, laufende in .pr-broken" \
  test "$(cat "$STATE/uploads/u.png") $(cat "$STATE.pr-broken/uploads/u.png")" = "alt neu"

# Unterbrochener Rückfall zwischen den beiden mv: STATE_DIR fehlt, .pr-restore da
fresh; marker false 2 "$(now_ms)"; mv "$STATE" "$STATE.pr-broken"; cp -a "$BACKUP" "$STATE.pr-restore"
check "unterbrochen: pre Exit 0" "$GUARD" pre "$STATE" "$BUN" 2>/dev/null
check "unterbrochen: Tausch zu Ende geführt, .pr-broken bleibt" \
  bash -c 'test -f "$1/b" && test ! -e "$1.pr-restore" && test -f "$1.pr-broken/a" && test -f "$1.pr-broken/pr-test.json"' _ "$STATE"
# Unterbrochen nach dem Mitnehmen von uploads/, vor dem Tausch: uploads/ zurück, .pr-restore weg
fresh; cp -a "$BACKUP" "$STATE.pr-restore"; mkdir -p "$STATE.pr-restore/uploads"; echo bild > "$STATE.pr-restore/uploads/u.png"
touch "$STATE.pr-restore/.pr-guard-live-uploads"
"$GUARD" pre "$STATE" "$BUN" 2>/dev/null
check "unterbrochen mit uploads: zurück im Stand, .pr-restore weg" \
  bash -c 'test "$(cat "$1/uploads/u.png")" = bild && test ! -e "$1.pr-restore" && test -f "$1/a"' _ "$STATE"

# ---------- tick ----------
fresh; marker false 0 $(( $(now_ms) - 10000 ))
before=$(snap)
"$GUARD" tick "$STATE" "$BUN"
check "tick vor 10 s: nichts geändert" test "$(snap)" = "$before"
check "tick vor 10 s: kein systemctl" test ! -e "$FAKE_LOG/systemctl.log"

fresh; marker true 0 $(( $(now_ms) - 200000 ))
before=$(snap)
"$GUARD" tick "$STATE" "$BUN"
check "tick healthy:true vor 200 s: nichts geändert" test "$(snap)" = "$before"

fresh; marker false 1 $(( $(now_ms) - 200000 ))
"$GUARD" tick "$STATE" "$BUN"
check "tick vor 200 s: Rückfall" rolled_back
check "tick vor 200 s: Grund keine Gesundmeldung" test "$(note reason)" = "keine Gesundmeldung nach 3 Minuten"
check "tick: stop und start der Unit aus dem Marker, in dieser Reihenfolge" \
  test "$(cat "$FAKE_LOG/systemctl.log")" = "$(printf '%s\n' "--user stop $UNITNAME" "--user reset-failed $UNITNAME" "--user start $UNITNAME")"
before=$(snap); rm -f "$FAKE_LOG/systemctl.log"
"$GUARD" tick "$STATE" "$BUN"
check "tick: codeReset true" test "$(note codeReset)" = true
check "tick nach Rückfall erneut: nichts geändert, kein systemctl" bash -c 'test "$1" = "$2" && test ! -e "$3"' _ "$(snap)" "$before" "$FAKE_LOG/systemctl.log"

# Marker mitten im Wechsel (switchedAt in der Zukunft, bun install und Probestart laufen): tick wartet, pre zählt
fresh; marker false 0 $(( $(now_ms) + 6 * 60000 ))
before=$(snap)
"$GUARD" tick "$STATE" "$BUN"
check "tick mit switchedAt in der Zukunft: nichts geändert, kein systemctl" bash -c 'test "$1" = "$2" && test ! -e "$3"' _ "$(snap)" "$before" "$FAKE_LOG/systemctl.log"
"$GUARD" pre "$STATE" "$BUN"
check "pre mit switchedAt in der Zukunft: Neustart zählt" test "$(attempts)" = 1

# Marker ohne switchedAt: tick wartet, statt sofort zurückzusetzen
fresh; marker false 0 null
before=$(snap)
"$GUARD" tick "$STATE" "$BUN"
check "tick ohne switchedAt: nichts geändert, kein systemctl" bash -c 'test "$1" = "$2" && test ! -e "$3"' _ "$(snap)" "$before" "$FAKE_LOG/systemctl.log"

# Sperre belegt (pre mitten im Rückfall): tick gibt auf, statt parallel zu arbeiten
if command -v flock >/dev/null; then
  fresh; marker false 0 $(( $(now_ms) - 200000 ))
  exec 8>>"$STATE.pr-guard.lock"; flock 8
  before=$(snap)
  PR_GUARD_LOCK_WAIT=1 "$GUARD" tick "$STATE" "$BUN" 2>/dev/null
  check "tick bei belegter Sperre: nichts geändert, kein systemctl" bash -c 'test "$1" = "$2" && test ! -e "$3"' _ "$(snap)" "$before" "$FAKE_LOG/systemctl.log"
  PR_GUARD_LOCK_WAIT=1 "$GUARD" pre "$STATE" "$BUN" 2>/dev/null
  check "pre bei belegter Sperre: zählt nicht, Exit 0" test "$(attempts)" = 0
  exec 8>&-
  "$GUARD" tick "$STATE" "$BUN" 2>/dev/null
  check "tick nach freigegebener Sperre: Rückfall" rolled_back
fi

# ---------- pr-guard-setup.sh ----------
rm -rf "$FAKE_LOG"; mkdir -p "$FAKE_LOG"
UD="$HOME/.config/systemd/user"
"$REPO/bin/pr-guard-setup.sh" herdr-pocket.service "$STATE" "$BUN"; r1=$?
s1=$(cat "$UD/herdr-pocket.service.d/pr-guard.conf" "$UD/herdr-pocket-pr-guard.service" "$UD/herdr-pocket-pr-guard.timer" "$HOME/.local/share/herdr-pocket/pr-guard.sh" 2>&1 | sha256sum)
"$REPO/bin/pr-guard-setup.sh" herdr-pocket.service "$STATE" "$BUN"; r2=$?
s2=$(cat "$UD/herdr-pocket.service.d/pr-guard.conf" "$UD/herdr-pocket-pr-guard.service" "$UD/herdr-pocket-pr-guard.timer" "$HOME/.local/share/herdr-pocket/pr-guard.sh" 2>&1 | sha256sum)
check "setup: zweimal Exit 0" test "$r1$r2" = 00
check "setup: Wächter kopiert und ausführbar" bash -c 'test -x "$1" && cmp -s "$1" "$2" && test "$(stat -c %a "$1")" = 755' _ "$HOME/.local/share/herdr-pocket/pr-guard.sh" "$GUARD"
check "setup: Drop-in mit ExecStartPre" bash -c 'grep -qx "\[Service\]" "$1" && grep -qxF "ExecStartPre=-%h/.local/share/herdr-pocket/pr-guard.sh pre $2 $3" "$1"' _ "$UD/herdr-pocket.service.d/pr-guard.conf" "$STATE" "$BUN"
check "setup: Drop-in verlängert die Startfrist" grep -qx "TimeoutStartSec=5min" "$UD/herdr-pocket.service.d/pr-guard.conf"
check "setup: Dienst oneshot mit tick" bash -c 'grep -qx "Type=oneshot" "$1" && grep -qxF "ExecStart=%h/.local/share/herdr-pocket/pr-guard.sh tick $2 $3" "$1"' _ "$UD/herdr-pocket-pr-guard.service" "$STATE" "$BUN"
check "setup: Timer jede Minute, in timers.target" bash -c 'grep -qx "OnUnitActiveSec=60" "$1" && grep -qx "OnBootSec=60" "$1" && grep -qx "WantedBy=timers.target" "$1"' _ "$UD/herdr-pocket-pr-guard.timer"
check "setup: Inhalt beim zweiten Lauf gleich" test "$s1" = "$s2"
check "setup: daemon-reload" log_has systemctl.log "--user daemon-reload"
check "setup: Timer eingeschaltet" log_has systemctl.log "--user enable --now herdr-pocket-pr-guard.timer"
check "setup ohne Argumente: Fehler" not "$REPO/bin/pr-guard-setup.sh" 2>/dev/null

# Pfad mit Leerzeichen und Prozent: für systemd gequotet
rm -rf "$HOME/.config"
"$REPO/bin/pr-guard-setup.sh" herdr-pocket.service "$T/mit leer/100%" "$BUN"
check "setup: Pfad mit Leerzeichen und % gequotet" grep -qxF "ExecStartPre=-%h/.local/share/herdr-pocket/pr-guard.sh pre \"$T/mit leer/100%%\" $BUN" "$UD/herdr-pocket.service.d/pr-guard.conf"

exit $FAIL
