#!/usr/bin/env bash
# Ende-zu-Ende: install.sh richtet herdr-pocket mit Docker Compose ein (lokale Registry statt GHCR), dann
# Gesundheit, herdr, Neustart der App über ctl ohne Verlust der Sitzungen, Update über ctl, Neustart aller
# Dienste, zweiter Lauf ohne Änderung, Abwählen wirkt. Ohne sudo.
# Umgebung: E2E_PORT (7695), E2E_BROWSER (n), E2E_CLAUDE (j), KEEP=1 lässt alles stehen.
set -uo pipefail
cd "$(dirname "$0")/../.."
REPO=$PWD
PORT=${E2E_PORT:-7695}; P=herdr-e2e-$$; REG_PORT=${E2E_REG_PORT:-5055}
T=$(mktemp -d); H="$T/home/alex"; S="$H/.config/herdr-app"; D="$S/docker"
mkdir -p "$S" "$T/bin"
FAIL=0
check() { local name=$1; shift; if "$@"; then echo "ok   $name"; else echo "FEHL $name"; FAIL=1; fi; }
health() { curl -fsS -m 3 "http://127.0.0.1:$PORT/api/health" 2>/dev/null; }
wait_health() { for _ in $(seq 1 "${1:-60}"); do health | grep -q '"herdr":true' && return 0; sleep 1; done; return 1; }
dc() { docker compose -p "$P" --project-directory "$D" "$@"; }
cleanup() {
  if [ -n "${KEEP:-}" ]; then echo "bleibt stehen: $T, Projekt $P"; return; fi
  dc down --remove-orphans >/dev/null 2>&1
  docker rm -f "reg-$P" >/dev/null 2>&1
  rm -rf -- "$T" 2>/dev/null
}
trap cleanup EXIT

# Lokale Registry mit dem Image unter sha-<commit>, wie GHCR es nach grüner CI hätte
COMMIT=$(git rev-parse HEAD)
IMG="127.0.0.1:$REG_PORT/herdr-pocket"
docker run -d --rm --name "reg-$P" -p "127.0.0.1:$REG_PORT:5000" registry:2 >/dev/null
docker build -q --build-arg HERDR_POCKET_COMMIT="$COMMIT" -f docker/Dockerfile -t "$IMG:sha-$COMMIT" . >/dev/null || exit 1
for _ in $(seq 1 20); do docker push -q "$IMG:sha-$COMMIT" >/dev/null 2>&1 && break; sleep 1; done

# sudo darf nicht gebraucht werden
printf '#!/bin/sh\necho "$*" >> %s/sudo.log\nexit 1\n' "$T" > "$T/bin/sudo"; chmod +x "$T/bin/sudo"

cat > "$S/install.conf" <<C
AG_CLAUDE=${E2E_CLAUDE:-j}
AG_CODEX=j
AG_OPENCODE=j
LOCAL_MODEL=''
ACCESS=lokal
LOGIN=keine
PROJECTS='~/src'
PORT=$PORT
BROWSER=${E2E_BROWSER:-n}
VOICE=n
TELEGRAM=n
MAIL=n
ANSWERS=j
TIPS=n
AGENT_TIPS=j
USAGE=n
GH=j
SEARCH=j
C
inst() { PATH="$T/bin:$PATH" POCKET_HOME="$H" POCKET_PROJECT="$P" POCKET_IMAGE="$IMG" POCKET_TAG="sha-$COMMIT" bash "$REPO/install.sh" --yes; }

inst > "$T/i1.log" 2>&1; c=$?
check "install.sh endet mit 0" test $c = 0; [ $c = 0 ] || tail -30 "$T/i1.log"
check "ohne sudo" test ! -e "$T/sudo.log"
check "App gesund nach höchstens 60 s" wait_health 60
check "Health nennt den Commit" bash -c "curl -fsS http://127.0.0.1:$PORT/api/health | grep -q '\"commit\":\"$COMMIT\"'"
in_herdr() { dc exec -T herdr pocket-entry shell -c "$1" 2>/dev/null; }
herdr_running() { in_herdr 'herdr status server' | grep -qi running; }
check "herdr läuft" herdr_running
check "Antwortknöpfe-Regel eingerichtet" grep -qF "herdr-pocket:antworten:start" "$H/.claude/CLAUDE.md"
if [ "${E2E_BROWSER:-n}" = j ]; then
  cdp() { for _ in $(seq 1 120); do curl -fsS -m 3 http://127.0.0.1:9222/json/version 2>/dev/null | grep -q Browser && return 0; sleep 2; done; return 1; }
  check "Browser: DevTools-Port antwortet" cdp
fi

# Sitzung anlegen, dann App über ctl neu starten: die Sitzung bleibt
in_herdr 'herdr workspace create --cwd /tmp --label e2e' >/dev/null
panes() { in_herdr 'herdr pane list' | grep -c . ; }
n1=$(panes)
ctl() { # ctl id befehl [tag]: Auftrag wie die App ablegen, Ergebnis ausgeben
  printf '{"id":"%s","cmd":"%s"%s}' "$1" "$2" "${3:+,\"tag\":\"$3\"}" > "$S/ctl/request.json"
  for _ in $(seq 1 120); do grep -q "\"id\":\"$1\"" "$S/ctl/result.json" 2>/dev/null && break; sleep 1; done
  cat "$S/ctl/result.json" 2>/dev/null
}
alive() { for _ in $(seq 1 30); do [ -f "$S/ctl/alive" ] && return 0; sleep 1; done; return 1; }
check "ctl lebt" alive
r=$(ctl a0000001 restart-app)
check "restart-app ok" grep -q '"ok":true' <<< "$r"
sleep 3
check "App nach restart-app wieder gesund" wait_health 60
n2=$(panes)
check "Sitzungen überleben das App-Update (vorher $n1, nachher $n2)" test "$n1" -gt 0 -a "$n1" = "$n2"
r=$(ctl a0000002 update-app "sha-$COMMIT")
check "update-app auf denselben Tag ok" grep -q '"ok":true' <<< "$r"
sleep 3
check "App nach update-app gesund" wait_health 60

# Alles neu starten (wie nach einem Neustart des Rechners)
dc restart >/dev/null 2>&1
check "nach Neustart aller Dienste gesund" wait_health 90

# Zweiter Lauf ändert nichts an der Konfiguration
conf_sums() { (cd "$D" && sha256sum .env app.env compose*.yaml ctl.sh 2>/dev/null); }
before=$(conf_sums)
inst > "$T/i2.log" 2>&1; c=$?
check "zweiter Lauf endet mit 0" test $c = 0
check "zweiter Lauf ändert .env und Compose nicht" test "$before" = "$(conf_sums)"

# Abwählen wirkt
sed -i 's/^ANSWERS=j/ANSWERS=n/' "$S/install.conf"; rm -f "$S/features.json"
inst > "$T/i3.log" 2>&1
check "Antwortknöpfe abgewählt: Regel weg" bash -c "! grep -qF 'herdr-pocket:antworten:start' '$H/.claude/CLAUDE.md'"

exit $FAIL
