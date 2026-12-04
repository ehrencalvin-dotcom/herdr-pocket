#!/usr/bin/env bash
# End-to-End-Test der Installation auf einem frischen Ubuntu (GitHub Actions oder eigene Test-VM).
# Installiert mit install.sh alle Bausteine, prüft jeden, testet Update samt Neustart über systemd, schaltet Bausteine
# in der App und im Assistenten wieder ab und prüft, dass sie sauber verschwinden.
#
#   bash tests/e2e/install-e2e.sh
#
# Nur auf einem Wegwerf-Rechner ausführen: installiert Pakete, Docker-Container, Firewall-Regeln und Benutzerdienste.
# Optional: CLAUDE_CODE_OAUTH_TOKEN (aus "claude setup-token") testet zusätzlich einen echten Claude-Agent.
# Varianten (CI-Matrix):
#   E2E_OHNE="AG_CODEX BROWSER ..."  diese Bausteine abwählen und prüfen, dass sie fehlen (sonst alle an)
#   E2E_LOGIN=passwort                Anmeldung mit Passwort statt ohne (Zugang per VPN)
set -euo pipefail
[ "${CI:-}" = true ] || [ "${HERDR_POCKET_E2E:-}" = 1 ] || { echo "Nur im CI oder mit HERDR_POCKET_E2E=1 (Wegwerf-Rechner)"; exit 2; }

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
APP="$HOME/herdr-pocket"   # der Installer legt immer einen eigenen Klon an, nie im Quellordner
STATE="$HOME/.config/herdr-app"
PORT=7683
BASE="http://127.0.0.1:$PORT"
UNIT=herdr-pocket.service
FAILS=0
pass() { printf '  \e[32m✓\e[0m %s\n' "$*"; }
fail() { printf '  \e[31m✗ %s\e[0m\n' "$*"; FAILS=$((FAILS + 1)); }
check() { local name=$1; shift; if "$@" >/dev/null 2>&1; then pass "$name"; else fail "$name"; fi; }
section() { printf '\n\e[1m== %s\e[0m\n' "$*"; }
api() { # api METHODE PFAD [JSON]
  curl -fsS -m 60 -X "$1" -H "Origin: $BASE" -H "X-Herdr-App: 1" -H "Content-Type: application/json" ${3:+-d "$3"} "$BASE$2"
}
wait_for() { # wait_for SEKUNDEN befehl...
  local t=$1; shift
  for _ in $(seq 1 "$t"); do "$@" >/dev/null 2>&1 && return 0; sleep 1; done; return 1
}
health() { curl -fsS -m 3 "$BASE/api/health"; }
OHNE=" ${E2E_OHNE:-} "
# on X: Baustein gewählt? (Browser gibt es nur auf x86_64)
on() { case "$OHNE" in *" $1 "*) return 1 ;; esac; [ "$1" != BROWSER ] || [ "$(uname -m)" = x86_64 ]; }
jn() { if on "$1"; then echo j; else echo n; fi; }
tf() { if on "$1"; then echo true; else echo false; fi; }
VOLL=0; [ -z "${E2E_OHNE:-}" ] && [ "$(uname -m)" = x86_64 ] && VOLL=1
echo "Variante: ${E2E_OHNE:-alle Bausteine}, Anmeldung ${E2E_LOGIN:-keine}, $(uname -m), $(. /etc/os-release && echo "$PRETTY_NAME")"
export BASE; export -f api
dump_logs() {
  section "Protokolle"
  journalctl --user -u "$UNIT" -n 80 --no-pager || true
  journalctl --user -u herdr.service -n 40 --no-pager || true
}
trap '[ $FAILS = 0 ] || dump_logs' EXIT

section "Vorbereitung"
sudo loginctl enable-linger "$(id -un)"
export XDG_RUNTIME_DIR="/run/user/$(id -u)" DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$(id -u)/bus"
wait_for 30 systemctl --user show-environment || { echo "Benutzer-systemd startet nicht"; exit 1; }
mkdir -p "$STATE" "$HOME/projekte/e2e"; chmod 700 "$STATE"
git config --global user.email e2e@example.com; git config --global user.name e2e
# Claude ohne Rückfragen beim ersten Start: Einrichtung und Ordner-Vertrauen vorab bestätigt
CL="$HOME/.claude.json"; [ -s "$CL" ] || echo '{}' > "$CL"
jq --arg d "$HOME/projekte/e2e" '.hasCompletedOnboarding = true | .projects[$d].hasTrustDialogAccepted = true' "$CL" > "$CL.tmp" && mv "$CL.tmp" "$CL"
if [ -n "${CLAUDE_CODE_OAUTH_TOKEN:-}" ]; then systemctl --user set-environment CLAUDE_CODE_OAUTH_TOKEN="$CLAUDE_CODE_OAUTH_TOKEN"; echo "  Claude-Token für die Agents gesetzt"; fi
cat > "$STATE/install.conf" <<EOF
AG_CLAUDE=j
AG_CODEX=$(jn AG_CODEX)
AG_OPENCODE=$(jn AG_OPENCODE)
LOCAL_MODEL='Testmodell 1B'
ACCESS=vpn
LOGIN=${E2E_LOGIN:-keine}
PORT=$PORT
PROJECTS=~/projekte
HOST=127.0.0.1
ORIGIN=$BASE
BROWSER=$(jn BROWSER)
VOICE=$(jn VOICE)
TELEGRAM=$(jn TELEGRAM)
MAIL=$(jn MAIL)
ANSWERS=$(jn ANSWERS)
TIPS=$(jn TIPS)
AGENT_TIPS=$(jn AGENT_TIPS)
USAGE=$(jn USAGE)
GH=$(jn GH)
SEARCH=$(jn SEARCH)
FIREWALL=$(jn FIREWALL)
FW_FROM=127.0.0.1
EOF
echo "  Antworten geschrieben"
[ "${E2E_LOGIN:-}" = passwort ] && export APP_PW_NEW=e2e-passwort-123

section "Installation (alle Bausteine)"
# Quelle des Klons: der ausgecheckte Stand (CI steht auf Feature-Branch oder losgelöst), als main in ein lokales Bare-Repo
SEED=$(mktemp -d)/seed.git
git init -q --bare -b main "$SEED"
git -C "$SRC" push -q "$SEED" HEAD:refs/heads/main
export HERDR_POCKET_REPO_URL="$SEED"
GROQ_NEW=gsk_e2e_dummy bash "$SRC/install-legacy.sh" --yes
export PATH="$HOME/.local/bin:$HOME/.bun/bin:$PATH"
section "Eigener App-Ordner"
check "Unit zeigt auf ~/herdr-pocket" grep -qxF "WorkingDirectory=$APP" "$HOME/.config/systemd/user/$UNIT"
check "App-Ordner ist ein eigener Klon" test -d "$APP/.git"

if [ "${E2E_LOGIN:-}" = passwort ]; then
  section "Prüfen: Anmeldung mit Passwort"
  check "App antwortet" wait_for 30 health
  check "Unit mit eigener Anmeldung" grep -q HERDR_APP_AUTH=local "$HOME/.config/systemd/user/$UNIT"
  check "auth.json nur für den Dienst lesbar" sh -c "[ \$(stat -c %a '$STATE/auth.json') = 600 ]"
  check "ohne Anmeldung: Startseite leitet auf /login" sh -c "curl -sS -o /dev/null -w '%{http_code} %{redirect_url}' $BASE/ | grep -q '^302 .*/login'"
  check "ohne Anmeldung: API gesperrt" sh -c "[ \$(curl -sS -o /dev/null -w '%{http_code}' -H 'X-Herdr-App: 1' $BASE/api/state) = 401 ]"
  check "falsches Passwort abgelehnt" sh -c "! api POST /api/auth/login '{\"password\":\"falsch-falsch\"}'"
  JAR="$HOME/.e2e-cookies"
  check "Anmeldung mit Passwort" curl -fsS -m 10 -c "$JAR" -X POST -H "Origin: $BASE" -H "X-Herdr-App: 1" -H "Content-Type: application/json" -d '{"password":"e2e-passwort-123"}' "$BASE/api/auth/login"
  # ab hier schickt jeder curl-Aufruf das Sitzungs-Cookie mit
  printf 'cookie = "%s"\n' "$JAR" > "$HOME/.curlrc"
  check "mit Anmeldung: API offen" sh -c "curl -fsS -H 'X-Herdr-App: 1' $BASE/api/state | jq -e '.agents'"
  check "Sicherheitsstand: Passwort, kein zweiter Faktor" sh -c "curl -fsS -H 'X-Herdr-App: 1' $BASE/api/auth/security | jq -e '.configured and (.totp | not)'"
fi

section "Prüfen: Grundlagen und Agents"
check "herdr.service läuft" systemctl --user is-active herdr.service
check "$UNIT läuft" systemctl --user is-active "$UNIT"
check "App antwortet" wait_for 30 health
check "herdr verbunden" wait_for 30 sh -c "curl -fsS $BASE/api/health | jq -e '.herdr == true'"
check "Startseite wird ausgeliefert" curl -fsS -m 5 "$BASE/"
for c in herdr claude bun jq; do check "$c installiert" command -v "$c"; done
on AG_CODEX && check "codex installiert" command -v codex
on AG_CODEX && check "Codex-Sandbox führt Befehle aus (bubblewrap, AppArmor)" sh -c "cd /tmp && timeout 60 codex sandbox -- sh -c 'echo sandbox-ok' 2>&1 | grep -qx sandbox-ok"
on AG_OPENCODE && check "opencode installiert" command -v opencode
on GH && check "gh installiert" command -v gh
on SEARCH && check "rg installiert" command -v rg
check "herdr-Integration claude" sh -c "herdr integration status 2>&1 | grep -E '^claude: current'"
on AG_CODEX && check "herdr-Integration codex" sh -c "herdr integration status 2>&1 | grep -E '^codex: current'"

section "Prüfen: Bausteine"
F="$STATE/features.json"
KINDS='["claude"'; on AG_CODEX && KINDS+=',"codex"'; on AG_OPENCODE && KINDS+=',"opencode"'; KINDS+=']'
check "features.json: Agents $KINDS" jq -e --argjson k "$KINDS" '.kinds == $k' "$F"
on AG_OPENCODE && check "features.json: Modellname" jq -e '.localModel == "Testmodell 1B"' "$F"
check "features.json: Telegram, Mail, Suche, gh, Browser, Tipps wie gewählt" jq -e \
  ".telegram == $(tf TELEGRAM) and .mail == $(tf MAIL) and .search == $(tf SEARCH) and .gh == $(tf GH) and .browser == $(tf BROWSER) and .agentTips == $(tf AGENT_TIPS)" "$F"
check "features.json Rechte 600" sh -c "[ \$(stat -c %a '$F') = 600 ]"
check "Zustand per API: Bausteine" sh -c "curl -fsS -H 'X-Herdr-App: 1' $BASE/api/state | jq -e '.features.kinds == $KINDS'"
# hat: Regel vorhanden, wenn der Baustein gewählt ist, sonst nicht
hat() {
  local name=$1 x=$2 pat=$3 f=$4
  if on "$x"; then check "$name in $f" grep -q "$pat" "$f"; else check "$name nicht in $f" sh -c "! grep -q '$pat' '$f' 2>/dev/null"; fi
}
hat "Antwortknöpfe-Regel" ANSWERS '<!-- herdr-pocket:antworten:start -->' "$HOME/.claude/CLAUDE.md"
hat "Browser-Regel" BROWSER '<!-- herdr-pocket:browser:start -->' "$HOME/.claude/CLAUDE.md"
for x in AG_CODEX AG_OPENCODE; do
  f="$HOME/.codex/AGENTS.md"; [ $x = AG_OPENCODE ] && f="$HOME/.config/opencode/AGENTS.md"
  on $x || continue
  hat "Antwortknöpfe-Regel" ANSWERS '<!-- herdr-pocket:antworten:start -->' "$f"
  hat "Browser-Regel" BROWSER '<!-- herdr-pocket:browser:start -->' "$f"
done
if on TIPS; then check "Tipps-Plugin eingeschaltet" jq -e '.enabledPlugins["cc-plugin-you-should-know@builtin"] == true' "$HOME/.claude/settings.json"
else check "Tipps-Plugin nicht eingeschaltet" jq -e '.enabledPlugins["cc-plugin-you-should-know@builtin"] != true' "$HOME/.claude/settings.json"; fi
if on USAGE; then check "Statuszeile eingetragen" jq -e '.statusLine.command | test("usage-statusline.sh")' "$HOME/.claude/settings.json"
else check "keine Statuszeile" jq -e '.statusLine == null' "$HOME/.claude/settings.json"; fi
if on VOICE; then
  check "Groq-Key gespeichert (600)" sh -c "[ \$(stat -c %a '$STATE/groq.key') = 600 ]"
  check "Unit nutzt den Groq-Key" grep -q HERDR_APP_GROQ_KEY_FILE "$HOME/.config/systemd/user/$UNIT"
else check "Unit ohne Groq-Key" sh -c "! grep -q HERDR_APP_GROQ_KEY_FILE '$HOME/.config/systemd/user/$UNIT'"; fi
if on FIREWALL; then check "Firewall-Tabelle aktiv" sudo nft list table inet herdr_pocket
else check "keine Firewall-Tabelle" sh -c "! sudo nft list table inet herdr_pocket"; fi
if on BROWSER; then
  check "Chrome-Container läuft" sh -c "sudo docker ps --format '{{.Names}}' | grep -qx browser"
  check "Browser über die App erreichbar" wait_for 240 curl -fsS -m 5 "$BASE/api/health/browser"
  check "DevTools-Port nur lokal" sh -c "sudo docker port browser | grep -v '127.0.0.1' | wc -l | grep -qx 0"
  check "MCP-Server browser in Claude Code" sh -c "claude mcp get browser 2>&1 | grep -q '@playwright/mcp'"
  on AG_CODEX && check "MCP-Server browser in Codex" sh -c "codex mcp list 2>&1 | grep -E '^browser +npx'"
  on AG_OPENCODE && check "MCP-Server browser in opencode" jq -e '.mcp.browser.command | index("--cdp-endpoint")' "$HOME/.config/opencode/opencode.json"
else
  check "kein Chrome-Container" sh -c "! sudo docker ps --format '{{.Names}}' 2>/dev/null | grep -qx browser"
  check "kein MCP-Server browser in Claude Code" sh -c "! claude mcp get browser >/dev/null 2>&1"
fi
AN() { if on "$1"; then echo '"an"'; else echo '"aus"'; fi; }
check "Einstellungen Funktionen per API" sh -c "curl -fsS -H 'X-Herdr-App: 1' $BASE/api/settings/features | jq -e '.answers.state == $(AN ANSWERS) and .usage == $(AN USAGE) and .tips == $(tf TIPS) and .avail.browser == $(tf BROWSER)'"

section "Prüfen: Shell-Agent über die App"
P=$(api POST /api/agents '{"project":"e2e","shell":true,"newSpace":"e2e"}' | jq -r .pane || true)
check "Shell gestartet ($P)" test -n "$P" -a "$P" != null
check "Shell im Zustand sichtbar" wait_for 20 sh -c "curl -fsS -H 'X-Herdr-App: 1' $BASE/api/state | jq -e '.shells | map(.cwd) | index(\"$HOME/projekte/e2e\") != null'"

if [ -n "${CLAUDE_CODE_OAUTH_TOKEN:-}" ] && [ $VOLL = 1 ]; then
  section "Prüfen: echter Claude-Agent"
  A=$(api POST /api/agents '{"project":"e2e","prompt":"Antworte nur mit dem Wort E2E-OK und nichts sonst.","model":"haiku","mode":"default"}' | jq -r .pane || true)
  check "Claude gestartet ($A)" test -n "$A" -a "$A" != null
  check "Antwort im Chat" wait_for 240 sh -c "curl -fsS -H 'X-Herdr-App: 1' '$BASE/api/agents/$(printf %s "$A" | jq -sRr @uri)/feed' | jq -e '[.feed[] | select(.t == \"text\") | .v] | any(test(\"E2E-OK\"))'"
else
  echo "  übersprungen: kein CLAUDE_CODE_OAUTH_TOKEN oder nicht die volle Variante"
fi

section "Wiederholung ohne Änderung (idempotent)"
IDEM_FILES=("$HOME/.config/systemd/user/$UNIT" "$F" "$HOME/.claude/CLAUDE.md" "$HOME/.claude/settings.json" "$STATE/install.conf"
  "$HOME/.codex/AGENTS.md" "$HOME/.codex/config.toml" "$HOME/.config/opencode/AGENTS.md" "$HOME/.config/opencode/opencode.json")
# fehlende Dateien (z. B. ohne Browser keine config.toml) zählen als fehlend, brechen aber nicht ab
sum() { sha256sum "${IDEM_FILES[@]}" 2>/dev/null || true; }
before=$(sum)
cp "$STATE/install.conf" "$STATE/install.conf.vorher"
bash "$SRC/install-legacy.sh" --yes >/dev/null
diff "$STATE/install.conf.vorher" "$STATE/install.conf" | sed 's/^/    conf: /' || true
after=$(sum)
[ "$before" = "$after" ] || { echo "  geändert:"; diff <(echo "$before") <(echo "$after") | sed 's/^/    /' || true; }
check "Dateien unverändert" test "$before" = "$after"
check "App läuft weiter" wait_for 30 health

section "Update aus der App (mit Neustart über systemd)"
ORIG=$(mktemp -d)/origin.git
git init -q --bare -b main "$ORIG"
# Der CI-Checkout steht auf einem Feature-Branch oder losgelöst: für den Test auf main stellen
git -C "$APP" checkout -q -B main
git -C "$APP" push -q "$ORIG" HEAD:main
git -C "$APP" remote set-url origin "$ORIG"
git -C "$APP" fetch -q origin && git -C "$APP" branch -q -u origin/main
check "App-Ordner sauber vor dem Update" sh -c "[ -z \"\$(git -C '$APP' status --porcelain --untracked-files=no)\" ]"
TMPC=$(mktemp -d); git clone -q -b main "$ORIG" "$TMPC/c"
echo "e2e $(date -Iseconds)" > "$TMPC/c/docs/e2e-update.txt"
git -C "$TMPC/c" add . && git -C "$TMPC/c" commit -qm "E2E: neuer Stand" && git -C "$TMPC/c" push -q origin HEAD:main
NEW=$(git -C "$TMPC/c" rev-parse HEAD)
api POST /api/update/check | jq -c '{branch, behind, ahead, dirty, blocker, error}' | sed 's/^/  /'
check "Update erkannt" bash -c "api POST /api/update/check | jq -e '.available and .behind == 1 and .blocker == null'"
PID=$(systemctl --user show -p MainPID --value "$UNIT")
check "Update angestoßen" bash -c "api POST /api/update/apply | jq -e '.restarting'"
check "App mit neuem Prozess zurück" wait_for 90 sh -c "[ \"\$(systemctl --user show -p MainPID --value $UNIT)\" != $PID ] && curl -fsS $BASE/api/health"
check "neuer Stand ausgecheckt" test "$(git -C "$APP" rev-parse HEAD)" = "$NEW"
check "danach aktuell" bash -c "api POST /api/update/check | jq -e '.available == false'"

if [ $VOLL = 0 ]; then
  section "Ergebnis"
  echo "  Abschalten und Abwählen nur in der vollen Variante"
  if [ $FAILS = 0 ]; then echo "Alles bestanden"; else echo "$FAILS Prüfungen fehlgeschlagen"; exit 1; fi
  exit 0
fi

section "Abschalten in der App"
check "Codex, Telegram, Antwortknöpfe, Abo-Anzeige aus" bash -c "api PUT /api/settings/features '{\"kinds\":[\"claude\",\"opencode\"],\"telegram\":false,\"answers\":false,\"usage\":false}' | jq -e '.answers.state == \"aus\" and .usage == \"aus\"'"
check "Regel aus CLAUDE.md entfernt" sh -c "! grep -q herdr-pocket:antworten '$HOME/.claude/CLAUDE.md'"
check "Regel aus Codex entfernt" sh -c "! grep -q herdr-pocket:antworten '$HOME/.codex/AGENTS.md'"
check "Regel aus opencode entfernt" sh -c "! grep -q herdr-pocket:antworten '$HOME/.config/opencode/AGENTS.md'"
check "Statuszeile entfernt" jq -e '.statusLine == null' "$HOME/.claude/settings.json"
check "Zustand: ohne Codex und Telegram" sh -c "curl -fsS -H 'X-Herdr-App: 1' $BASE/api/state | jq -e '(.features.kinds | index(\"codex\")) == null and .features.telegram == false'"

section "Abwählen im Assistenten (Browser, Firewall)"
sed -i 's/^BROWSER=.*/BROWSER=n/; s/^FIREWALL=.*/FIREWALL=n/' "$STATE/install.conf"
bash "$SRC/install-legacy.sh" --yes
check "Einstellungen aus der App bleiben (Codex, Telegram aus)" jq -e '(.kinds | index("codex")) == null and .telegram == false' "$F"
check "Antwortknöpfe bleiben aus" sh -c "! grep -q herdr-pocket:antworten '$HOME/.claude/CLAUDE.md'"
check "Chrome-Container gestoppt" sh -c "! sudo docker ps --format '{{.Names}}' | grep -qx browser"
check "MCP-Server browser entfernt" sh -c "! claude mcp get browser >/dev/null 2>&1"
check "Browser-Regel entfernt" sh -c "! grep -q herdr-pocket:browser '$HOME/.claude/CLAUDE.md' '$HOME/.config/opencode/AGENTS.md'"
check "Browser-MCP aus Codex entfernt" sh -c "! grep -q 'mcp_servers.browser' '$HOME/.codex/config.toml'"
check "Browser-MCP aus opencode entfernt" jq -e '.mcp.browser == null' "$HOME/.config/opencode/opencode.json"
check "Browser-Tab aus" sh -c "curl -fsS -H 'X-Herdr-App: 1' $BASE/api/state | jq -e '.browser == false'"
check "Firewall entfernt" sh -c "! sudo nft list table inet herdr_pocket"
check "App läuft" wait_for 30 health

section "Ergebnis"
if [ $FAILS = 0 ]; then echo "Alles bestanden"; else echo "$FAILS Prüfungen fehlgeschlagen"; exit 1; fi
