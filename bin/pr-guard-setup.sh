#!/usr/bin/env bash
# Richtet den Wächter für PR-Tests ein (Spec 2026-12-04-pr-testen, Abschnitt 7). Aufgerufen von install-legacy.sh:
#   pr-guard-setup.sh <unit> <stateDir> <bun>
# Kopiert bin/pr-guard.sh nach ~/.local/share/herdr-pocket/pr-guard.sh, legt das Drop-in mit ExecStartPre für die
# App-Unit sowie herdr-pocket-pr-guard.service und .timer (jede Minute) an und schaltet den Timer ein. Idempotent.
set -euo pipefail

[ $# -eq 3 ] && [ -n "$1" ] && [ -n "$2" ] && [ -n "$3" ] || { echo "Aufruf: pr-guard-setup.sh <unit> <stateDir> <bun>" >&2; exit 2; }
UNIT=$1; STATE=${2%/}; BUN=$3
case "$UNIT$STATE$BUN" in *$'\n'*) echo "pr-guard-setup.sh: Zeilenumbruch in den Argumenten" >&2; exit 2 ;; esac
[[ "$UNIT" =~ ^[A-Za-z0-9@._:-]+$ ]] || { echo "pr-guard-setup.sh: ungültiger Unit-Name: $UNIT" >&2; exit 2; }

HERE=$(cd "$(dirname "$0")" && pwd)
DEST_DIR="$HOME/.local/share/herdr-pocket"
UNIT_DIR="$HOME/.config/systemd/user"
TIMER=herdr-pocket-pr-guard.timer
SERVICE=herdr-pocket-pr-guard.service
GUARD_UNIT_PATH="%h/.local/share/herdr-pocket/pr-guard.sh"

# Ein Argument für eine Exec-Zeile von systemd: % und $ verdoppeln, mit Leerzeichen oder Sonderzeichen in "" setzen
sd_arg() {
  local v=${1//%/%%}
  v=${v//\$/\$\$}
  if [[ "$v" =~ ^[A-Za-z0-9/._@+:%=,-]+$ ]]; then printf '%s' "$v"
  else v=${v//\\/\\\\}; v=${v//\"/\\\"}; printf '"%s"' "$v"; fi
}

# Datei nur schreiben, wenn sich der Inhalt ändert (atomar über Umbenennen)
put() {
  local f=$1 mode=$2 tmp
  mkdir -p "$(dirname "$f")"
  tmp=$(mktemp "$f.XXXXXX")
  cat > "$tmp"
  chmod "$mode" "$tmp"
  if [ -f "$f" ] && cmp -s "$tmp" "$f"; then rm -f "$tmp"; else mv -f "$tmp" "$f"; fi
}

put "$DEST_DIR/pr-guard.sh" 755 < "$HERE/pr-guard.sh"

ARGS="$(sd_arg "$STATE") $(sd_arg "$BUN")"
put "$UNIT_DIR/$UNIT.d/pr-guard.conf" 644 <<EOF
# Wächter für PR-Tests: zählt Startversuche und fällt nach dem dritten auf Production zurück (pr-guard-setup.sh)
[Service]
# Rückfall im ExecStartPre (git, bun install, Daten kopieren) braucht mehr als die üblichen 90 s Startfrist
TimeoutStartSec=5min
ExecStartPre=-$GUARD_UNIT_PATH pre $ARGS
EOF

put "$UNIT_DIR/$SERVICE" 644 <<EOF
[Unit]
Description=herdr-pocket: Wächter für PR-Tests (Rückfall ohne Gesundmeldung nach 3 Minuten)

[Service]
Type=oneshot
ExecStart=$GUARD_UNIT_PATH tick $ARGS
EOF

put "$UNIT_DIR/$TIMER" 644 <<EOF
[Unit]
Description=herdr-pocket: Wächter für PR-Tests jede Minute

[Timer]
OnBootSec=60
OnUnitActiveSec=60

[Install]
WantedBy=timers.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now "$TIMER"
