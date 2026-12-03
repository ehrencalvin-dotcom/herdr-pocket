#!/usr/bin/env bash
# Installationsassistent für herdr-pocket mit Docker. Idempotent: ein zweiter Lauf ändert nur, was sich geändert hat.
# Braucht nur Docker mit Compose v2 und einen Benutzer, der Docker nutzen darf (Gruppe docker). Kein sudo.
#   bash install.sh            fragt alle Bausteine ab (Vorgabe: die Antworten vom letzten Lauf)
#   bash install.sh --yes      übernimmt die gespeicherten Antworten ohne Fragen
# Antworten: ~/.config/herdr-app/install.conf, Compose-Dateien: ~/.config/herdr-app/docker.
# Umgebung (für Tests und besondere Fälle): POCKET_HOME (Heimatordner, Standard $HOME), POCKET_IMAGE, POCKET_TAG,
# POCKET_PROJECT (Name des Compose-Projekts), POCKET_SRC (Quellordner für die Entwicklung), POCKET_DOCKER=1 (Docker für Agents).
set -euo pipefail

YES=0
for a in "$@"; do
  case "$a" in
    --yes|-y) YES=1 ;;
    -h|--help) sed -n '2,9p' "$0"; exit 0 ;;
    *) echo "Unbekannte Option: $a"; exit 2 ;;
  esac
done
[ "$(id -u)" != 0 ] || { echo "Bitte als normaler Benutzer ausführen, nicht als root."; exit 1; }

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PH="${POCKET_HOME:-$HOME}"
STATE="$PH/.config/herdr-app"
CONF="$STATE/install.conf"
D="$STATE/docker"
BROWSER_DIR="$PH/.local/share/herdr-pocket/browser"
BROWSER_IMAGE="lscr.io/linuxserver/chrome:158.0.8127.36-1-ls141"
DEF_IMAGE="ghcr.io/essendyx/herdr-pocket"

# ---------- Ausgabe und Fragen ----------
B=$'\e[1m'; G=$'\e[32m'; Y=$'\e[33m'; R=$'\e[31m'; N=$'\e[0m'
[ -t 1 ] || { B=""; G=""; Y=""; R=""; N=""; }
step() { printf '\n%s== %s%s\n' "$B" "$*" "$N"; }
ok()   { printf '   %s✓%s %s\n' "$G" "$N" "$*"; }
warn() { printf '   %s!%s %s\n' "$Y" "$N" "$*"; NOTES+=("$*"); }
die()  { printf '%sFehler:%s %s\n' "$R" "$N" "$*"; exit 1; }
NOTES=()
TODO=()

ask() {   # ask VAR "Frage" [Vorgabe]
  local var=$1 q=$2 def=${3:-} cur="${!1:-}" ans
  [ -n "$cur" ] && def=$cur
  if [ $YES = 1 ]; then printf -v "$var" '%s' "$def"; return; fi
  read -r -p "   $q${def:+ [$def]}: " ans </dev/tty || true
  printf -v "$var" '%s' "${ans:-$def}"
}
yesno() { # yesno VAR "Frage" j|n
  local var=$1 q=$2 def=${3:-n} cur="${!1:-}" ans
  [ -n "$cur" ] && def=$cur
  if [ $YES = 1 ]; then printf -v "$var" '%s' "$def"; return; fi
  while :; do
    read -r -p "   $q [$( [ "$def" = j ] && echo J/n || echo j/N )]: " ans </dev/tty || true
    ans=${ans:-$def}
    case "${ans,,}" in j|ja|y|yes) printf -v "$var" j; return ;; n|nein|no) printf -v "$var" n; return ;; esac
  done
}
secret() { # secret VAR "Frage": leer = später in der App
  local var=$1 q=$2 ans=""
  [ $YES = 1 ] && return
  read -r -s -p "   $q (leer lassen = später): " ans </dev/tty || true; echo
  printf -v "$var" '%s' "$ans"
}
password() { # password VAR [behalten]: neues Passwort der App, zweimal, mindestens 10 Zeichen
  local var=$1 a b
  [ $YES = 1 ] && return
  while :; do
    read -r -s -p "   Passwort für die App (mindestens 10 Zeichen${2:+, leer = behalten}): " a </dev/tty || true; echo
    [ -z "$a" ] && [ -n "${2:-}" ] && return
    [ ${#a} -ge 10 ] || { echo "   zu kurz"; continue; }
    read -r -s -p "   Noch einmal: " b </dev/tty || true; echo
    [ "$a" = "$b" ] && { printf -v "$var" '%s' "$a"; return; }
    echo "   stimmt nicht überein"
  done
}
choose() { # choose VAR "Frage" opt1 opt2 ...
  local var=$1 q=$2; shift 2
  local def="${!var:-$1}" ans
  if [ $YES = 1 ]; then printf -v "$var" '%s' "$def"; return; fi
  while :; do
    read -r -p "   $q ($(IFS=/; echo "$*")) [$def]: " ans </dev/tty || true
    ans=${ans:-$def}
    for o in "$@"; do [ "$ans" = "$o" ] && { printf -v "$var" '%s' "$ans"; return; }; done
  done
}
on() { [ "${!1:-n}" = j ]; }
# Datei nur schreiben, wenn sich der Inhalt ändert (Rückgabe 0 = geändert)
write_if_changed() { # write_if_changed datei modus  (Inhalt von stdin)
  local f=$1 mode=$2 tmp
  mkdir -p "$(dirname "$f")"; tmp=$(mktemp "$f.XXXXXX")
  cat > "$tmp"; chmod "$mode" "$tmp"
  if [ -f "$f" ] && cmp -s "$tmp" "$f"; then rm -f "$tmp"; return 1; fi
  mv -f "$tmp" "$f"; return 0
}

# ---------- Voraussetzungen ----------
[ "$(uname -s)" = Linux ] || die "Läuft nur unter Linux mit Docker."
command -v docker >/dev/null || die "Docker fehlt. Installation: https://docs.docker.com/engine/install/ (danach den Benutzer in die Gruppe docker aufnehmen)"
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 fehlt (Paket docker-compose-plugin)"
docker info >/dev/null 2>&1 || die "Docker ist nicht erreichbar oder $USER darf es nicht nutzen: Benutzer in die Gruppe docker aufnehmen (sudo usermod -aG docker $USER), neu anmelden, dann erneut starten"
[ -d "$PH" ] && [ "$(stat -c %u "$PH")" = "$(id -u)" ] || die "Heimatordner $PH fehlt oder gehört nicht $(id -un)"
ARCH=$(uname -m)
mkdir -p "$STATE"; chmod 700 "$STATE"
# shellcheck disable=SC1090
[ -f "$CONF" ] && . "$CONF"
# Was in der App unter Einstellungen, Funktionen umgeschaltet wurde, gilt als neue Vorgabe (sonst drehte ein zweiter Lauf es zurück)
if [ -f "$CONF" ] && [ -s "$STATE/features.json" ] && command -v jq >/dev/null; then
  fj() { jq -r "$1" "$STATE/features.json" 2>/dev/null; }
  yn() { case "$1" in true) echo j ;; false) echo n ;; *) echo "$2" ;; esac; }
  if [ "$(fj '.kinds | type')" = array ]; then
    for k in claude codex opencode; do v=n; [ "$(fj ".kinds | index(\"$k\") != null")" = true ] && v=j; printf -v "AG_${k^^}" '%s' "$v"; done
  fi
  [ "$(fj '.localModel | type')" = string ] && LOCAL_MODEL=$(fj .localModel)
  TELEGRAM=$(yn "$(fj .telegram)" "${TELEGRAM:-}"); MAIL=$(yn "$(fj .mail)" "${MAIL:-}")
  SEARCH=$(yn "$(fj .search)" "${SEARCH:-}"); GH=$(yn "$(fj .gh)" "${GH:-}"); AGENT_TIPS=$(yn "$(fj .agentTips)" "${AGENT_TIPS:-}")
  BROWSER=$(yn "$(fj .browser)" "${BROWSER:-}")
fi
[ $YES = 1 ] && [ ! -f "$CONF" ] && die "--yes braucht einen früheren Lauf mit gespeicherten Antworten"

printf '%sInstallationsassistent herdr-pocket (Docker)%s\n' "$B" "$N"
[ -f "$CONF" ] && echo "Vorgaben aus dem letzten Lauf: $CONF"

# ---------- Fragen ----------
step "Fragen"
echo " Agents"
yesno AG_CLAUDE "Claude Code (Claude-Abo oder API-Key, empfohlen, sonst fehlen Chat, Aufträge und Kosten)" j
yesno AG_CODEX "Codex (ChatGPT-Konto)" n
yesno AG_OPENCODE "opencode mit lokalem Modell (z. B. Ollama)" n
if on AG_OPENCODE; then ask LOCAL_MODEL "Anzeigename des lokalen Modells, z. B. Qwen 3.5 9B (leer = ohne)" ""; else LOCAL_MODEL=""; fi
on AG_CLAUDE || on AG_CODEX || on AG_OPENCODE || die "Mindestens ein Agent muss gewählt sein"

echo " Zugang"
echo "   cloudflare = über einen Cloudflare-Tunnel von unterwegs (empfohlen)"
echo "   vpn        = nur im eigenen Netz oder VPN (Tailscale, WireGuard)"
echo "   lokal      = nur auf diesem Rechner zum Ausprobieren"
choose ACCESS "Zugang" cloudflare vpn lokal
ask PROJECTS "Ordner mit deinen Projekten (je Projekt ein Unterordner, ~ erlaubt)" "~/src"
ask PORT "Port der App" 7683
case "$PORT" in ''|*[!0-9]*) die "Port muss eine Zahl sein" ;; esac
case "$ACCESS" in
  lokal) HOST=127.0.0.1; ORIGIN="http://127.0.0.1:$PORT" ;;
  vpn)
    ask HOST "Adresse, an die die App bindet (VPN- oder LAN-Adresse dieses Rechners)" "$(hostname -I 2>/dev/null | awk '{print $1}')"
    ask ORIGIN "Adresse, die im Browser steht (z. B. http://$HOST:$PORT oder https://name.tailnet.ts.net)" "http://$HOST:$PORT"
    echo "   Anmeldung: passwort = eigenes Passwort plus Authenticator-App oder Passkey, keine = jeder im Netz kommt rein"
    [ -z "${LOGIN:-}" ] && { [ -f "$CONF" ] && LOGIN=keine || LOGIN=passwort; }
    choose LOGIN "Anmeldung" passwort keine ;;
  cloudflare)
    ask HOST "Adresse, an die die App bindet (cloudflared muss sie erreichen)" 127.0.0.1
    ask ORIGIN "Öffentliche Adresse, z. B. https://herdr.example.com" ""
    echo "   Anmeldung: passwort = eigenes Passwort plus Authenticator-App oder Passkey, access = Cloudflare Access (Zero Trust)"
    [ -z "${LOGIN:-}" ] && { { [ -f "$CONF" ] || [ -n "${CF_TEAM:-}" ]; } && LOGIN=access || LOGIN=passwort; }
    choose LOGIN "Anmeldung" passwort access
    if [ "$LOGIN" = access ]; then
      ask CF_TEAM "Cloudflare-Access-Team, z. B. meinteam.cloudflareaccess.com" ""
      ask CF_EMAIL "Erlaubte E-Mail-Adresse(n), mehrere mit Komma" ""
      CF_EMAIL=$(printf '%s' "$CF_EMAIL" | tr -s ' ;' ',,' | sed 's/,,*/,/g; s/^,//; s/,$//')
      [ -s "$STATE/cf-access-aud" ] && echo "   AUD-Tag liegt schon in $STATE/cf-access-aud"
      secret CF_AUD_NEW "AUD-Tag der Access-Anwendung"
    fi
    echo "   Tunnel: Cloudflare Zero Trust, Networks, Tunnels, Create a tunnel (Cloudflared), Token kopieren."
    echo "   Der Assistent startet cloudflared damit als Container. Leer lassen, wenn der Tunnel schon anders läuft."
    secret CF_TUNNEL_NEW "Tunnel-Token"
    ;;
esac
[ "$ACCESS" = lokal ] && LOGIN=keine
case "$HOST" in 127.*|10.*|192.168.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*|100.*|::1|fd*) ;; *) warn "Die App bindet an $HOST. Ist das eine öffentliche Adresse, ist sie aus dem Internet erreichbar: lieber eine private oder VPN-Adresse nehmen" ;; esac
if [ "${LOGIN:-}" = passwort ]; then
  if [ -s "$STATE/auth.json" ]; then password APP_PW_NEW behalten; else password APP_PW_NEW; fi
fi

echo " Wählbare Bausteine"
# Browser für die Agents: keine Frage mehr, er wird in der App eingeschaltet (Einrichtungsassistent oder Einstellungen).
# Hier nur vorbereiten (auf x86_64); ein schon eingeschalteter Browser bleibt an.
if [ "$ARCH" = x86_64 ]; then BROWSER=${BROWSER:-n}; BROWSER_PREP=j
else BROWSER=n; BROWSER_PREP=n; fi
yesno VOICE "Sprachnachrichten über Groq Whisper (sonst Diktat des Handys)" n
on VOICE && secret GROQ_NEW "Groq-API-Key"
yesno TELEGRAM "Telegram für Ergebnisse von Aufträgen (Bot-Token und Chat in den Einstellungen der App)" n
yesno MAIL "E-Mail für Aufträge (die App schickt per SMTP, z. B. Gmail mit App-Passwort, Microsoft 365, eigener Server)" n
if on MAIL; then
  [ -s "$STATE/smtp.json" ] && command -v jq >/dev/null && { SMTP_HOST=${SMTP_HOST:-$(jq -r '.host // ""' "$STATE/smtp.json")}; SMTP_PORT=${SMTP_PORT:-$(jq -r '.port // ""' "$STATE/smtp.json")}; SMTP_FROM=${SMTP_FROM:-$(jq -r '.from // ""' "$STATE/smtp.json")}; SMTP_USER=${SMTP_USER:-$(jq -r '.user // ""' "$STATE/smtp.json")}; }
  echo "   Mailserver: Gmail = smtp.gmail.com 465, Microsoft 365 = smtp.office365.com 587, Relay im eigenen Netz = Port 25. Leer = später in der App."
  ask SMTP_HOST "SMTP-Server" "${SMTP_HOST:-}"
  if [ -n "$SMTP_HOST" ]; then
    ask SMTP_PORT "Port" "${SMTP_PORT:-465}"
    ask SMTP_FROM "Absender-Adresse" "${SMTP_FROM:-}"
    ask SMTP_USER "Benutzer (leer = ohne Anmeldung)" "${SMTP_USER:-$SMTP_FROM}"
    [ -n "$SMTP_USER" ] && secret SMTP_PASS_NEW "Passwort bzw. App-Passwort"
  fi
fi
yesno ANSWERS "Antwortknöpfe: Regel in die globale Anweisungsdatei jedes gewählten Agents eintragen" j
{ on AG_CODEX || on AG_OPENCODE; } && yesno AGENT_TIPS "Tipps für Codex und opencode in der App (Karte mit „Wusste ich schon“)" j || AGENT_TIPS=${AGENT_TIPS:-n}
on AG_CLAUDE && yesno TIPS "Tipps in Claude Code (Plugin „You should know“ mit „Wusste ich schon“)" j || TIPS=${TIPS:-n}
on AG_CLAUDE && yesno USAGE "Abo-Anzeige im Kopf der App (Statuszeile in ~/.claude/settings.json)" j || USAGE=${USAGE:-n}
if ! on AG_CLAUDE && ! on AG_CODEX; then
  echo "   Hintergrund-KI: ohne Claude und Codex über eine OpenAI-kompatible API (z. B. Ollama, LiteLLM, OpenAI). Leer = später in der App."
  ask AI_BASE "Adresse der API, z. B. http://127.0.0.1:11434/v1" "${AI_BASE:-}"
  [ -n "$AI_BASE" ] && ask AI_MODEL "Modell" "${AI_MODEL:-${LOCAL_MODEL:-}}"
  [ -n "$AI_BASE" ] && secret AI_KEY_NEW "API-Schlüssel (bei lokalen Diensten leer)"
fi
yesno GH "GitHub CLI für Pull Requests und CI" j
yesno SEARCH "Suche über alle Verläufe (ripgrep)" j

{
  echo "# herdr-pocket install.sh: Antworten des Assistenten (bash install.sh liest sie als Vorgabe)"
  for v in AG_CLAUDE AG_CODEX AG_OPENCODE LOCAL_MODEL ACCESS LOGIN PROJECTS PORT HOST ORIGIN CF_TEAM CF_EMAIL BROWSER VOICE TELEGRAM MAIL ANSWERS TIPS AGENT_TIPS USAGE GH SEARCH AI_BASE AI_MODEL SMTP_HOST SMTP_PORT SMTP_FROM SMTP_USER; do
    printf '%s=%q\n' "$v" "${!v:-}"
  done
} | write_if_changed "$CONF" 600 && ok "Antworten gespeichert: $CONF" || true

# ---------- Zustand und Schlüssel (Dateien im Zustandsordner, nie in .env) ----------
step "Einstellungen"
PROJ_DIR=${PROJECTS/#\~/$PH}
mkdir -p "$PROJ_DIR" && ok "Projektordner $PROJ_DIR"
APP_ENV=("HOST=$HOST" "PORT=$PORT" "HERDR_APP_ORIGIN=$ORIGIN" "HERDR_APP_PROJECTS=$PROJ_DIR")
case "$ACCESS:${LOGIN:-}" in
  lokal:*) APP_ENV+=("HERDR_APP_DEV=1") ;;
  *:passwort) APP_ENV+=("HERDR_APP_AUTH=local"); TODO+=("In der App unter Einstellungen, Anmeldung eine Authenticator-App oder einen Passkey einrichten") ;;
  cloudflare:access)
    [ -n "$ORIGIN" ] && [ -n "$CF_TEAM" ] && [ -n "$CF_EMAIL" ] || die "Für Cloudflare fehlen Adresse, Team oder E-Mail"
    [ -n "${CF_AUD_NEW:-}" ] && { printf '%s\n' "$CF_AUD_NEW" | write_if_changed "$STATE/cf-access-aud" 600 && ok "AUD-Tag gespeichert" || true; }
    [ -s "$STATE/cf-access-aud" ] || die "AUD-Tag fehlt (Cloudflare Zero Trust, Access, Anwendung, Application Audience Tag)"
    APP_ENV+=("CF_ACCESS_TEAM_DOMAIN=$CF_TEAM" "CF_ACCESS_AUD_FILE=$STATE/cf-access-aud" "HERDR_APP_EMAIL=$CF_EMAIL") ;;
  *) APP_ENV+=("HERDR_APP_AUTH=none"); warn "Ohne Anmeldung: jeder, der $ORIGIN erreicht, steuert deine Agents" ;;
esac
CF_ON=n
if [ "$ACCESS" = cloudflare ]; then
  [ -n "${CF_TUNNEL_NEW:-}" ] && { printf '%s' "$CF_TUNNEL_NEW" | write_if_changed "$D/cloudflared.token" 600 && ok "Tunnel-Token gespeichert" || true; }
  if [ -s "$D/cloudflared.token" ]; then CF_ON=j; TODO+=("Cloudflare: Public Hostname ${ORIGIN#https://} mit Ziel http://$HOST:$PORT im Tunnel eintragen, falls noch nicht geschehen")
  else TODO+=("Cloudflare: Tunnel mit Ziel http://$HOST:$PORT einrichten oder install.sh mit Token erneut ausführen"); fi
fi
if on VOICE; then
  [ -n "${GROQ_NEW:-}" ] && { printf '%s\n' "$GROQ_NEW" | write_if_changed "$STATE/groq.key" 600 && ok "Groq-Key gespeichert" || true; }
  if [ -s "$STATE/groq.key" ]; then APP_ENV+=("HERDR_APP_GROQ_KEY_FILE=$STATE/groq.key"); else TODO+=("Groq-Key in der App eintragen: Einstellungen, Spracheingabe"); fi
fi
if on MAIL && [ -n "${SMTP_HOST:-}" ]; then
  case "${SMTP_PORT:-}" in ''|*[!0-9]*) die "SMTP-Port muss eine Zahl sein" ;; esac
  case "$SMTP_FROM" in *@*.*) ;; *) die "Absender-Adresse für E-Mail fehlt oder ist ungültig" ;; esac
  sec=starttls; [ "$SMTP_PORT" = 465 ] && sec=tls; [ "$SMTP_PORT" = 25 ] && sec=none
fi
# Ports des Browsers auf dem Host (nur 127.0.0.1): Vorgabe 7684 und 9222, für eine zweite Installation auf demselben
# Rechner per POCKET_BROWSER_PORT und POCKET_CDP_PORT andere; ein späterer Lauf behält sie aus .env
envport() { [ -f "$D/.env" ] && sed -n "s/^$1=//p" "$D/.env" | head -1 || true; }
BPORT=${POCKET_BROWSER_PORT:-$(envport BROWSER_PORT)}; BPORT=${BPORT:-7684}
CPORT=${POCKET_CDP_PORT:-$(envport CDP_PORT)}; CPORT=${CPORT:-9222}
case "$BPORT$CPORT" in *[!0-9]*) die "POCKET_BROWSER_PORT und POCKET_CDP_PORT müssen Zahlen sein" ;; esac
on BROWSER_PREP && APP_ENV+=("HERDR_APP_BROWSER_UPSTREAM=http://127.0.0.1:$BPORT" "CDP_PORT=$CPORT")
on TELEGRAM && { [ -s "$STATE/telegram.key" ] || TODO+=("Telegram: Bot bei @BotFather anlegen, Token und Gruppen-ID in der App eintragen (Einstellungen, Telegram)"); }

# ---------- Compose ----------
step "Docker"
IMAGE=${POCKET_IMAGE:-$DEF_IMAGE}
envval() { [ -f "$D/.env" ] && sed -n "s/^$1=//p" "$D/.env" | head -1 || true; }
OLD_TAG=$(envval POCKET_TAG)
TAG=${POCKET_TAG:-${OLD_TAG:-latest}}
PROJECT=${POCKET_PROJECT:-$(envval COMPOSE_PROJECT_NAME)}
PROJECT=${PROJECT:-herdr-pocket}
SRCDIR=${POCKET_SRC:-$(envval POCKET_SRC)}
DOCKER_AGENTS=${POCKET_DOCKER:-$(case "$(envval COMPOSE_FILE)" in *compose.docker.yaml*) echo 1 ;; *) echo 0 ;; esac)}
# absolute Pfade: Compose löst COMPOSE_FILE sonst relativ zum aktuellen Ordner auf
files="$D/compose.yaml"; [ -n "$SRCDIR" ] && files="$files:$D/compose.dev.yaml"; [ "$DOCKER_AGENTS" = 1 ] && files="$files:$D/compose.docker.yaml"
profiles=""; on BROWSER && profiles="browser"; [ "$CF_ON" = j ] && profiles="${profiles:+$profiles,}cloudflare"
mkdir -p "$D" "$STATE/ctl"; chmod 700 "$D" "$STATE/ctl"
CTL_NEW=n
for f in compose.yaml compose.dev.yaml compose.docker.yaml ctl.sh; do
  if write_if_changed "$D/$f" 644 < "$SRC/docker/$f"; then ok "$f aktualisiert"; [ "$f" = ctl.sh ] && CTL_NEW=j; fi
done
# Ordner, die Compose schreibgeschützt einhängt: anlegen, sonst legt Docker sie als root an
mkdir -p "$BROWSER_DIR/custom-services"
{
  echo "# herdr-pocket: von install.sh geschrieben"
  echo "COMPOSE_PROJECT_NAME=$PROJECT"
  echo "COMPOSE_FILE=$files"
  echo "COMPOSE_PROFILES=$profiles"
  echo "POCKET_IMAGE=$IMAGE"
  echo "POCKET_TAG=$TAG"
  echo "POCKET_UID=$(id -u)"
  echo "POCKET_GID=$(id -g)"
  echo "POCKET_HOME=$PH"
  echo "POCKET_DIR=$D"
  echo "STATE_DIR=$STATE"
  echo "DOCKER_GID=$(stat -c %g /var/run/docker.sock 2>/dev/null || echo 0)"
  echo "BROWSER_IMAGE=$BROWSER_IMAGE"
  echo "BROWSER_DIR=$BROWSER_DIR"
  echo "BROWSER_ORIGIN=$ORIGIN"
  echo "BROWSER_PORT=$BPORT"
  echo "CDP_PORT=$CPORT"
  echo "TZ=$(timedatectl show -p Timezone --value 2>/dev/null || cat /etc/timezone 2>/dev/null || echo Europe/Berlin)"
  if [ -n "$SRCDIR" ]; then echo "POCKET_SRC=$SRCDIR"; fi
} | write_if_changed "$D/.env" 600 && ok ".env geschrieben" || ok ".env unverändert"
printf '%s\n' "${APP_ENV[@]}" | write_if_changed "$D/app.env" 600 && ok "app.env geschrieben" || ok "app.env unverändert"

if on BROWSER_PREP; then
  mkdir -p "$BROWSER_DIR/config/.config/google-chrome" "$BROWSER_DIR/custom-services"
  write_if_changed "$BROWSER_DIR/custom-services/cdp-forward" 755 <<'EOF' || true
#!/lsiopy/bin/python3
# DevTools-Port von Chrome (nur 127.0.0.1:9222 im Container) auf 0.0.0.0:9223 weiterreichen
import asyncio
async def pipe(r, w):
    try:
        while (d := await r.read(65536)):
            w.write(d); await w.drain()
    except Exception:
        pass
    finally:
        w.close()
async def handle(cr, cw):
    try:
        ur, uw = await asyncio.open_connection("127.0.0.1", 9222)
    except Exception:
        cw.close(); return
    await asyncio.gather(pipe(cr, uw), pipe(ur, cw))
async def main():
    srv = await asyncio.start_server(handle, "0.0.0.0", 9223)
    async with srv: await srv.serve_forever()
asyncio.run(main())
EOF
  on BROWSER && TODO+=("Im Tab Browser der App einmal bei den Seiten anmelden, die die Agents nutzen sollen")
fi

# Compose nimmt Variablen der Shell vor .env: die eigenen Umgebungsvariablen dürfen .env nicht überdecken
dc() { env -u POCKET_TAG -u POCKET_IMAGE -u POCKET_HOME -u POCKET_SRC -u POCKET_UID -u POCKET_GID -u COMPOSE_FILE -u COMPOSE_PROFILES -u COMPOSE_PROJECT_NAME \
  docker compose --progress quiet -p "$PROJECT" --project-directory "$D" "$@"; }
if [ "${POCKET_PULL:-1}" = 1 ]; then dc pull -q >/dev/null 2>&1 && ok "Images geladen ($IMAGE:$TAG)" || warn "Laden der Images ging nicht, nutze die vorhandenen"; fi

# Einrichtung im Container (Claude Code, Integrationen, Regeln, MCP, features.json), danach Schlüssel der App
dc run --rm --no-deps -T -e POCKET_CONF_WINS=1 herdr setup || warn "Einrichtung im Container mit Fehlern, Ausgabe oben"
if [ -n "${APP_PW_NEW:-}" ]; then
  printf '%s\n' "$APP_PW_NEW" | dc run --rm --no-deps -T app shell -c 'cd "${POCKET_APP_DIR:-/opt/herdr-pocket}" && bun server/authcli.ts passwort' >/dev/null \
    && ok "Passwort der App gesetzt" || die "Passwort ließ sich nicht setzen (mindestens 10 Zeichen)"
elif [ "${LOGIN:-}" = passwort ] && [ ! -s "$STATE/auth.json" ]; then TODO+=("Passwort der App setzen: bash install.sh erneut ausführen"); fi
if on MAIL && [ -n "${SMTP_HOST:-}" ]; then
  dc run --rm --no-deps -T -e SMTP_HOST="$SMTP_HOST" -e SMTP_PORT="$SMTP_PORT" -e SMTP_SEC="$sec" -e SMTP_USER="${SMTP_USER:-}" -e SMTP_FROM="$SMTP_FROM" app shell -c \
    'jq -n --arg h "$SMTP_HOST" --argjson p "$SMTP_PORT" --arg s "$SMTP_SEC" --arg u "$SMTP_USER" --arg f "$SMTP_FROM" "{host: \$h, port: \$p, security: \$s, user: \$u, from: \$f}"' \
    | write_if_changed "$STATE/smtp.json" 600 && ok "E-Mail: Versand über $SMTP_HOST:$SMTP_PORT" || true
  [ -n "${SMTP_PASS_NEW:-}" ] && { printf '%s' "$SMTP_PASS_NEW" | write_if_changed "$STATE/smtp-pass" 600 && ok "Mail-Passwort gespeichert" || true; }
fi
if [ -n "${AI_BASE:-}" ] && [ -n "${AI_MODEL:-}" ]; then
  case "$AI_BASE" in http://*|https://*) ;; *) die "Adresse der API muss mit http:// oder https:// beginnen" ;; esac
  printf '{"provider":"openai","baseUrl":"%s","model":"%s"}\n' "${AI_BASE%/}" "$AI_MODEL" | write_if_changed "$STATE/ai.json" 600 && ok "Hintergrund-KI: $AI_MODEL" || true
fi
[ -n "${AI_KEY_NEW:-}" ] && { printf '%s' "$AI_KEY_NEW" | write_if_changed "$STATE/ai-key" 600 && ok "Schlüssel der Hintergrund-KI gespeichert" || true; }

# Starten; herdr nur neu, wenn sich etwas geändert hat (sonst laufen die Sitzungen weiter)
dc up -d --remove-orphans >/dev/null 2>&1 || die "Start ging nicht: docker compose -p $PROJECT --project-directory $D up -d"
ok "Dienste laufen (Projekt $PROJECT)"
dc restart app >/dev/null 2>&1 || true
[ "$CTL_NEW" = j ] && { dc restart ctl >/dev/null 2>&1 && ok "Steuerdienst mit neuer ctl.sh gestartet" || warn "Steuerdienst ließ sich nicht neu starten"; }
for _ in $(seq 1 60); do curl -fsS -m 2 "http://$HOST:$PORT/api/health" >/dev/null 2>&1 && break; sleep 1; done
if curl -fsS -m 3 "http://$HOST:$PORT/api/health" >/dev/null 2>&1; then ok "App antwortet auf http://$HOST:$PORT/api/health"
else warn "App antwortet nicht. Protokoll: docker compose -p $PROJECT --project-directory $D logs app"; fi
on AG_CLAUDE && [ ! -s "$PH/.claude/.credentials.json" ] && TODO+=("Claude anmelden: in der App eine Shell öffnen, claude starten und /login")
on AG_CODEX && [ ! -s "$PH/.codex/auth.json" ] && TODO+=("Codex anmelden: in der App eine Shell öffnen und codex login --device-auth")

# ---------- Zusammenfassung ----------
step "Fertig"
echo "   Aufrufen: $ORIGIN"
[ ${#NOTES[@]} -gt 0 ] && { echo; echo "   Hinweise:"; for n in "${NOTES[@]}"; do echo "   - $n"; done; }
if [ ${#TODO[@]} -gt 0 ]; then echo; echo "   Noch selbst zu tun:"; i=1; for t in "${TODO[@]}"; do echo "   $i. $t"; i=$((i+1)); done; fi
echo
echo "   Erneut ausführen, um Bausteine an- oder abzuwählen: bash $SRC/install.sh"
