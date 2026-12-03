#!/usr/bin/env bash
# Tests für docker/ctl.sh mit einem gefälschten docker, das nur seine Argumente protokolliert.
set -uo pipefail
cd "$(dirname "$0")/.."
CTL=$PWD/docker/ctl.sh
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin" "$T/pocket" "$T/ctl"
cat > "$T/bin/docker" <<'X'
#!/bin/sh
echo "$*" >> "$FAKE_LOG"
# Neustart der App beendet die App: ihr Ergebnis muss vorher dastehen
case "$*" in *"up -d"*|*"restart app"*) [ -f "$CTL_DIR/result.json" ] && echo "ergebnis-vorher" >> "$FAKE_LOG" ;; esac
case "$*" in *"$FAKE_FAIL"*) [ -n "$FAKE_FAIL" ] && exit 1 ;; esac
exit 0
X
chmod +x "$T/bin/docker"
export PATH="$T/bin:$PATH" FAKE_LOG="$T/log" FAKE_FAIL="" CTL_DIR="$T/ctl" POCKET_DIR="$T/pocket" COMPOSE_PROJECT_NAME=testpocket
FAIL=0
check() { local name=$1; shift; if "$@"; then echo "ok   $name"; else echo "FEHL $name"; FAIL=1; fi; }
reset() { : > "$T/log"; rm -f "$T/ctl/"*; printf 'POCKET_TAG=sha-1111111\nPORT=7683\n' > "$T/pocket/.env"; : > "$T/pocket/compose.yaml"; FAKE_FAIL=""; }
req() { printf '%s' "$1" > "$T/ctl/request.json"; ${CTL_SHELL:-sh} "$CTL" --once >/dev/null 2>&1; }
res() { cat "$T/ctl/result.json" 2>/dev/null; }
logged() { grep -qF -- "$1" "$T/log"; }
nolog() { [ ! -s "$T/log" ]; }
has() { case "$(res)" in *"$1"*) ;; *) echo "     '$1' fehlt in: $(res)"; return 1 ;; esac; }

reset; req '{"id":"a1b2c3d4","cmd":"restart-app"}'
check "restart-app startet app neu" logged "compose -p testpocket --project-directory $T/pocket --env-file $T/pocket/.env restart app"
check "restart-app Ergebnis ok" has '"id":"a1b2c3d4","ok":true'
check "restart-app Ergebnis vor dem Neustart" logged "ergebnis-vorher"
check "Auftrag gelöscht" test ! -e "$T/ctl/request.json"

reset; req '{"id":"a1b2c3d5","cmd":"update-app","tag":"sha-abc1234"}'
check "update-app setzt POCKET_TAG" grep -qx 'POCKET_TAG=sha-abc1234' "$T/pocket/.env"
check "update-app behält andere Werte" grep -qx 'PORT=7683' "$T/pocket/.env"
check "update-app pull" logged "pull app"
# nur die App: ohne --no-deps legt Compose auch herdr mit dem neuen Image an und beendet alle Sitzungen
check "update-app up nur app" logged "up -d --no-deps app"
check "update-app ok" has '"ok":true'
check "update-app Ergebnis vor dem Neustart" logged "ergebnis-vorher"

for bad in 'sha-abc;rm -rf /' '../x' 'latest x' 'sha-XYZ1234' 'sha-12'; do
  reset; req "{\"id\":\"a1b2c3d6\",\"cmd\":\"update-app\",\"tag\":\"$bad\"}"
  check "ungültiger Tag [$bad] ohne docker" nolog
  check "ungültiger Tag [$bad] abgelehnt" has '"ok":false'
  check "ungültiger Tag [$bad] .env unverändert" grep -qx 'POCKET_TAG=sha-1111111' "$T/pocket/.env"
done

reset; req '{"id":"a1b2c3d7","cmd":"exec"}'
check "unbekannter Befehl ohne docker" nolog
check "unbekannter Befehl abgelehnt" has 'Ungültig'

reset; req '{"id":"a1b2c3d8","cmd":"restart-app","x":"y"}'
check "fremde Felder ohne docker" nolog

reset; head -c 2000 /dev/zero | tr '\0' ' ' > "$T/big"; printf '{"id":"a1b2c3d9","cmd":"restart-app"}' >> "$T/big"; cp "$T/big" "$T/ctl/request.json"; sh "$CTL" --once >/dev/null 2>&1
check "zu große Datei ohne docker" nolog
check "zu große Datei gelöscht" test ! -e "$T/ctl/request.json"

reset; printf '{"id":"a1b2c3e1","cmd":"restart-app"}' > "$T/echt"; ln -s "$T/echt" "$T/ctl/request.json"; sh "$CTL" --once >/dev/null 2>&1
check "Symlink ohne docker" nolog
check "Symlink gelöscht" test ! -L "$T/ctl/request.json"

reset; FAKE_FAIL="pull app"; req '{"id":"a1b2c3e2","cmd":"update-app","tag":"sha-abc1234"}'
check "pull scheitert: alter Tag zurück" grep -qx 'POCKET_TAG=sha-1111111' "$T/pocket/.env"
check "pull scheitert: Ergebnis false" has '"ok":false'
check "pull scheitert: kein up" bash -c "! grep -q 'up -d' '$T/log'"

reset; touch "$T/ctl/busy"; req '{"id":"a1b2c3e3","cmd":"restart-herdr"}'
check "restart-herdr bei arbeitendem Agent abgelehnt" has 'Ein Agent arbeitet noch'
check "restart-herdr bei arbeitendem Agent ohne docker" nolog

reset; req '{"id":"a1b2c3e4","cmd":"restart-herdr"}'
# neu anlegen statt restart, damit herdr den Tag aus .env bekommt; danach die App, die am Prozessraum von herdr hängt
check "restart-herdr legt herdr neu an" logged "up -d --no-deps --force-recreate herdr"
check "restart-herdr legt danach die App neu an" bash -c "grep -n -- '--force-recreate' '$T/log' | tail -1 | grep -q 'force-recreate app'"
check "restart-herdr Ergebnis vor dem Neustart" logged "ergebnis-vorher"

# Mehrzeilige Aufträge: zeilenweise Prüfung darf nicht reichen, .env bleibt heil
reset; req "$(printf '{"id":"aaaaaaaa","cmd":"update-app","tag":"latest"}\n"tag":"x/y"')"
check "mehrzeiliger Auftrag ohne docker" nolog
check "mehrzeiliger Auftrag: .env unverändert" grep -qx 'PORT=7683' "$T/pocket/.env"
check "mehrzeiliger Auftrag abgelehnt" has 'Ungültiger Auftrag'
check "Ergebnis ist eine Zeile" test "$(wc -l < "$T/ctl/result.json")" = 1

reset; req '{"id":"a1b2c3e5","cmd":"restart-browser"}'
check "restart-browser" logged "restart browser"

reset; ${CTL_SHELL:-sh} "$CTL" --once >/dev/null 2>&1
check "alive wird geschrieben" test -f "$T/ctl/alive"
check "ohne Auftrag kein docker" nolog

exit $FAIL
