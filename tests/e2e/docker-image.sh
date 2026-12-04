#!/usr/bin/env bash
# Prüft das Image: Benutzer mit UID und Heimatordner des Hosts, Werkzeuge, Schutz vor falschem Start.
# Aufruf aus dem Repo: bash tests/e2e/docker-image.sh  (IMAGE=... nutzt ein fertiges Image statt zu bauen)
set -euo pipefail
cd "$(dirname "$0")/../.."
IMAGE=${IMAGE:-herdr-pocket:test}
[ -n "${SKIP_BUILD:-}" ] || docker build -q -f docker/Dockerfile -t "$IMAGE" . >/dev/null
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
H="$TMP/home/alex"; mkdir -p "$H"
U=$(id -u); G=$(id -g); FAIL=0
run() { docker run --rm -e POCKET_UID="$U" -e POCKET_GID="$G" -e POCKET_HOME="$H" -v "$H:$H" "$@"; }
check() { local name=$1; shift; if "$@"; then echo "ok   $name"; else echo "FEHL $name"; FAIL=1; fi; }
eq() { [ "$1" = "$2" ] || { echo "     erwartet '$2', bekommen '$1'"; return 1; }; }
has() { case "$1" in *"$2"*) ;; *) echo "     '$2' fehlt in: $1"; return 1 ;; esac; }

check "UID des Aufrufers" eq "$(run "$IMAGE" shell -c 'id -u')" "$U"
check "HOME wie auf dem Host" eq "$(run "$IMAGE" shell -c 'echo $HOME')" "$H"
tools() { run "$IMAGE" shell -c 'for t in herdr codex opencode bun node npx gh rg jq ss git sqlite3 python3 uv ssh bwrap age; do command -v $t >/dev/null || { echo "fehlt: $t"; exit 1; }; done; herdr --version && codex --version && opencode --version && bun --version' >/dev/null 2>&1; }
check "Werkzeuge vorhanden" tools
check "App im Image" run "$IMAGE" shell -c 'test -f /opt/herdr-pocket/server/main.ts && test -d /opt/herdr-pocket/node_modules'
run "$IMAGE" shell -c 'touch $HOME/x' >/dev/null
check "Datei gehört dem Benutzer" eq "$(stat -c %u "$H/x")" "$U"
check "Compose-Dateien und ctl.sh im Image (install.sh holt sie dort)" run "$IMAGE" shell -c 'for f in compose.yaml compose.dev.yaml compose.docker.yaml ctl.sh; do test -s /opt/herdr-pocket/docker/$f || exit 1; done'

# Wie in compose.yaml gehärtet: nur die Capabilities für den Einstieg als root, no-new-privileges
hard() { run --cap-drop ALL --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add FOWNER --cap-add SETUID --cap-add SETGID --security-opt no-new-privileges:true "$@"; }
check "gehärtet: UID des Aufrufers" eq "$(hard "$IMAGE" shell -c 'id -u')" "$U"
check "gehärtet: keine Capabilities nach dem Wechsel" eq "$(hard "$IMAGE" shell -c "grep ^CapEff /proc/self/status | tr -d '[:space:]'")" "CapEff:0000000000000000"
hard_tools() { hard "$IMAGE" shell -c 'herdr --version && codex --version && bun --version && git --version' >/dev/null 2>&1; }
check "gehärtet: Werkzeuge laufen" hard_tools

# Codex: Sandbox ist der Container (bubblewrap scheitert an der AppArmor-Sperre des Hosts), Befehle laufen
codex_ok() { [ "$(run "$IMAGE" shell -c 'cd $HOME && codex sandbox -- sh -c "echo ok" 2>/dev/null')" = ok ]; }
check "Codex führt Befehle aus" codex_ok
check "Codex-Wrapper setzt die Sandbox" has "$(run "$IMAGE" shell -c 'cat /usr/local/bin/codex')" 'sandbox_mode="danger-full-access"'

out=$(docker run --rm -e POCKET_UID="$U" -e POCKET_GID="$G" "$IMAGE" shell -c true 2>&1) && c=0 || c=$?
check "ohne POCKET_HOME: Code 2" eq "$c" 2
check "ohne POCKET_HOME: Meldung" has "$out" "POCKET_HOME fehlt"

mkdir -p "$TMP/fremd"; sudo -n chown 4242 "$TMP/fremd" 2>/dev/null || chmod 000 "$TMP/fremd"
out=$(docker run --rm -e POCKET_UID="$U" -e POCKET_GID="$G" -e POCKET_HOME="$TMP/fremd" -v "$TMP/fremd:$TMP/fremd" "$IMAGE" shell -c true 2>&1) && c=0 || c=$?
check "fremder Heimatordner: Code 2" eq "$c" 2
check "fremder Heimatordner: Meldung" has "$out" "gehört nicht"
sudo -n rm -rf "$TMP/fremd" 2>/dev/null || chmod 700 "$TMP/fremd"

out=$(docker run --rm -e POCKET_UID=0 -e POCKET_GID=0 -e POCKET_HOME="$H" -v "$H:$H" "$IMAGE" shell -c true 2>&1) && c=0 || c=$?
check "als root: Code 2" eq "$c" 2
check "als root: Meldung" has "$out" "nicht als root"

out=$(docker run --rm -e POCKET_UID="$U" -e POCKET_GID="$G" -e POCKET_HOME="$H" "$IMAGE" shell -c true 2>&1) && c=0 || c=$?
check "Heimatordner nicht eingehängt: Code 2" eq "$c" 2
check "Heimatordner nicht eingehängt: Meldung" has "$out" "nicht eingehängt"

exit $FAIL
