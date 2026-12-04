#!/usr/bin/env bash
# Installationsassistent für herdr-pocket mit Docker. Idempotent: ein zweiter Lauf ändert nur, was sich geändert hat.
# Braucht nur Docker mit Compose v2 und einen Benutzer, der Docker nutzen darf (Gruppe docker). Kein sudo.
#   bash install.sh                fragt alle Bausteine ab (Vorgabe: die Antworten vom letzten Lauf)
#   bash install.sh --yes          übernimmt die gespeicherten Antworten ohne Fragen
#   bash install.sh --migrate      hält eine alte Installation (systemd-Dienste, Container browser) an und schaltet sie ab
#   bash install.sh --doctor       prüft die Installation und gibt eine Zusammenfassung aus (ändert nichts)
#   bash install.sh --uninstall    hält die Container an und entfernt sie, die Daten bleiben (mit --purge: auch die Daten)
# Antworten: ~/.config/herdr-app/install.conf, Compose-Dateien: ~/.config/herdr-app/docker.
# Umgebung (für Tests und besondere Fälle): POCKET_HOME (Heimatordner, Standard $HOME), POCKET_IMAGE, POCKET_TAG,
# POCKET_PROJECT (Name des Compose-Projekts), POCKET_SRC (Quellordner für die Entwicklung), POCKET_DOCKER=1 (Docker für Agents),
# POCKET_PULL=0 (keine Images laden), POCKET_PRUNE=0 (alte Images nicht aufräumen), POCKET_IGNORE_LEGACY=1 (zweite
# Installation neben einer alten ohne Docker, mit eigenem POCKET_HOME und eigenen Ports: die alte bleibt unangetastet).

# ---------- Hilfsfunktionen ohne Seiteneffekte (tests/install.test.sh lädt sie mit source) ----------

# Antworten in install.conf: nur diese Schlüssel, nie als Shell-Code ausgeführt (die Datei liegt im Heimatordner,
# den die Agents im Container schreiben können). Dieselbe Liste steht in docker/pocket-setup.sh.
CONF_KEYS="AG_CLAUDE AG_CODEX AG_OPENCODE LOCAL_MODEL ACCESS LOGIN PROJECTS PORT HOST ORIGIN PREVIEW ZONE CF_TEAM CF_EMAIL BROWSER VOICE TELEGRAM MAIL ANSWERS TIPS AGENT_TIPS USAGE GH SEARCH AI_BASE AI_MODEL SMTP_HOST SMTP_PORT SMTP_FROM SMTP_USER"
CONF_BAD=()

# Wert aus install.conf lesen wie die Shell, aber ohne sie: 'a'\''b', a\ b, '' und einfache Zeichen; alles andere ist ungültig
conf_unquote() {
  local v=$1 out=""
  while [ -n "$v" ]; do
    case "$v" in
      \'*) v=${v#\'}; case "$v" in *\'*) ;; *) return 1 ;; esac; out+=${v%%\'*}; v=${v#*\'} ;;
      \\?*) out+=${v:1:1}; v=${v:2} ;;
      [\"\$\`\;\&\|\<\>\(\)\ \	]*) return 1 ;;
      *) out+=${v:0:1}; v=${v:1} ;;
    esac
  done
  printf '%s' "$out"
}
# Wert für install.conf schreiben: einfache Werte ohne Anführungszeichen, alles andere in '…' (lesbar für conf_unquote und die Shell)
conf_quote() {
  case "$1" in
    '') printf "''" ;;
    *[!A-Za-z0-9_./:@,+=-]*) printf "'%s'" "${1//\'/\'\\\'\'}" ;;
    *) printf '%s' "$1" ;;
  esac
}
conf_valid() { # conf_valid SCHLÜSSEL wert
  case "$1" in
    AG_*|BROWSER|VOICE|TELEGRAM|MAIL|ANSWERS|TIPS|AGENT_TIPS|USAGE|GH|SEARCH) case "$2" in j|n|'') return 0 ;; esac; return 1 ;;
    ACCESS) case "$2" in cloudflare|vpn|lokal|'') return 0 ;; esac; return 1 ;;
    LOGIN) case "$2" in passwort|access|keine|'') return 0 ;; esac; return 1 ;;
    PORT|SMTP_PORT) case "$2" in *[!0-9]*) return 1 ;; esac; return 0 ;;
    *) case "$2" in *[[:cntrl:]]*) return 1 ;; esac; return 0 ;;
  esac
}
# parse_conf datei: setzt nur bekannte Schlüssel mit gültigem Wert; Unbekanntes wird übergangen, Ungültiges landet in CONF_BAD
parse_conf() {
  local line k v
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in ''|\#*) continue ;; esac
    k=${line%%=*}; [ "$k" != "$line" ] || continue
    case " $CONF_KEYS " in *" $k "*) ;; *) continue ;; esac
    if v=$(conf_unquote "${line#*=}") && conf_valid "$k" "$v"; then printf -v "$k" '%s' "$v"; else CONF_BAD+=("$k"); fi
  done < "$1"
}

# Zeitzone: POCKET_TZ (z. B. für Server in UTC), sonst die des Hosts aus timedatectl, /etc/timezone, Link /etc/localtime; sonst UTC
valid_tz() {
  [[ "$1" =~ ^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+)*$ ]] || return 1
  [ ! -d "${TZ_ROOT:-}/usr/share/zoneinfo" ] || [ -f "${TZ_ROOT:-}/usr/share/zoneinfo/$1" ]
}
detect_tz() {
  local z
  if [ -n "${POCKET_TZ:-}" ] && valid_tz "$POCKET_TZ"; then printf '%s' "$POCKET_TZ"; return; fi
  z=$(timedatectl show -p Timezone --value 2>/dev/null) || z=""
  valid_tz "$z" || z=$(head -1 "${TZ_ROOT:-}/etc/timezone" 2>/dev/null) || z=""
  if ! valid_tz "$z" && [ -L "${TZ_ROOT:-}/etc/localtime" ]; then z=$(readlink "${TZ_ROOT:-}/etc/localtime"); z=${z##*zoneinfo/}; fi
  if valid_tz "$z"; then printf '%s' "$z"; else printf UTC; fi
}

# Lauscht schon etwas auf dem TCP-Port? ss, sonst /proc/net/tcp
port_busy() {
  local p=$1 hex f files=()
  if command -v ss >/dev/null 2>&1; then
    ss -ltn "sport = :$p" 2>/dev/null | tail -n +2 | grep -q .; return
  fi
  hex=$(printf ':%04X' "$p")
  for f in "${PROC_NET:-/proc/net}/tcp" "${PROC_NET:-/proc/net}/tcp6"; do [ -r "$f" ] && files+=("$f"); done
  [ ${#files[@]} -gt 0 ] || return 1
  awk -v p="$hex" '$4 == "0A" && substr($2, length($2) - 4) == p { f = 1 } END { exit !f }' "${files[@]}"
}

# Adresse im Browser wie server/config.ts sie verlangt; HOST als IPv4-Adresse oder Name (IPv6 bräuchte eckige Klammern in URLs)
valid_origin() { [[ "$1" =~ ^https?://[^/[:space:]]+$ ]]; }
# Eigene Adresse für die Vorschau der Dev-Server: leer oder eine Adresse mit anderem Hostnamen als die App
valid_preview() {
  [ -z "$1" ] && return 0
  valid_origin "$1" || return 1
  local a=${ORIGIN#*://} b=${1#*://}
  [ "${a%%:*}" != "${b%%:*}" ]
}
valid_host() {
  if [[ "$1" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    local IFS=. o; for o in $1; do [ "$((10#$o))" -le 255 ] || return 1; done; return 0
  fi
  [[ "$1" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]]
}
valid_port() { case "$1" in ''|*[!0-9]*) return 1 ;; esac; [ "$((10#$1))" -ge 1 ] && [ "$((10#$1))" -le 65535 ]; }
# Zeichenkette als JSON-Wert; Steuerzeichen sind ungültig
json_str() {
  local s=$1
  case "$s" in *[[:cntrl:]]*) return 1 ;; esac
  s=${s//\\/\\\\}; s=${s//\"/\\\"}
  printf '"%s"' "$s"
}

# Alte Installation (install-legacy.sh): Benutzerdienste, Chrome-Container browser, cloudflared und Firewall als Systemdienst
legacy_scan() { # legacy_scan browser-ordner
  local u
  LEGACY_UNITS=(); LEGACY_BROWSER=0; LEGACY_CF=0; LEGACY_FW=0
  # Zweite Installation neben einer alten auf demselben Rechner (eigener POCKET_HOME, eigene Ports): die alte bleibt
  [ "${POCKET_IGNORE_LEGACY:-0}" != 1 ] || return 0
  if command -v systemctl >/dev/null 2>&1; then
    for u in herdr-pocket.service herdr-app.service herdr.service; do
      if systemctl --user is-active --quiet "$u" 2>/dev/null || systemctl --user is-enabled --quiet "$u" 2>/dev/null; then LEGACY_UNITS+=("$u"); fi
    done
    if systemctl is-active --quiet cloudflared.service 2>/dev/null; then LEGACY_CF=1; fi
    if systemctl is-enabled --quiet herdr-pocket-fw.service 2>/dev/null; then LEGACY_FW=1; fi
  fi
  # der alte Chrome-Container hieß fest "browser" und kam aus <browser-ordner>/compose.yaml; unser eigener heißt <projekt>-browser-1
  if docker ps --filter 'name=^browser$' --format '{{.Label "com.docker.compose.project.working_dir"}}' 2>/dev/null | grep -qxF "$1"; then LEGACY_BROWSER=1; fi
  return 0
}

if [ -n "${BASH_SOURCE[0]:-}" ] && [ "${BASH_SOURCE[0]}" != "$0" ]; then return 0; fi

# ---------- Ablauf ----------
set -euo pipefail

YES=0; MIGRATE=0; MODE=install; PURGE=0
for a in "$@"; do
  case "$a" in
    --yes|-y) YES=1 ;;
    --migrate) MIGRATE=1 ;;
    --doctor) MODE=doctor ;;
    --uninstall) MODE=uninstall ;;
    --purge) PURGE=1 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "Unbekannte Option: $a"; exit 2 ;;
  esac
done
[ $PURGE = 0 ] || [ $MODE = uninstall ] || { echo "--purge nur zusammen mit --uninstall"; exit 2; }
[ "$(id -u)" != 0 ] || { echo "Bitte als normaler Benutzer ausführen, nicht als root."; exit 1; }

SRC="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"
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

# Temporäre Dateien: write_if_changed legt sie als <datei>.pocket-tmp.XXXXXX an (auch in der Subshell einer Pipe),
# dazu Ordner aus mktemp -d in TMPDIRS. Beim Ende (auch nach Strg+C oder einem Fehler) wird beides gelöscht.
TMPDIRS=()
cleanup_tmp() {
  local f
  for f in "$STATE"/.*.pocket-tmp.* "$STATE"/*.pocket-tmp.* "$D"/.*.pocket-tmp.* "$D"/*.pocket-tmp.* "$BROWSER_DIR"/custom-services/*.pocket-tmp.*; do
    [ -e "$f" ] && rm -f -- "$f"
  done
  [ ${#TMPDIRS[@]} -eq 0 ] || rm -rf -- "${TMPDIRS[@]}"
}
trap cleanup_tmp EXIT

ask() {   # ask VAR "Frage" [Vorgabe]
  local var=$1 q=$2 def=${3:-} cur="${!1:-}" ans
  [ -n "$cur" ] && def=$cur
  if [ $YES = 1 ]; then printf -v "$var" '%s' "$def"; return; fi
  read -r -p "   $q${def:+ [$def]}: " ans </dev/tty || true
  printf -v "$var" '%s' "${ans:-$def}"
}
ask_valid() { # ask_valid VAR prüfung "Fehlermeldung" "Frage" [Vorgabe]: fragt erneut, bis die Prüfung passt (mit --yes: Abbruch)
  local var=$1 check=$2 msg=$3; shift 3
  while :; do
    ask "$var" "$@"
    "$check" "${!var}" && return 0
    [ $YES = 1 ] && die "$msg: ${!var:-leer} (in $CONF ändern oder install.sh ohne --yes starten)"
    echo "   $msg: ${!var:-leer}"; printf -v "$var" '%s' ""
  done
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
confirm() { # confirm "Frage": ja nur mit --yes oder einer ausdrücklichen Antwort
  local ans
  [ $YES = 1 ] && return 0
  read -r -p "   $1 [j/N]: " ans </dev/tty || return 1
  case "${ans,,}" in j|ja|y|yes) return 0 ;; esac
  return 1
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
    read -r -s -p "   Passwort für die App (mindestens 10 Zeichen${2:+, leer = behalten}): " a </dev/tty || die "Passwort ließ sich nicht lesen (kein Terminal)"; echo
    [ -z "$a" ] && [ -n "${2:-}" ] && return
    [ ${#a} -ge 10 ] || { echo "   zu kurz"; continue; }
    read -r -s -p "   Noch einmal: " b </dev/tty || die "Passwort ließ sich nicht lesen (kein Terminal)"; echo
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
# Datei nur schreiben, wenn sich der Inhalt ändert (Rückgabe 0 = geändert). Leerer Inhalt wird nie geschrieben.
write_if_changed() { # write_if_changed datei modus  (Inhalt von stdin)
  local f=$1 mode=$2 tmp
  mkdir -p "$(dirname "$f")"; tmp=$(mktemp "$f.pocket-tmp.XXXXXX")
  cat > "$tmp"; chmod "$mode" "$tmp"
  if [ ! -s "$tmp" ]; then rm -f "$tmp"; printf '   %s!%s %s: leerer Inhalt, nicht geschrieben\n' "$Y" "$N" "$f" >&2; return 1; fi
  if [ -f "$f" ] && cmp -s "$tmp" "$f"; then rm -f "$tmp"; return 1; fi
  mv -f "$tmp" "$f"; return 0
}
envval() { [ -f "$D/.env" ] && sed -n "s/^$1=//p" "$D/.env" | head -1 || true; }
appenvval() { [ -f "$D/app.env" ] && sed -n "s/^$1=//p" "$D/app.env" | head -1 || true; }

# ---------- Voraussetzungen ----------
[ "$(uname -s)" = Linux ] || die "Läuft nur unter Linux mit Docker."
command -v docker >/dev/null || die "Docker fehlt. Installation: https://docs.docker.com/engine/install/ (danach den Benutzer in die Gruppe docker aufnehmen)"
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 fehlt (Paket docker-compose-plugin)"
docker info >/dev/null 2>&1 || die "Docker ist nicht erreichbar oder $USER darf es nicht nutzen: Benutzer in die Gruppe docker aufnehmen (sudo usermod -aG docker $USER), neu anmelden, dann erneut starten"
if docker version 2>/dev/null | grep -qi podman; then die "Podman wird nicht unterstützt, nur Docker Engine mit Compose v2"; fi
if docker info -f '{{.SecurityOptions}}' 2>/dev/null | grep -q rootless; then die "Rootless Docker wird nicht unterstützt: die Benutzer-IDs im Container passen dann nicht zum Heimatordner"; fi
# Socket für den Steuerdienst ctl: aus DOCKER_HOST, sonst der übliche Pfad
case "${DOCKER_HOST:-}" in
  '') SOCK=/var/run/docker.sock ;;
  unix://*) SOCK=${DOCKER_HOST#unix://} ;;
  *) die "DOCKER_HOST=$DOCKER_HOST wird nicht unterstützt (nur ein lokaler Socket unix://…)" ;;
esac
[ -S "$SOCK" ] || die "Docker-Socket $SOCK fehlt"
[ -d "$PH" ] && [ "$(stat -c %u "$PH")" = "$(id -u)" ] || die "Heimatordner $PH fehlt oder gehört nicht $(id -un)"
ARCH=$(uname -m)

# Name des Compose-Projekts, Image und Tag: aus der Umgebung, sonst aus .env vom letzten Lauf
IMAGE=${POCKET_IMAGE:-$(envval POCKET_IMAGE)}; IMAGE=${IMAGE:-$DEF_IMAGE}
OLD_TAG=$(envval POCKET_TAG)
TAG=${POCKET_TAG:-${OLD_TAG:-latest}}
PROJECT=${POCKET_PROJECT:-$(envval COMPOSE_PROJECT_NAME)}
PROJECT=${PROJECT:-herdr-pocket}
[[ "$IMAGE" =~ ^[a-z0-9][a-z0-9./:_-]*$ ]] && [[ "$TAG" =~ ^[A-Za-z0-9._-]+$ ]] || die "Ungültiges Image $IMAGE:$TAG"
[[ "$PROJECT" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || die "Ungültiger Projektname $PROJECT"

# Compose nimmt Variablen der Shell vor .env: die eigenen Umgebungsvariablen dürfen .env nicht überdecken
dc() { env -u POCKET_TAG -u POCKET_IMAGE -u POCKET_HOME -u POCKET_SRC -u POCKET_UID -u POCKET_GID -u COMPOSE_FILE -u COMPOSE_PROFILES -u COMPOSE_PROJECT_NAME -u TZ \
  docker compose --progress quiet -p "$PROJECT" --project-directory "$D" "$@"; }
# jq auf dem Host, sonst das jq im Image (ohne Netz); Eingabe immer über stdin
jqx() {
  if jq -n 1 >/dev/null 2>&1; then jq "$@"
  else docker run --rm -i --pull never --network none --entrypoint jq "$IMAGE:$TAG" "$@" 2>/dev/null; fi
}
cid() { dc ps -a -q "$1" 2>/dev/null | head -1 || true; }
img_id() { docker image inspect -f '{{.Id}}' "$1" 2>/dev/null || true; }
ctr_img() { if [ -n "$1" ]; then docker inspect -f '{{.Image}}' "$1" 2>/dev/null || true; fi; }

# ---------- Diagnose ----------
doctor() {
  local bad=0 v c s st p host env_tz host_tz alive age
  line() { printf '   %-24s %s\n' "$1" "$2"; }
  problem() { printf '   %s%-24s %s%s\n' "$R" "$1" "$2" "$N"; bad=$((bad + 1)); }
  step "Diagnose herdr-pocket"
  line "Docker" "$(docker version -f '{{.Server.Version}}' 2>/dev/null || echo ?)"
  line "Compose" "$(docker compose version --short 2>/dev/null || echo ?)"
  line "Socket" "$SOCK (Gruppe $(stat -c %g "$SOCK"))"
  line "Platz im Heimatordner" "$(df -Ph "$PH" | awk 'NR==2 {print $4 " frei"}')"
  v=$(docker info -f '{{.DockerRootDir}}' 2>/dev/null || true)
  if [ -n "$v" ] && [ -d "$v" ]; then line "Platz für Docker" "$(df -Ph "$v" | awk 'NR==2 {print $4 " frei"}')"; fi
  if [ ! -f "$D/.env" ]; then problem "Installation" "keine ($D/.env fehlt), bash install.sh ausführen"; return 1; fi
  line "Projekt" "$PROJECT, Image $(envval POCKET_IMAGE):$(envval POCKET_TAG)"
  for s in herdr app ctl; do
    c=$(cid "$s")
    if [ -z "$c" ]; then problem "Dienst $s" "kein Container"; continue; fi
    st=$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}} Neustarts={{.RestartCount}}' "$c" 2>/dev/null || echo "?")
    case "$st" in "running healthy"*|"running starting"*|"running  "*) line "Dienst $s" "$st" ;; *) problem "Dienst $s" "$st, Protokoll: docker logs --tail 20 $c" ;; esac
  done
  case ",$(envval COMPOSE_PROFILES)," in
    *,browser,*) c=$(cid browser); line "Browser" "$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$c" 2>/dev/null || echo "kein Container")" ;;
  esac
  case ",$(envval COMPOSE_PROFILES)," in
    *,cloudflare,*)
      c=$(cid cloudflared); st=$(docker inspect -f '{{.State.Status}} Neustarts={{.RestartCount}}' "$c" 2>/dev/null || echo "kein Container")
      case "$st" in "running Neustarts=0") line "Tunnel (cloudflared)" "$st" ;; *) problem "Tunnel (cloudflared)" "$st, Protokoll: docker logs --tail 20 $c" ;; esac ;;
    *) line "Tunnel" "nicht über install.sh (Profil cloudflare aus)" ;;
  esac
  alive="$STATE/ctl/alive"
  if [ -f "$alive" ]; then
    age=$(( $(date +%s) - $(stat -c %Y "$alive") ))
    if [ $age -lt 60 ]; then line "Steuerdienst ctl" "lebt (vor ${age} s)"; else problem "Steuerdienst ctl" "letztes Lebenszeichen vor ${age} s"; fi
  else problem "Steuerdienst ctl" "kein Lebenszeichen ($alive)"; fi
  host=$(appenvval HOST); p=$(appenvval PORT)
  v=$(curl -fsS -m 3 "http://$host:$p/api/health" 2>/dev/null || true)
  if [ -n "$v" ]; then line "App" "antwortet auf http://$host:$p ($v)"; else problem "App" "antwortet nicht auf http://$host:$p/api/health"; fi
  for p in "$(appenvval PORT)" "$(envval BROWSER_PORT)" "$(envval CDP_PORT)"; do
    [ -n "$p" ] || continue
    if port_busy "$p"; then line "Port $p" "belegt"; else line "Port $p" "frei"; fi
  done
  # Gemerkte Zeitzone (POCKET_TZ beim letzten Lauf) gilt wie die des Hosts
  env_tz=$(envval TZ); host_tz=$(POCKET_TZ=${POCKET_TZ:-$(sed -n 's/^ZONE=//p' "$CONF" 2>/dev/null | head -1)} detect_tz)
  if [ "$env_tz" = "$host_tz" ]; then line "Zeitzone" "$env_tz"; else problem "Zeitzone" "Container ${env_tz:-?}, Host $host_tz (install.sh erneut ausführen)"; fi
  legacy_scan "$BROWSER_DIR"
  [ ${#LEGACY_UNITS[@]} -eq 0 ] || problem "Alte Installation" "Dienste ${LEGACY_UNITS[*]} (bash install.sh --migrate)"
  [ $LEGACY_BROWSER = 0 ] || problem "Alte Installation" "Container browser (bash install.sh --migrate)"
  [ $LEGACY_FW = 0 ] || line "Alte Firewall" "herdr-pocket-fw.service ist noch eingeschaltet"
  echo
  if [ $bad = 0 ]; then ok "Keine Probleme gefunden"; return 0; fi
  printf '   %s%s Problem(e)%s. Protokolle: docker compose -p %s --project-directory %s logs --tail 50\n' "$R" "$bad" "$N" "$PROJECT" "$D"
  return 1
}

# ---------- Deinstallation ----------
uninstall() {
  [ -f "$D/.env" ] || die "Keine Installation in $D gefunden"
  step "Deinstallation herdr-pocket"
  confirm "Alle Container von herdr-pocket anhalten und entfernen (laufende Agents werden beendet)?" || { echo "   Abgebrochen."; exit 1; }
  dc --profile browser --profile cloudflare down --remove-orphans || die "docker compose down ging nicht"
  ok "Container entfernt (Projekt $PROJECT)"
  if [ $PURGE = 1 ]; then
    if confirm "Alle Daten löschen: $STATE (Einstellungen, Anmeldung, Schlüssel, Aufträge) und $BROWSER_DIR (Anmeldungen im Browser)? Das lässt sich nicht rückgängig machen"; then
      docker image ls --format '{{.Repository}}:{{.Tag}}' "$IMAGE" 2>/dev/null | while read -r ref; do docker image rm "$ref" >/dev/null 2>&1 || true; done
      rm -rf -- "$STATE" "$BROWSER_DIR"
      ok "Daten und Images gelöscht"
    else echo "   Daten bleiben."; fi
  else
    echo "   Daten bleiben in $STATE und $BROWSER_DIR. Alles löschen: bash install.sh --uninstall --purge"
  fi
  echo "   Einträge in den Einstellungen der Agents (z. B. ~/.claude/CLAUDE.md, Markierung herdr-pocket) und Claude Code in ~/.local/bin bleiben."
}

if [ $MODE = doctor ]; then doctor; exit $?; fi
# Rückfragen brauchen ein Terminal; ohne (z. B. ssh ohne -t) liefe read ins Leere
if [ $YES = 0 ] && ! ( exec </dev/tty ) 2>/dev/null; then die "Kein Terminal für Rückfragen: mit ssh -t starten oder --yes verwenden"; fi
# Nur ein Lauf zur Zeit, auch gegen Updates aus der App (ctl.sh nimmt dieselbe Sperre in $D); fällt mit dem Prozessende
if command -v flock >/dev/null 2>&1; then
  mkdir -p "$D"; chmod 700 "$STATE"
  exec 9>>"$D/install.lock"
  flock -n 9 || die "Es läuft schon eine Installation oder ein Update. Bitte warten, bis sie fertig ist, dann erneut starten."
fi
if [ $MODE = uninstall ]; then uninstall; exit 0; fi

mkdir -p "$STATE"; chmod 700 "$STATE"
if [ -f "$CONF" ]; then
  parse_conf "$CONF"
  [ ${#CONF_BAD[@]} -eq 0 ] || warn "Ungültige Werte in $CONF übergangen: ${CONF_BAD[*]}"
fi
# Zeitzone für die Container: POCKET_TZ, sonst die beim letzten Lauf gemerkte; wird mit den Antworten gespeichert
POCKET_TZ=${POCKET_TZ:-${ZONE:-}}
if [ -n "$POCKET_TZ" ] && valid_tz "$POCKET_TZ"; then ZONE=$POCKET_TZ; else ZONE=; POCKET_TZ=; fi
# Zeilen SCHLÜSSEL=wert von stdin übernehmen: nur bekannte Schlüssel (oder die als Argumente genannten) mit gültigem Wert;
# leere Werte nur für LOCAL_MODEL. Mit KEEP=1 bleiben schon gesetzte Werte.
apply_kv() {
  local line k v keys=${*:-$CONF_KEYS}
  while IFS= read -r line; do
    k=${line%%=*}; v=${line#*=}
    case " $keys " in *" $k "*) ;; *) continue ;; esac
    [ -n "$v" ] || [ "$k" = LOCAL_MODEL ] || continue
    [ "${KEEP:-0}" = 1 ] && [ -n "${!k:-}" ] && continue
    if conf_valid "$k" "$v"; then printf -v "$k" '%s' "$v"; fi
  done
  return 0
}
# Was in der App unter Einstellungen, Funktionen umgeschaltet wurde, gilt als neue Vorgabe (sonst drehte ein zweiter Lauf es zurück).
# jq auf dem Host ist dafür nicht nötig: sonst nimmt jqx das jq im Image.
if [ -f "$CONF" ] && [ -s "$STATE/features.json" ]; then
  fout=$(jqx -r 'def yn: if . == true then "j" elif . == false then "n" else "" end;
    (if (.kinds | type) == "array" then (.kinds as $k | ("claude", "codex", "opencode") as $n | "AG_\($n | ascii_upcase)=\(if any($k[]; . == $n) then "j" else "n" end)") else empty end),
    (if (.localModel | type) == "string" then "LOCAL_MODEL=\(.localModel | gsub("[\\n\\r]"; " "))" else empty end),
    "TELEGRAM=\(.telegram | yn)", "MAIL=\(.mail | yn)", "SEARCH=\(.search | yn)", "GH=\(.gh | yn)",
    "AGENT_TIPS=\(.agentTips | yn)", "BROWSER=\(.browser | yn)"' < "$STATE/features.json" || true)
  if [ -n "$fout" ]; then apply_kv <<< "$fout"; else warn "Schalter der App ($STATE/features.json) ließen sich nicht lesen, es gelten die Antworten aus $CONF"; fi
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
in_home() { local p=${1/#\~/$PH}; case "$p" in "$PH"|"$PH"/*) return 0 ;; esac; return 1; }
ask_valid PROJECTS in_home "Der Projektordner muss im Heimatordner $PH liegen (nur der ist im Container sichtbar)" "Ordner mit deinen Projekten (je Projekt ein Unterordner, ~ erlaubt)" "~/src"
ask_valid PORT valid_port "Port muss eine Zahl von 1 bis 65535 sein" "Port der App" 7683
case "$ACCESS" in
  lokal) HOST=127.0.0.1; ORIGIN="http://127.0.0.1:$PORT" ;;
  vpn)
    ask_valid HOST valid_host "Keine gültige IPv4-Adresse und kein Rechnername" "Adresse, an die die App bindet (VPN- oder LAN-Adresse dieses Rechners)" "$(hostname -I 2>/dev/null | awk '{print $1}')"
    ask_valid ORIGIN valid_origin "Die Adresse muss die Form http://name:port oder https://name haben, ohne Pfad" "Adresse, die im Browser steht (z. B. http://$HOST:$PORT oder https://name.tailnet.ts.net)" "http://$HOST:$PORT"
    echo "   Anmeldung: passwort = eigenes Passwort plus Authenticator-App oder Passkey, keine = jeder im Netz kommt rein"
    [ -z "${LOGIN:-}" ] && { [ -f "$CONF" ] && LOGIN=keine || LOGIN=passwort; }
    choose LOGIN "Anmeldung" passwort keine
    ask_valid PREVIEW valid_preview "Die Vorschau braucht eine eigene Adresse der Form https://name, nicht die der App" "Eigene Adresse für die Vorschau von Dev-Servern (empfohlen, z. B. https://preview-herdr.example.com; leer = unter der App)" ""
    ;;
  cloudflare)
    ask_valid HOST valid_host "Keine gültige IPv4-Adresse und kein Rechnername" "Adresse, an die die App bindet (cloudflared muss sie erreichen)" 127.0.0.1
    ask_valid ORIGIN valid_origin "Die Adresse muss die Form https://name haben, ohne Pfad" "Öffentliche Adresse, z. B. https://herdr.example.com" ""
    echo "   Anmeldung: passwort = eigenes Passwort plus Authenticator-App oder Passkey, access = Cloudflare Access (Zero Trust)"
    [ -z "${LOGIN:-}" ] && { { [ -f "$CONF" ] || [ -n "${CF_TEAM:-}" ]; } && LOGIN=access || LOGIN=passwort; }
    choose LOGIN "Anmeldung" passwort access
    ask_valid PREVIEW valid_preview "Die Vorschau braucht eine eigene Adresse der Form https://name, nicht die der App" "Eigene Adresse für die Vorschau von Dev-Servern (empfohlen, z. B. https://preview-herdr.example.com; leer = unter der App)" ""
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
ORIGIN=${ORIGIN%/}
PREVIEW=${PREVIEW:-}; PREVIEW=${PREVIEW%/}
[ "$ACCESS" = lokal ] && PREVIEW=
valid_preview "$PREVIEW" || die "Die Vorschau braucht eine eigene Adresse der Form https://name, nicht die der App: $PREVIEW (in $CONF ändern oder install.sh ohne --yes starten)"
[ "$ACCESS" = lokal ] && LOGIN=keine
case "$HOST" in 127.*|10.*|192.168.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*|100.*|localhost) ;; *) warn "Die App bindet an $HOST. Ist das eine öffentliche Adresse, ist sie aus dem Internet erreichbar: lieber eine private oder VPN-Adresse nehmen (install.sh richtet keine Firewall ein)" ;; esac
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
  if [ -s "$STATE/smtp.json" ]; then
    # über eine Datei, nicht über eine Pipe: apply_kv in einer Pipe liefe in einer Subshell
    jqx -r '"SMTP_HOST=\(.host // "")", "SMTP_PORT=\(.port // "")", "SMTP_FROM=\(.from // "")", "SMTP_USER=\(.user // "")"' < "$STATE/smtp.json" > "$STATE/.smtp.pocket-tmp.kv" 2>/dev/null || true
    KEEP=1 apply_kv SMTP_HOST SMTP_PORT SMTP_FROM SMTP_USER < "$STATE/.smtp.pocket-tmp.kv"
    rm -f "$STATE/.smtp.pocket-tmp.kv"
  fi
  echo "   Mailserver: Gmail = smtp.gmail.com 465, Microsoft 365 = smtp.office365.com 587, Relay im eigenen Netz = Port 25. Leer = später in der App."
  ask SMTP_HOST "SMTP-Server" "${SMTP_HOST:-}"
  if [ -n "$SMTP_HOST" ]; then
    ask_valid SMTP_PORT valid_port "SMTP-Port muss eine Zahl sein" "Port" "${SMTP_PORT:-465}"
    valid_mail() { case "$1" in *@*.*) json_str "$1" >/dev/null ;; *) return 1 ;; esac; }
    ask_valid SMTP_FROM valid_mail "Absender-Adresse fehlt oder ist ungültig" "Absender-Adresse" "${SMTP_FROM:-}"
    ask SMTP_USER "Benutzer (leer = ohne Anmeldung)" "${SMTP_USER:-$SMTP_FROM}"
    json_str "$SMTP_HOST" >/dev/null && json_str "$SMTP_USER" >/dev/null || die "SMTP-Server oder Benutzer enthält Steuerzeichen"
    [ -n "$SMTP_USER" ] && secret SMTP_PASS_NEW "Passwort bzw. App-Passwort"
  fi
fi
yesno ANSWERS "Antwortknöpfe: Regel in die globale Anweisungsdatei jedes gewählten Agents eintragen" j
{ on AG_CODEX || on AG_OPENCODE; } && yesno AGENT_TIPS "Tipps für Codex und opencode in der App (Karte mit „Wusste ich schon“)" j || AGENT_TIPS=${AGENT_TIPS:-n}
on AG_CLAUDE && yesno TIPS "Tipps in Claude Code (Plugin „You should know“ mit „Wusste ich schon“)" j || TIPS=${TIPS:-n}
on AG_CLAUDE && yesno USAGE "Abo-Anzeige im Kopf der App (Statuszeile in ~/.claude/settings.json)" j || USAGE=${USAGE:-n}
if ! on AG_CLAUDE && ! on AG_CODEX; then
  echo "   Hintergrund-KI: ohne Claude und Codex über eine OpenAI-kompatible API (z. B. Ollama, LiteLLM, OpenAI). Leer = später in der App."
  valid_api() { [ -z "$1" ] || { [[ "$1" =~ ^https?://[^[:space:]]+$ ]] && json_str "$1" >/dev/null; }; }
  ask_valid AI_BASE valid_api "Die Adresse der API muss mit http:// oder https:// beginnen" "Adresse der API, z. B. http://127.0.0.1:11434/v1" "${AI_BASE:-}"
  valid_model() { [ -n "$1" ] && json_str "$1" >/dev/null; }
  [ -n "$AI_BASE" ] && ask_valid AI_MODEL valid_model "Ungültiger Modellname" "Modell" "${AI_MODEL:-${LOCAL_MODEL:-}}"
  [ -n "$AI_BASE" ] && secret AI_KEY_NEW "API-Schlüssel (bei lokalen Diensten leer)"
fi
yesno GH "GitHub CLI für Pull Requests und CI" j
yesno SEARCH "Suche über alle Verläufe (ripgrep)" j

{
  echo "# herdr-pocket install.sh: Antworten des Assistenten (bash install.sh liest sie als Vorgabe; nur SCHLÜSSEL=wert, kein Shell-Code)"
  for v in $CONF_KEYS; do
    printf '%s=%s\n' "$v" "$(conf_quote "${!v:-}")"
  done
} | write_if_changed "$CONF" 600 && ok "Antworten gespeichert: $CONF" || true

# ---------- Zustand und Schlüssel (Dateien im Zustandsordner, nie in .env) ----------
step "Einstellungen"
PROJ_DIR=${PROJECTS/#\~/$PH}
mkdir -p "$PROJ_DIR" && ok "Projektordner $PROJ_DIR"
APP_ENV=("HOST=$HOST" "PORT=$PORT" "HERDR_APP_ORIGIN=$ORIGIN" "HERDR_APP_PROJECTS=$PROJ_DIR")
if [ -n "$PREVIEW" ]; then
  APP_ENV+=("HERDR_APP_PREVIEW_ORIGIN=$PREVIEW")
  TODO+=("Vorschau: ${PREVIEW#*://} mit demselben Ziel wie die App eintragen (Tunnel oder Proxy) und mit derselben Access-Regel schützen")
fi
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
mkdir -p "$D" "$STATE/ctl"; chmod 700 "$D" "$STATE/ctl"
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
  sec=starttls; [ "$SMTP_PORT" = 465 ] && sec=tls; [ "$SMTP_PORT" = 25 ] && sec=none
fi
# Ports des Browsers auf dem Host (nur 127.0.0.1): Vorgabe 7684 und 9222, für eine zweite Installation auf demselben
# Rechner per POCKET_BROWSER_PORT und POCKET_CDP_PORT andere; ein späterer Lauf behält sie aus .env
BPORT=${POCKET_BROWSER_PORT:-$(envval BROWSER_PORT)}; BPORT=${BPORT:-7684}
CPORT=${POCKET_CDP_PORT:-$(envval CDP_PORT)}; CPORT=${CPORT:-9222}
valid_port "$BPORT" && valid_port "$CPORT" || die "POCKET_BROWSER_PORT und POCKET_CDP_PORT müssen Zahlen sein"
on BROWSER_PREP && APP_ENV+=("HERDR_APP_BROWSER_UPSTREAM=http://127.0.0.1:$BPORT" "CDP_PORT=$CPORT")
on TELEGRAM && { [ -s "$STATE/telegram.key" ] || TODO+=("Telegram: Bot bei @BotFather anlegen, Token und Gruppen-ID in der App eintragen (Einstellungen, Telegram)"); }

# ---------- Alte Installation (systemd) ----------
# Vor jedem Container: sonst bindet die App den Port nicht, zwei herdr-Server teilen sich den Socket, und der
# Gesundheitscheck bekäme eine Antwort von der alten App
legacy_scan "$BROWSER_DIR"
if [ $LEGACY_CF = 1 ] && [ "$CF_ON" = j ]; then
  die "cloudflared läuft schon als Systemdienst (alte Installation), zwei Tunnel-Dienste wären doppelt. Entweder den alten abschalten:
     sudo cloudflared service uninstall
   oder den Tunnel weiter so betreiben: $D/cloudflared.token löschen und install.sh erneut ausführen (Tunnel-Token leer lassen)"
fi
if [ ${#LEGACY_UNITS[@]} -gt 0 ] || [ $LEGACY_BROWSER = 1 ]; then
  echo
  echo "   Eine alte Installation (ohne Docker) läuft noch und ist im Weg:"
  [ ${#LEGACY_UNITS[@]} -eq 0 ] || echo "   * Benutzerdienste: ${LEGACY_UNITS[*]} (belegen den Port der App und den Socket von herdr)"
  [ $LEGACY_BROWSER = 0 ] || echo "   * Container browser (belegt die Ports 7684 und 9222; das Profil mit den Anmeldungen bleibt in $BROWSER_DIR)"
  echo "   Zum Umstieg werden sie angehalten und abgeschaltet. Laufende Agents der alten Installation werden dabei beendet."
  echo "   Deine Daten in ~/.config/herdr-app bleiben und werden übernommen."
  if [ $MIGRATE = 1 ] || { [ $YES = 0 ] && confirm "Alte Installation jetzt anhalten und abschalten?"; }; then
    if [ ${#LEGACY_UNITS[@]} -gt 0 ]; then
      systemctl --user disable --now "${LEGACY_UNITS[@]}" >/dev/null 2>&1 || die "Alte Dienste ließen sich nicht anhalten: systemctl --user disable --now ${LEGACY_UNITS[*]}"
      ok "Alte Dienste angehalten und abgeschaltet: ${LEGACY_UNITS[*]}"
    fi
    if [ $LEGACY_BROWSER = 1 ]; then docker rm -f browser >/dev/null 2>&1 && ok "Alter Container browser entfernt (Profil bleibt)" || die "Container browser ließ sich nicht entfernen: docker rm -f browser"; fi
  else
    die "Alte Installation läuft noch. Umstieg: bash $SRC/install.sh --migrate (hält die alten Dienste an und schaltet sie ab)"
  fi
fi
[ $LEGACY_FW = 1 ] && warn "Die Firewall der alten Installation (herdr-pocket-fw.service) ist noch eingeschaltet und gilt für den alten Port. install.sh richtet keine Firewall ein; abschalten mit: sudo systemctl disable --now herdr-pocket-fw.service"

# ---------- Compose ----------
step "Docker"
SRCDIR=${POCKET_SRC:-$(envval POCKET_SRC)}
if [ -n "$SRCDIR" ]; then case "$SRCDIR" in "$PH"/*) ;; *) die "POCKET_SRC=$SRCDIR muss im Heimatordner $PH liegen (nur der ist im Container sichtbar)" ;; esac; fi
DOCKER_AGENTS=${POCKET_DOCKER:-$(case "$(envval COMPOSE_FILE)" in *compose.docker.yaml*) echo 1 ;; *) echo 0 ;; esac)}
# absolute Pfade: Compose löst COMPOSE_FILE sonst relativ zum aktuellen Ordner auf
files="$D/compose.yaml"; [ -n "$SRCDIR" ] && files="$files:$D/compose.dev.yaml"; [ "$DOCKER_AGENTS" = 1 ] && files="$files:$D/compose.docker.yaml"
profiles=""; on BROWSER && profiles="browser"; [ "$CF_ON" = j ] && profiles="${profiles:+$profiles,}cloudflare"
[ "$CF_ON" = j ] && APP_ENV+=("HERDR_APP_TRUST_CF_IP=1")   # eigener Tunnel-Container: Adresse des Aufrufers aus cf-connecting-ip (Login-Bremse je Adresse)

if [ "${POCKET_PULL:-1}" = 1 ]; then
  docker pull -q "$IMAGE:$TAG" >/dev/null 2>&1 && ok "Image geladen ($IMAGE:$TAG)" || warn "Laden von $IMAGE:$TAG ging nicht, nutze das vorhandene"
fi
[ -n "$(img_id "$IMAGE:$TAG")" ] || die "Image $IMAGE:$TAG fehlt und ließ sich nicht laden"
# Compose-Dateien und ctl.sh aus dem Image, nicht aus dem Checkout: der liegt im Heimatordner, den die Agents ändern können,
# und ctl.sh läuft mit dem Docker-Socket. Nur ältere Images ohne diese Dateien nehmen den Checkout.
NEWF=$(mktemp -d "$D/.files.XXXXXX"); TMPDIRS+=("$NEWF")
if docker run --rm --pull never --network none --entrypoint tar "$IMAGE:$TAG" -C /opt/herdr-pocket/docker -cf - compose.yaml compose.dev.yaml compose.docker.yaml ctl.sh 2>/dev/null \
  | tar -xf - -C "$NEWF" 2>/dev/null && [ -s "$NEWF/compose.yaml" ] && [ -s "$NEWF/ctl.sh" ]; then
  FROM="dem Image"
elif [ -s "$SRC/docker/compose.yaml" ] && [ -s "$SRC/docker/ctl.sh" ]; then
  cp "$SRC/docker/compose.yaml" "$SRC/docker/compose.dev.yaml" "$SRC/docker/compose.docker.yaml" "$SRC/docker/ctl.sh" "$NEWF/"
  FROM="$SRC/docker"; warn "Das Image enthält die Compose-Dateien nicht (älterer Stand), nehme sie aus $SRC/docker"
else
  die "Compose-Dateien fehlen im Image und in $SRC/docker (install.sh aus dem Ordner des Repos starten)"
fi
CTL_NEW=n
for f in compose.yaml compose.dev.yaml compose.docker.yaml ctl.sh; do
  [ -s "$NEWF/$f" ] || continue
  if write_if_changed "$D/$f" 644 < "$NEWF/$f"; then ok "$f aktualisiert (aus $FROM)"; [ "$f" = ctl.sh ] && CTL_NEW=j; fi
done
# Ordner, die Compose schreibgeschützt einhängt: anlegen, sonst legt Docker sie als root an
mkdir -p "$BROWSER_DIR/custom-services"
ENV_OLD=$(cat "$D/.env" "$D/app.env" 2>/dev/null || true)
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
  echo "DOCKER_SOCK=$SOCK"
  echo "DOCKER_GID=$(stat -c %g "$SOCK")"
  echo "BROWSER_IMAGE=$BROWSER_IMAGE"
  echo "BROWSER_DIR=$BROWSER_DIR"
  echo "BROWSER_ORIGIN=$ORIGIN"
  echo "BROWSER_PORT=$BPORT"
  echo "CDP_PORT=$CPORT"
  echo "TZ=$(detect_tz)"
  if [ -n "$SRCDIR" ]; then echo "POCKET_SRC=$SRCDIR"; fi
} | write_if_changed "$D/.env" 600 && ok ".env geschrieben" || ok ".env unverändert"
printf '%s\n' "${APP_ENV[@]}" | write_if_changed "$D/app.env" 600 && ok "app.env geschrieben" || ok "app.env unverändert"
ENV_CHANGED=n; [ "$ENV_OLD" = "$(cat "$D/.env" "$D/app.env" 2>/dev/null)" ] || ENV_CHANGED=j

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

if [ "${POCKET_PULL:-1}" = 1 ]; then dc pull -q --ignore-pull-failures >/dev/null 2>&1 && ok "Übrige Images geladen" || warn "Laden der übrigen Images ging nicht, nutze die vorhandenen"; fi

# Belegte Ports vor dem Start erkennen (die App hat das Netz des Hosts und scheiterte sonst erst zur Laufzeit)
running() { [ -n "$(dc ps -q --status running "$1" 2>/dev/null || true)" ]; }
if port_busy "$PORT" && ! running app; then
  die "Port $PORT ist schon belegt. Wer ihn nutzt: ss -ltnp 'sport = :$PORT'. Anderen Port wählen (bash install.sh) oder den Dienst anhalten"
fi
if on BROWSER && ! running browser; then
  for p in "$BPORT" "$CPORT"; do
    if port_busy "$p"; then die "Port $p für den Browser ist schon belegt (ss -ltnp 'sport = :$p'). Andere Ports: POCKET_BROWSER_PORT=… POCKET_CDP_PORT=… bash install.sh"; fi
  done
fi

# Einrichtung im Container (Claude Code, Integrationen, Regeln, MCP, features.json), danach Schlüssel der App
dc run --rm --no-deps -T -e POCKET_CONF_WINS=1 herdr setup || warn "Einrichtung im Container mit Fehlern, Ausgabe oben"
if [ -n "${APP_PW_NEW:-}" ]; then
  printf '%s\n' "$APP_PW_NEW" | dc run --rm --no-deps -T app shell -c 'cd "${POCKET_APP_DIR:-/opt/herdr-pocket}" && bun server/authcli.ts passwort' >/dev/null \
    && ok "Passwort der App gesetzt" || die "Passwort ließ sich nicht setzen (mindestens 10 Zeichen)"
elif [ "${LOGIN:-}" = passwort ] && [ ! -s "$STATE/auth.json" ]; then TODO+=("Passwort der App setzen: bash install.sh erneut ausführen"); fi
if on MAIL && [ -n "${SMTP_HOST:-}" ]; then
  printf '{"host":%s,"port":%s,"security":"%s","user":%s,"from":%s}\n' "$(json_str "$SMTP_HOST")" "$((10#$SMTP_PORT))" "$sec" "$(json_str "${SMTP_USER:-}")" "$(json_str "$SMTP_FROM")" \
    | write_if_changed "$STATE/smtp.json" 600 && ok "E-Mail: Versand über $SMTP_HOST:$SMTP_PORT" || true
  [ -n "${SMTP_PASS_NEW:-}" ] && { printf '%s' "$SMTP_PASS_NEW" | write_if_changed "$STATE/smtp-pass" 600 && ok "Mail-Passwort gespeichert" || true; }
fi
if [ -n "${AI_BASE:-}" ] && [ -n "${AI_MODEL:-}" ]; then
  printf '{"provider":"openai","baseUrl":%s,"model":%s}\n' "$(json_str "${AI_BASE%/}")" "$(json_str "$AI_MODEL")" | write_if_changed "$STATE/ai.json" 600 && ok "Hintergrund-KI: $AI_MODEL" || true
fi
[ -n "${AI_KEY_NEW:-}" ] && { printf '%s' "$AI_KEY_NEW" | write_if_changed "$STATE/ai-key" 600 && ok "Schlüssel der Hintergrund-KI gespeichert" || true; }

# Starten. herdr nur neu anlegen, wenn sich das Image geändert hat: sonst laufen die Sitzungen der Agents weiter.
NEW_ID=$(img_id "$IMAGE:$TAG")
HERDR_C=$(dc ps -q --status running herdr 2>/dev/null | head -1 || true)
OLD_HERDR_ID=$(ctr_img "$HERDR_C"); OLD_APP_ID=$(ctr_img "$(cid app)")
KEEP_HERDR=n
if [ -n "$HERDR_C" ]; then
  if [ "$OLD_HERDR_ID" = "$NEW_ID" ]; then
    KEEP_HERDR=j
    [ "$ENV_CHANGED" = j ] && TODO+=("Geänderte Einstellungen gelten für die Agents erst nach einem Neustart der Agents (App, Einstellungen)")
  else
    echo "   Neues Image für herdr: herdr startet neu, laufende Agents werden dabei beendet."
    if [ $YES = 1 ]; then echo "   (--yes: herdr startet jetzt neu)"
    elif ! confirm "herdr jetzt mit dem neuen Image neu starten?"; then
      KEEP_HERDR=j; TODO+=("Agents neu starten (App, Einstellungen), damit herdr das neue Image bekommt")
    fi
  fi
fi
# Für Rückgriff und Aufräumen: das bisherige Image heißt danach <image>:previous
PREV_ID=$OLD_APP_ID; [ -n "$PREV_ID" ] || PREV_ID=$OLD_HERDR_ID
if [ -n "$PREV_ID" ] && [ "$PREV_ID" != "$NEW_ID" ]; then docker tag "$PREV_ID" "$IMAGE:previous" >/dev/null 2>&1 || true; fi
upout() { local out; out=$("$@" 2>&1) || { printf '%s\n' "$out" | tail -20 | sed 's/^/   | /'; die "Start ging nicht: docker compose -p $PROJECT --project-directory $D up -d"; }; }
if [ "$KEEP_HERDR" = j ]; then
  upout dc up -d --no-recreate herdr
  mapfile -t others < <(dc config --services 2>/dev/null | grep -vx herdr || true)
  [ ${#others[@]} -eq 0 ] || upout dc up -d --no-deps --remove-orphans "${others[@]}"
else
  upout dc up -d --remove-orphans
fi
ok "Dienste laufen (Projekt $PROJECT)"
dc restart app >/dev/null 2>&1 || true
[ "$CTL_NEW" = j ] && { dc restart ctl >/dev/null 2>&1 && ok "Steuerdienst mit neuer ctl.sh gestartet" || warn "Steuerdienst ließ sich nicht neu starten"; }

# Gesund heißt: der App-Container läuft, und /api/health antwortet mit dem Commit seines Images (nicht ein alter Prozess auf dem Port)
app_ok() {
  local c body want
  c=$(cid app); [ -n "$c" ] || return 1
  [ "$(docker inspect -f '{{.State.Status}}' "$c" 2>/dev/null)" = running ] || return 1
  body=$(curl -fsS -m 2 "http://$HOST:$PORT/api/health" 2>/dev/null) || return 1
  want=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$c" 2>/dev/null | sed -n 's/^HERDR_POCKET_COMMIT=//p')
  [ -z "$want" ] || [[ "$body" == *"\"commit\":\"$want\""* ]]
}
APP_UP=n
for _ in $(seq 1 60); do if app_ok; then APP_UP=j; break; fi; sleep 1; done
if [ "$APP_UP" = j ]; then ok "App antwortet auf http://$HOST:$PORT/api/health"
else
  warn "App antwortet nicht (oder ein anderer Prozess antwortet auf Port $PORT). Letzte Zeilen des Protokolls:"
  dc logs --tail 20 app 2>&1 | sed 's/^/   | /' || true
fi
# Alte Images aufräumen: behalten werden das neue, das vorige und die, mit denen app und herdr gerade laufen
if [ "$APP_UP" = j ] && [ "${POCKET_PRUNE:-1}" = 1 ]; then
  keep=" "
  for i in "$NEW_ID" "$PREV_ID" "$(ctr_img "$(cid herdr)")" "$(ctr_img "$(cid app)")"; do i=${i#sha256:}; [ -n "$i" ] && keep="$keep${i:0:12} "; done
  n=0
  while read -r ref iid; do
    iid=${iid#sha256:}
    case "$keep" in *" ${iid:0:12} "*) continue ;; esac
    case "$ref" in *:'<none>') ref=$iid ;; esac
    docker image rm "$ref" >/dev/null 2>&1 && n=$((n + 1))
  done < <(docker image ls --format '{{.Repository}}:{{.Tag}} {{.ID}}' "$IMAGE" 2>/dev/null || true)
  [ $n = 0 ] || ok "$n alte(s) Image(s) gelöscht"
fi
on AG_CLAUDE && [ ! -s "$PH/.claude/.credentials.json" ] && TODO+=("Claude anmelden: in der App eine Shell öffnen, claude starten und /login")
on AG_CODEX && [ ! -s "$PH/.codex/auth.json" ] && TODO+=("Codex anmelden: in der App eine Shell öffnen und codex login --device-auth")

# ---------- Zusammenfassung ----------
step "Fertig"
echo "   Aufrufen: $ORIGIN"
[ ${#NOTES[@]} -gt 0 ] && { echo; echo "   Hinweise:"; for n in "${NOTES[@]}"; do echo "   - $n"; done; }
if [ ${#TODO[@]} -gt 0 ]; then echo; echo "   Noch selbst zu tun:"; i=1; for t in "${TODO[@]}"; do echo "   $i. $t"; i=$((i+1)); done; fi
echo
echo "   Erneut ausführen, um Bausteine an- oder abzuwählen: bash $SRC/install.sh"
echo "   Prüfen: bash $SRC/install.sh --doctor"
