#!/usr/bin/env bash
# Ende-zu-Ende: install.sh richtet herdr-pocket mit Docker Compose ein (lokale Registry statt GHCR), dann
# Gesundheit, herdr, Zeitzone, Log-Rotation, Healthchecks, Token für cloudflared, Neustart der App über ctl ohne
# Verlust der Sitzungen, Update über ctl, Neustart aller Dienste, zweiter Lauf ohne Änderung und ohne Neustart von
# herdr, Abwählen wirkt (auch ohne jq auf dem Host). Ohne sudo.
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
  [ -n "${IMG:-}" ] && docker rmi "$IMG:sha-$COMMIT" "$IMG:sha-e2e0002" >/dev/null 2>&1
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
inst() { PATH="${EXTRA_PATH:-}$T/bin:$PATH" POCKET_HOME="$H" POCKET_PROJECT="$P" POCKET_IMAGE="$IMG" POCKET_TAG="$TAGV" bash "$REPO/install.sh" --yes; }
TAGV="sha-$COMMIT"   # später leer: install.sh behält dann den Tag aus .env (nach einem Update)

inst > "$T/i1.log" 2>&1; c=$?
check "install.sh endet mit 0" test $c = 0; [ $c = 0 ] || tail -30 "$T/i1.log"
check "ohne sudo" test ! -e "$T/sudo.log"
check "App gesund nach höchstens 60 s" wait_health 60
check "Health nennt den Commit" bash -c "curl -fsS http://127.0.0.1:$PORT/api/health | grep -q '\"commit\":\"$COMMIT\"'"
in_herdr() { dc exec -T herdr pocket-entry shell -c "$1" 2>/dev/null; }
# herdr braucht nach dem Start ein paar Sekunden länger als die App: bis zu 30 s warten statt einmal fragen
herdr_running() { for _ in $(seq 1 30); do in_herdr 'herdr status server' 2>/dev/null | grep -qi running && return 0; sleep 1; done; return 1; }
check "herdr läuft" herdr_running
check "Zeitzone des Hosts in herdr" test "$(in_herdr 'echo $TZ')" = "$(sed -n 's/^TZ=//p' "$D/.env")"
logcfg() { docker inspect -f '{{.HostConfig.LogConfig.Type}} {{index .HostConfig.LogConfig.Config "max-size"}}' "$(dc ps -q "$1")"; }
for svc in herdr app ctl; do check "Log-Rotation für $svc" test "$(logcfg $svc)" = "json-file 10m"; done
check "Compose-Dateien kommen aus dem Image" grep -q "aus dem Image" "$T/i1.log"
healthy() { for _ in $(seq 1 "$2"); do [ "$(docker inspect -f '{{.State.Health.Status}}' "$(dc ps -q "$1")" 2>/dev/null)" = healthy ] && return 0; sleep 2; done; return 1; }
check "ctl wird gesund (Healthcheck)" healthy ctl 90
check "herdr wird gesund (Healthcheck)" healthy herdr 90
# cloudflared läuft als Benutzer des Hosts und kann das Token (600) lesen; ein ungültiges Token muss als solches scheitern
u=$(dc --profile cloudflare config --format json 2>/dev/null | jq -r .services.cloudflared.user)
check "cloudflared als Benutzer des Hosts" test "$u" = "$(id -u):$(id -g)"
cfimg=$(dc --profile cloudflare config --format json 2>/dev/null | jq -r .services.cloudflared.image)
printf 'kein-gueltiges-token' > "$T/cf.token"; chmod 600 "$T/cf.token"
cfout=$(timeout 60 docker run --rm --user "$u" -v "$T/cf.token:/token:ro" "$cfimg" tunnel --no-autoupdate run --token-file /token 2>&1)
check "cloudflared kann das Token lesen" bash -c '[ -n "$1" ] && ! grep -qi "permission denied" <<< "$1"' _ "$cfout"
check "Antwortknöpfe-Regel eingerichtet" grep -qF "herdr-pocket:antworten:start" "$H/.claude/CLAUDE.md"
if [ "${E2E_BROWSER:-n}" = j ]; then
  cdp() { for _ in $(seq 1 120); do curl -fsS -m 3 http://127.0.0.1:9222/json/version 2>/dev/null | grep -q Browser && return 0; sleep 2; done; return 1; }
  check "Browser: DevTools-Port antwortet" cdp
fi

# Agents (in herdr und app) dürfen Compose, .env und ctl.sh nicht ändern: sonst Root auf dem Host über ctl
for svc in herdr app; do
  for f in compose.yaml .env ctl.sh; do
    check "$svc darf $f nicht schreiben" bash -c "! docker compose -p '$P' --project-directory '$D' exec -T $svc pocket-entry shell -c 'echo x >> \"$D/$f\"' 2>/dev/null"
  done
done
check "ctl.sh unverändert" cmp -s "$D/ctl.sh" "$REPO/docker/ctl.sh"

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

# Update auf einen anderen Stand: nur die App bekommt das neue Image, herdr läuft weiter
printf 'FROM %s\nLABEL e2e.zweiter=1\n' "$IMG:sha-$COMMIT" | docker build -q -t "$IMG:sha-e2e0002" - >/dev/null
docker push -q "$IMG:sha-e2e0002" >/dev/null 2>&1
started() { docker inspect -f '{{.State.StartedAt}}' "$(dc ps -q "$1")"; }
image_of() { docker inspect -f '{{.Config.Image}}' "$(dc ps -q "$1")"; }
h1=$(started herdr)
r=$(ctl a0000003 update-app sha-e2e0002)
check "update-app auf neuen Tag ok" grep -q '"ok":true' <<< "$r"
sleep 5; wait_health 60 >/dev/null
check "App läuft mit neuem Tag" test "$(image_of app)" = "$IMG:sha-e2e0002"
check "herdr nicht neu gestartet beim App-Update" test "$(started herdr)" = "$h1"
r=$(ctl a0000004 restart-herdr)
check "restart-herdr ok" grep -q '"ok":true' <<< "$r"
for _ in $(seq 1 60); do [ "$(image_of herdr 2>/dev/null)" = "$IMG:sha-e2e0002" ] && break; sleep 1; done
check "Agents neu starten holt das neue Image" test "$(image_of herdr)" = "$IMG:sha-e2e0002"
check "App nach restart-herdr gesund" wait_health 90

TAGV=""

# Alles neu starten (wie nach einem Neustart des Rechners)
dc restart >/dev/null 2>&1
check "nach Neustart aller Dienste gesund" wait_health 90

# Zweiter Lauf ändert nichts an der Konfiguration
conf_sums() { (cd "$D" && sha256sum .env app.env compose*.yaml ctl.sh 2>/dev/null); }
before=$(conf_sums)
h2=$(started herdr)
inst > "$T/i2.log" 2>&1; c=$?
check "zweiter Lauf lässt herdr laufen (Sitzungen bleiben)" test "$(started herdr)" = "$h2"
check "zweiter Lauf endet mit 0" test $c = 0; [ $c = 0 ] || tail -20 "$T/i2.log"
check "zweiter Lauf ändert .env und Compose nicht" test "$before" = "$(conf_sums)"

# Abwählen wirkt
# opencode in der App abgeschaltet (features.json): der Assistent übernimmt das als Vorgabe und dreht es nicht zurück
sed -i 's/^ANSWERS=j/ANSWERS=n/' "$S/install.conf"
jq '.kinds -= ["opencode"]' "$S/features.json" > "$T/f.json" && cp "$T/f.json" "$S/features.json"
# dieser Lauf ohne jq auf dem Host: install.sh nimmt dann das jq im Image
mkdir -p "$T/nojq"; printf '#!/bin/sh\nexit 127\n' > "$T/nojq/jq"; chmod +x "$T/nojq/jq"
EXTRA_PATH="$T/nojq:" inst > "$T/i3.log" 2>&1
check "Antwortknöpfe abgewählt: Regel weg" bash -c "! grep -qF 'herdr-pocket:antworten:start' '$H/.claude/CLAUDE.md'"
check "App-Schalter bleibt: opencode aus" bash -c "jq -e '.kinds | index(\"opencode\") == null' '$S/features.json' >/dev/null"
check "App-Schalter in install.conf übernommen" grep -qx 'AG_OPENCODE=n' "$S/install.conf"

exit $FAIL
