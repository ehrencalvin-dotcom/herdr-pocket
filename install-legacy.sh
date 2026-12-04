#!/usr/bin/env bash
# Installationsassistent für herdr-pocket (herdr-App). Idempotent: ein zweiter Lauf ändert nur, was sich geändert hat.
#
#   bash install.sh            fragt alle Bausteine ab (Vorgabe: die Antworten vom letzten Lauf)
#   bash install.sh --yes      übernimmt die gespeicherten Antworten ohne Fragen
#
# Antworten: ~/.config/herdr-app/install.conf. Abgewählte Bausteine werden wieder entfernt (Daten bleiben).
# Schalter aus der App (Einstellungen, Funktionen) gelten beim nächsten Lauf als Vorgabe.
# Anforderungen und Hintergründe: docs/installation-anforderungen.md
# Läuft als normaler Benutzer, sudo nur für Pakete, Docker, Firewall und loginctl.
set -euo pipefail

YES=0
for a in "$@"; do
  case "$a" in
    --yes|-y) YES=1 ;;
    -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
    *) echo "Unbekannte Option: $a"; exit 2 ;;
  esac
done
[ "$(id -u)" != 0 ] || { echo "Bitte als normaler Benutzer ausführen, nicht als root."; exit 1; }

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STATE="${HERDR_APP_STATE:-$HOME/.config/herdr-app}"
CONF="$STATE/install.conf"
UNIT_DIR="$HOME/.config/systemd/user"
UNIT=herdr-pocket.service
BROWSER_DIR="$HOME/.local/share/herdr-pocket/browser"
BROWSER_IMAGE="lscr.io/linuxserver/chrome:158.0.8127.36-1-ls141"
PLAYWRIGHT_MCP="0.0.84"
CLOUDFLARED="2026.11.2"
REPO="https://github.com/essendyx/herdr-pocket.git"
export PATH="$HOME/.local/bin:$HOME/.bun/bin:$PATH"
[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh" --no-use && nvm use --silent default >/dev/null 2>&1 || true

# ---------- Ausgabe und Fragen ----------
B=$'\e[1m'; G=$'\e[32m'; Y=$'\e[33m'; R=$'\e[31m'; N=$'\e[0m'
[ -t 1 ] || { B=""; G=""; Y=""; R=""; N=""; }
step() { printf '\n%s== %s%s\n' "$B" "$*" "$N"; }
ok()   { printf '   %s✓%s %s\n' "$G" "$N" "$*"; }
warn() { printf '   %s!%s %s\n' "$Y" "$N" "$*"; NOTES+=("$*"); }
die()  { printf '%sFehler:%s %s\n' "$R" "$N" "$*"; exit 1; }
NOTES=()
TODO=()   # was der Mensch danach noch selbst tun muss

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
password() { # password VAR: neues Passwort der App, zweimal, mindestens 10 Zeichen; leer = bisheriges behalten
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
# npm global: ohne Schreibrecht auf das globale Verzeichnis nach ~/.local (liegt auf dem PATH)
npm_g() { npm i -g "$@" >/dev/null 2>&1 || npm i -g --prefix "$HOME/.local" "$@" >/dev/null; hash -r; }
have() { command -v "$1" >/dev/null 2>&1; }
need_sudo() { [ -n "${SUDO_OK:-}" ] && return; sudo -v || die "sudo wird gebraucht"; SUDO_OK=1; }
# Paketverwaltung: apt (Debian, Ubuntu), dnf (Fedora, RHEL), pacman (Arch), zypper (openSUSE)
PM=""; for c in apt-get dnf pacman zypper; do have $c && { PM=$c; break; }; done
apt_ok() { [ "$PM" = apt-get ]; }
pkg_name() { # Debian-Name des Pakets in den Namen der jeweiligen Verwaltung übersetzen
  case "$PM:$1" in
    dnf:iproute2) echo iproute ;;
    pacman:gh) echo github-cli ;;
    *) echo "$1" ;;
  esac
}
pkg_has() { case $PM in apt-get) dpkg -s "$1" >/dev/null 2>&1 ;; dnf|zypper) rpm -q "$1" >/dev/null 2>&1 ;; pacman) pacman -Qi "$1" >/dev/null 2>&1 ;; *) return 1 ;; esac; }
apt_install() { # apt_install paket... (Debian-Namen, werden übersetzt)
  local miss=() p n
  for p in "$@"; do n=$(pkg_name "$p"); pkg_has "$n" || miss+=("$n"); done
  [ ${#miss[@]} = 0 ] && return
  if [ -z "$PM" ]; then warn "Keine bekannte Paketverwaltung, bitte selbst installieren: ${miss[*]}"; return; fi
  need_sudo
  case $PM in
    apt-get) sudo apt-get -qq update && sudo DEBIAN_FRONTEND=noninteractive apt-get -qq install -y "${miss[@]}" >/dev/null ;;
    dnf) sudo dnf -y -q install "${miss[@]}" >/dev/null ;;
    pacman) sudo pacman -S --needed --noconfirm "${miss[@]}" >/dev/null ;;
    zypper) sudo zypper -n -q install "${miss[@]}" >/dev/null ;;
  esac || die "Pakete ließen sich nicht installieren: ${miss[*]}"
  ok "installiert: ${miss[*]}"
}
write_if_changed() { # write_if_changed datei modus  (Inhalt von stdin), gibt 0 zurück, wenn geändert
  local f=$1 mode=$2 tmp; tmp=$(mktemp)
  cat > "$tmp"
  if [ -f "$f" ] && cmp -s "$tmp" "$f"; then rm -f "$tmp"; return 1; fi
  mkdir -p "$(dirname "$f")"; install -m "$mode" "$tmp" "$f"; rm -f "$tmp"; return 0
}

# ---------- Gespeicherte Antworten ----------
mkdir -p "$STATE"; chmod 700 "$STATE"
# shellcheck disable=SC1090
# Voraussetzungen vor den Fragen prüfen
[ "$(uname -s)" = Linux ] || die "Läuft nur unter Linux (mit systemd). macOS und Windows werden noch nicht unterstützt, unter Windows geht WSL2 mit systemd."
have systemctl || die "systemd fehlt: die App und herdr laufen als systemd-Benutzerdienste"
[ -n "$PM" ] || warn "Keine bekannte Paketverwaltung (apt, dnf, pacman, zypper): fehlende Pakete musst du selbst installieren"
ARCH=$(uname -m)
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
  grep -qs '<!-- herdr-pocket:antworten:start -->' "$HOME/.claude/CLAUDE.md" "${CODEX_HOME:-$HOME/.codex}/AGENTS.md" "$HOME/.config/opencode/AGENTS.md" && ANSWERS=j || { [ "${ANSWERS:-}" = j ] && ANSWERS=n; }
  [ -s "$HOME/.claude/settings.json" ] && { [ "$(jq -r '.enabledPlugins["cc-plugin-you-should-know@builtin"] // false' "$HOME/.claude/settings.json")" = true ] && TIPS=j || { [ "${TIPS:-}" = j ] && TIPS=n; }; }
  [ -s "$HOME/.claude/settings.json" ] && { jq -r '.statusLine.command // ""' "$HOME/.claude/settings.json" | grep -q usage-statusline.sh && USAGE=j || { [ "${USAGE:-}" = j ] && USAGE=n; }; }
fi
PREV_BROWSER=${BROWSER:-n}; PREV_FIREWALL=${FIREWALL:-n}; PREV_ANSWERS=${ANSWERS:-n}; PREV_USAGE=${USAGE:-n}; PREV_TIPS=${TIPS:-n}

printf '%sInstallationsassistent herdr-pocket%s\n' "$B" "$N"
[ -f "$CONF" ] && echo "Vorgaben aus dem letzten Lauf: $CONF"
[ $YES = 1 ] && [ ! -f "$CONF" ] && die "--yes braucht einen früheren Lauf mit gespeicherten Antworten"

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
case "$ACCESS" in
  lokal) HOST=127.0.0.1; ORIGIN="http://127.0.0.1:$PORT" ;;
  vpn)
    ask HOST "Adresse, an die die App bindet (VPN- oder LAN-Adresse dieses Rechners)" "$(hostname -I 2>/dev/null | awk '{print $1}')"
    ask ORIGIN "Adresse, die im Browser steht (z. B. http://$HOST:$PORT oder https://name.tailnet.ts.net)" "http://$HOST:$PORT"
    echo "   Anmeldung: passwort = eigenes Passwort plus Authenticator-App oder Passkey, keine = jeder im Netz kommt rein"
    # Frühere Installationen (gespeicherte Antworten ohne LOGIN) liefen ohne Anmeldung: so bleibt es, bis man es ändert
    [ -z "${LOGIN:-}" ] && { [ -f "$CONF" ] && LOGIN=keine || LOGIN=passwort; }
    choose LOGIN "Anmeldung" passwort keine ;;
  cloudflare)
    ask HOST "Adresse, an die die App bindet (cloudflared muss sie erreichen)" 127.0.0.1
    ask ORIGIN "Öffentliche Adresse, z. B. https://herdr.example.com" ""
    echo "   Anmeldung: passwort = eigenes Passwort plus Authenticator-App oder Passkey, access = Cloudflare Access (Zero Trust)"
    # Frühere Installationen mit Access behalten Access als Vorgabe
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
    echo "   Der Assistent installiert cloudflared damit als Dienst. Leer lassen, wenn der Tunnel schon läuft."
    secret CF_TUNNEL_NEW "Tunnel-Token"
    ;;
esac
[ "$ACCESS" = lokal ] && LOGIN=keine
if [ "$LOGIN" = passwort ]; then
  if [ -s "$STATE/auth.json" ]; then password APP_PW_NEW behalten; else password APP_PW_NEW; fi
fi

echo " Wählbare Bausteine"
if [ "$ARCH" = x86_64 ]; then yesno BROWSER "Browser für die Agents (Chrome im Docker-Container, im Tab Browser sichtbar)" n
else BROWSER=n; echo "  Browser für die Agents: auf $ARCH nicht verfügbar (Chrome gibt es für Linux nur auf x86_64)"; fi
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
# Hintergrund-KI (Optimierer, Zusammenfassung, Gespräch): ohne Claude und Codex braucht es eine OpenAI-kompatible API
if ! on AG_CLAUDE && ! on AG_CODEX; then
  echo "   Hintergrund-KI: ohne Claude und Codex über eine OpenAI-kompatible API (z. B. Ollama, LiteLLM, OpenAI). Leer = später in der App."
  ask AI_BASE "Adresse der API, z. B. http://127.0.0.1:11434/v1" "${AI_BASE:-}"
  [ -n "$AI_BASE" ] && ask AI_MODEL "Modell" "${AI_MODEL:-${LOCAL_MODEL:-}}"
  [ -n "$AI_BASE" ] && secret AI_KEY_NEW "API-Schlüssel (bei lokalen Diensten leer)"
fi
yesno GH "GitHub CLI für Pull Requests und CI" j
yesno SEARCH "Suche über alle Verläufe (ripgrep)" j
if [ "$ACCESS" != lokal ]; then
  yesno FIREWALL "Firewall: Port $PORT nur für bestimmte Absender öffnen" j
  on FIREWALL && ask FW_FROM "Erlaubte Absender (IPs oder Netze, mit Leerzeichen; bei Cloudflare die Adresse von cloudflared)" "${FW_FROM:-127.0.0.1}"
else FIREWALL=n; fi

# Antworten speichern (ohne Schlüssel)
{
  echo "# herdr-pocket install.sh: Antworten des Assistenten (bash install.sh liest sie als Vorgabe)"
  for v in AG_CLAUDE AG_CODEX AG_OPENCODE LOCAL_MODEL ACCESS LOGIN PROJECTS PORT HOST ORIGIN CF_TEAM CF_EMAIL BROWSER VOICE TELEGRAM MAIL ANSWERS TIPS AGENT_TIPS USAGE GH SEARCH FIREWALL FW_FROM AI_BASE AI_MODEL SMTP_HOST SMTP_PORT SMTP_FROM SMTP_USER; do
    printf '%s=%q\n' "$v" "${!v:-}"
  done
} | write_if_changed "$CONF" 600 && ok "Antworten gespeichert: $CONF" || true

# ---------- Grundlagen ----------
step "Grundlagen"
USER=${USER:-$(id -un)}
if [ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" != yes ]; then need_sudo; sudo loginctl enable-linger "$USER"; ok "Dienste laufen auch ohne Anmeldung (linger)"; else ok "linger an"; fi
# Ohne Anmeldesitzung (z. B. im CI) fehlen XDG_RUNTIME_DIR und der Bus des Benutzer-systemd: setzen und kurz warten
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
export DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-unix:path=$XDG_RUNTIME_DIR/bus}"
for _ in $(seq 1 20); do systemctl --user show-environment >/dev/null 2>&1 && break; sleep 0.5; done
systemctl --user show-environment >/dev/null 2>&1 || die "systemctl --user geht nicht (als Benutzer per SSH anmelden, nicht per su)"
PKGS=(git curl jq ca-certificates iproute2 unzip)

on SEARCH && PKGS+=(ripgrep)
on AG_CODEX && PKGS+=(bubblewrap)
on FIREWALL && PKGS+=(nftables)
apt_install "${PKGS[@]}"

if ! have bun; then curl -fsSL https://bun.sh/install | bash >/dev/null; export PATH="$HOME/.bun/bin:$PATH"; ok "Bun installiert"; else ok "Bun $(bun --version)"; fi
if on AG_CODEX || on AG_OPENCODE || on BROWSER; then
  if ! have npx; then
    [ -d "$HOME/.nvm" ] || curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash >/dev/null
    . "$HOME/.nvm/nvm.sh"; nvm install 22 >/dev/null; nvm alias default 22 >/dev/null; ok "Node $(node -v) über nvm"
  else ok "Node $(node -v)"; fi
fi

# ---------- herdr und Agents ----------
step "herdr und Agents"
have herdr || { curl -fsSL https://herdr.dev/install.sh | sh; hash -r; }
have herdr || die "herdr ließ sich nicht installieren"
ok "herdr $(herdr --version 2>/dev/null | head -1)"
NODE_BIN=""; have node && NODE_BIN="$(dirname "$(command -v node)")"
RUN_PATH="$HOME/.local/bin:$HOME/.bun/bin${NODE_BIN:+:$NODE_BIN}:/usr/local/bin:/usr/bin:/bin"
if [ ! -f "$UNIT_DIR/herdr.service" ]; then
  write_if_changed "$UNIT_DIR/herdr.service" 644 <<EOF || true
[Unit]
Description=herdr Server (persistente Agenten-Sitzungen)

[Service]
Type=simple
ExecStart=$(command -v herdr) server
ExecStop=$(command -v herdr) server stop
Restart=on-failure
RestartSec=5
Environment=PATH=$RUN_PATH

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload; ok "herdr.service angelegt"
else ok "herdr.service vorhanden, unverändert"; fi
systemctl --user enable --now herdr.service >/dev/null 2>&1 || warn "herdr.service startet nicht: journalctl --user -u herdr"

if on AG_CLAUDE; then
  have claude || { curl -fsSL https://claude.ai/install.sh | bash >/dev/null; hash -r; }
  have claude && ok "Claude Code $(claude --version 2>/dev/null | head -1)" || warn "Claude Code fehlt"
  herdr integration install claude >/dev/null 2>&1 && ok "herdr-Integration claude" || warn "herdr integration install claude ging nicht"
  [ -s "$HOME/.claude/.credentials.json" ] || [ -n "${ANTHROPIC_API_KEY:-}" ] || TODO+=("Claude anmelden: claude starten und /login (Claude-Abo) ausführen")
fi
if on AG_CODEX; then
  have codex || npm_g @openai/codex
  ok "Codex $(codex --version 2>/dev/null | head -1)"
  herdr integration install codex >/dev/null 2>&1 && ok "herdr-Integration codex" || warn "herdr integration install codex ging nicht"
  # Codex führt Befehle in einer Sandbox mit bubblewrap aus. Ubuntu ab 24.04 sperrt die dafür nötigen Namespaces per AppArmor
  # (kernel.apparmor_restrict_unprivileged_userns=1), dann scheitert jeder Befehl mit "bwrap: loopback: Failed RTM_NEWADDR".
  # Abhilfe wie bei Ubuntu üblich: eigenes AppArmor-Profil, das nur /usr/bin/bwrap Namespaces erlaubt. Der Schutz für alles andere bleibt.
  AA_PARSER=$(command -v apparmor_parser || ls /usr/sbin/apparmor_parser /sbin/apparmor_parser 2>/dev/null | head -1 || true)
  if [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = 1 ] && [ -x /usr/bin/bwrap ] && [ -n "$AA_PARSER" ]; then
    BWRAP_PROF='# herdr-pocket: Codex braucht für seine Sandbox Namespaces über bubblewrap
abi <abi/4.0>,
include <tunables/global>

profile bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,

  include if exists <local/bwrap>
}'
    if [ "$(cat /etc/apparmor.d/bwrap-userns 2>/dev/null)" != "$BWRAP_PROF" ]; then
      need_sudo
      printf '%s\n' "$BWRAP_PROF" | sudo tee /etc/apparmor.d/bwrap-userns >/dev/null
      sudo "$AA_PARSER" -r /etc/apparmor.d/bwrap-userns && ok "AppArmor-Profil für bubblewrap (Sandbox von Codex)" || warn "AppArmor-Profil für bubblewrap ließ sich nicht laden, Codex kann dann keine Befehle ausführen"
    else ok "AppArmor-Profil für bubblewrap vorhanden"; fi
  fi
  [ -s "$HOME/.codex/auth.json" ] || TODO+=("Codex anmelden: codex login")
fi
if on AG_OPENCODE; then
  have opencode || npm_g opencode-ai
  ok "opencode $(opencode --version 2>/dev/null | head -1)"
  herdr integration install opencode >/dev/null 2>&1 && ok "herdr-Integration opencode" || warn "herdr integration install opencode ging nicht"
  TODO+=("opencode mit dem lokalen Modell verbinden (~/.config/opencode/opencode.json, z. B. Ollama)")
fi

# app-dir-start (Hilfsfunktionen, von tests/install.test.sh per sed geladen)
app_dir_for_unit() { # app_dir_for_unit unit-datei : WorkingDirectory der Unit, %h als $HOME, leer ohne Datei
  local f=$1 d
  [ -f "$f" ] || return 0
  d=$(sed -n 's/^WorkingDirectory=//p' "$f" | head -1)
  printf '%s\n' "${d//%h/$HOME}"
}
migrate_workdir() { # migrate_workdir unit-datei neuer-ordner : nur die Zeile WorkingDirectory= ersetzen, alte Zeile auf stdout
  local f=$1 new=$2 old tmp
  old=$(grep -m1 '^WorkingDirectory=' "$f") || return 1
  tmp=$(mktemp "$f.XXXXXX") || return 1
  if awk -v n="WorkingDirectory=$new" 'BEGIN{d=0} /^WorkingDirectory=/ && !d {print n; d=1; next} {print}' "$f" > "$tmp"; then
    cat "$tmp" > "$f" || { rm -f "$tmp"; return 1; }
  else rm -f "$tmp"; return 1; fi
  rm -f "$tmp"
  printf '%s\n' "$old"
}
app_dir_problem() { # app_dir_problem ordner : Hinweis, wenn der Ordner ein Git-Worktree ist oder weitere Worktrees hat, sonst nichts
  local d=$1
  [ -e "$d/.git" ] || return 0
  if [ -f "$d/.git" ] || [ "$(git -C "$d" worktree list 2>/dev/null | wc -l)" -gt 1 ]; then
    printf '%s\n' "$d ist ein Git-Worktree oder hat weitere Worktrees. Bitte HERDR_POCKET_APP_DIR auf einen eigenen Ordner setzen (Vorgabe ~/herdr-pocket, nicht als Arbeitsordner nutzen) und install-legacy.sh erneut ausführen."
  fi
}
pr_test_problem() { # pr_test_problem zustandsordner : Hinweis, wenn gerade ein PR-Test läuft (Marker da), sonst nichts
  [ -f "$1/pr-test.json" ] || return 0
  printf '%s\n' "Ein PR-Test läuft. Erst in der App zurück zu Production, dann install-legacy.sh erneut ausführen."
}
# app-dir-end

# ---------- App ----------
step "App"
# Immer ein eigener Klon, nie der Ordner, aus dem das Skript gestartet wurde ($SRC): so kann PR testen
# den App-Ordner umstellen, ohne ein Arbeitsverzeichnis des Betreibers anzufassen.
APP="${HERDR_POCKET_APP_DIR:-$HOME/herdr-pocket}"
REPO="${HERDR_POCKET_REPO_URL:-$REPO}"   # Testhaken: die e2e-Tests klonen aus einem lokalen Repo statt von GitHub
# Im PR-Test steht der App-Ordner auf dem PR: nicht auf main umstellen, sonst passen Code, Marker und Wächter nicht mehr
PR_PROBLEM=$(pr_test_problem "$STATE"); [ -z "$PR_PROBLEM" ] || die "$PR_PROBLEM"
if [ -e "$APP/.git" ]; then
  APP_PROBLEM=$(app_dir_problem "$APP"); [ -z "$APP_PROBLEM" ] || die "$APP_PROBLEM"
  git -C "$APP" fetch -q --tags origin
  [ "$(git -C "$APP" rev-parse --abbrev-ref HEAD)" = main ] || git -C "$APP" checkout -q main
  git -C "$APP" merge -q --ff-only origin/main || warn "App-Ordner $APP ließ sich nicht auf origin/main vorspulen (lokale Änderungen?)"
else
  git clone -q "$REPO" "$APP"
fi
(cd "$APP" && bun install --frozen-lockfile >/dev/null) && ok "App in $APP, Pakete installiert"

PROJ_DIR=${PROJECTS/#\~/$HOME}
mkdir -p "$PROJ_DIR" && ok "Projektordner $PROJ_DIR"
ENV_LINES=("HOST=$HOST" "PORT=$PORT" "HERDR_APP_ORIGIN=$ORIGIN" "HERDR_APP_PROJECTS=$PROJ_DIR" "PATH=$RUN_PATH")
# Abweichender Zustandsordner: App und Wächter für PR-Tests müssen denselben Ordner sehen
[ -n "${HERDR_APP_STATE:-}" ] && ENV_LINES+=("HERDR_APP_STATE=$STATE")
case "$ACCESS:${LOGIN:-}" in
  lokal:*) ENV_LINES+=("HERDR_APP_DEV=1") ;;
  *:passwort)
    ENV_LINES+=("HERDR_APP_AUTH=local")
    if [ -n "${APP_PW_NEW:-}" ]; then
      printf '%s\n' "$APP_PW_NEW" | (cd "$APP" && HERDR_APP_STATE="$STATE" bun server/authcli.ts passwort >/dev/null) || die "Passwort ließ sich nicht setzen (mindestens 10 Zeichen)"
      ok "Passwort der App gesetzt"
    elif [ -s "$STATE/auth.json" ]; then ok "Passwort der App bleibt"
    else TODO+=("Passwort der App setzen: cd $APP && bun server/authcli.ts passwort"); fi
    TODO+=("In der App unter Einstellungen, Anmeldung eine Authenticator-App oder einen Passkey einrichten")
    ;;
  cloudflare:access)
    [ -n "$ORIGIN" ] && [ -n "$CF_TEAM" ] && [ -n "$CF_EMAIL" ] || die "Für Cloudflare fehlen Adresse, Team oder E-Mail"
    [ -n "${CF_AUD_NEW:-}" ] && printf '%s\n' "$CF_AUD_NEW" | write_if_changed "$STATE/cf-access-aud" 600 && ok "AUD-Tag gespeichert"
    [ -s "$STATE/cf-access-aud" ] || die "AUD-Tag fehlt (Cloudflare Zero Trust, Access, Anwendung, Application Audience Tag)"
    ENV_LINES+=("CF_ACCESS_TEAM_DOMAIN=$CF_TEAM" "CF_ACCESS_AUD_FILE=$STATE/cf-access-aud" "HERDR_APP_EMAIL=$CF_EMAIL")
    TODO+=("Cloudflare: Tunnel mit Ziel http://$HOST:$PORT und eine Access-Anwendung für $ORIGIN anlegen, die nur $CF_EMAIL zulässt")
    ;;
  *) ENV_LINES+=("HERDR_APP_AUTH=none"); warn "Ohne Anmeldung: jeder, der $ORIGIN erreicht, steuert deine Agents" ;;
esac

# Cloudflare-Tunnel: cloudflared als Systemdienst mit dem Token aus dem Dashboard
if [ "$ACCESS" = cloudflare ]; then
  if [ -n "${CF_TUNNEL_NEW:-}" ]; then
    case "$ARCH" in x86_64) cfa=amd64 ;; aarch64|arm64) cfa=arm64 ;; *) die "cloudflared gibt es für $ARCH nicht als fertiges Programm" ;; esac
    need_sudo
    if ! have cloudflared || ! cloudflared --version 2>/dev/null | grep -q "$CLOUDFLARED"; then
      curl -fsSL -o "$STATE/cloudflared.tmp" "https://github.com/cloudflare/cloudflared/releases/download/$CLOUDFLARED/cloudflared-linux-$cfa" || die "cloudflared ließ sich nicht laden"
      sudo install -m 755 "$STATE/cloudflared.tmp" /usr/local/bin/cloudflared && rm -f "$STATE/cloudflared.tmp"
      ok "cloudflared $CLOUDFLARED installiert"
    fi
    # Ein Token je Rechner: alten Dienst ersetzen
    sudo cloudflared service uninstall >/dev/null 2>&1 || true
    sudo cloudflared service install "$CF_TUNNEL_NEW" >/dev/null 2>&1 || die "cloudflared-Dienst ließ sich nicht einrichten (Token prüfen)"
    ok "Cloudflare-Tunnel läuft als Dienst cloudflared"
    TODO+=("Cloudflare: im Tunnel einen Public Hostname ${ORIGIN#https://} mit Ziel http://$HOST:$PORT anlegen")
  elif systemctl is-active -q cloudflared 2>/dev/null; then ok "cloudflared läuft schon"
  else TODO+=("Cloudflare: Tunnel anlegen (oder install.sh noch einmal mit Token) und einen Public Hostname ${ORIGIN#https://} mit Ziel http://$HOST:$PORT eintragen"); fi
fi

# ---------- Wählbare Bausteine ----------
step "Wählbare Bausteine"
md_block() { # md_block name quelle|"" [ziel] : markierten Block in eine Anweisungsdatei setzen oder entfernen
  local name=$1 src=$2 f="${3:-$HOME/.claude/CLAUDE.md}" s="<!-- herdr-pocket:$1:start -->" e="<!-- herdr-pocket:$1:end -->" tmp
  [ -z "$src" ] && ! grep -qsF "$s" "$f" && return 1   # nichts zu entfernen: Datei nicht anfassen
  # Block steht schon mit genau diesem Inhalt drin: nichts tun (sonst wandert er bei jedem Lauf ans Ende)
  if [ -n "$src" ] && [ -f "$f" ] && [ "$(awk -v s="$s" -v e="$e" '$0==e{skip=0} skip{print} $0==s{skip=1}' "$f")" = "$(cat "$src")" ]; then return 1; fi
  mkdir -p "$(dirname "$f")"; touch "$f"; tmp=$(mktemp)
  awk -v s="$s" -v e="$e" '$0==s{skip=1} !skip{print} $0==e{skip=0}' "$f" > "$tmp"
  sed -i -e :a -e '/^\n*$/{$d;N;ba' -e '}' "$tmp"   # Leerzeilen am Ende weg, sonst wachsen sie bei jedem Lauf
  if [ -n "$src" ]; then
    { [ -s "$tmp" ] && echo; echo "$s"; cat "$src"; echo "$e"; } >> "$tmp"
  fi
  if cmp -s "$tmp" "$f"; then rm -f "$tmp"; return 1; fi
  cp "$f" "$f.bak-herdr-pocket"; mv "$tmp" "$f"; return 0
}

# Globale Anweisungsdatei je Agent: dort stehen die Regeln für Antwortknöpfe und Browser
rule_file() { case $1 in claude) echo "$HOME/.claude/CLAUDE.md" ;; codex) echo "${CODEX_HOME:-$HOME/.codex}/AGENTS.md" ;; opencode) echo "$HOME/.config/opencode/AGENTS.md" ;; esac; }
agent_on() { case $1 in claude) on AG_CLAUDE ;; codex) on AG_CODEX ;; opencode) on AG_OPENCODE ;; esac; }
rules() { # rules name quelle|"" bedingung : Regel bei jedem gewählten Agent setzen, sonst entfernen
  local name=$1 src=$2 want=$3 a f
  for a in claude codex opencode; do
    f=$(rule_file $a)
    if [ "$want" = j ] && agent_on $a; then
      # von Hand eingetragene Antwortknöpfe-Regel (ohne Markierung) nicht doppeln
      if [ "$name" = antworten ] && [ -f "$f" ] && ! grep -q "herdr-pocket:antworten:start" "$f" && grep -q '```antworten' "$f"; then ok "$name-Regel steht schon von Hand in $f"; continue; fi
      md_block "$name" "$src" "$f" && ok "$name-Regel in $f" || ok "$name-Regel aktuell in $f"
    else
      md_block "$name" "" "$f" && ok "$name-Regel aus $f entfernt" || true
    fi
  done
}

# Antwortknöpfe
rules antworten "$APP/install/claude-md/antworten.md" "${ANSWERS:-n}"

# Abo-Anzeige
SL_CMD="sh $APP/bin/usage-statusline.sh"
SETTINGS="$HOME/.claude/settings.json"
if on USAGE; then
  mkdir -p "$HOME/.claude"; [ -s "$SETTINGS" ] || echo '{}' > "$SETTINGS"
  cur=$(jq -r '.statusLine.command // empty' "$SETTINGS")
  if [ "$cur" = "$SL_CMD" ]; then ok "Statuszeile aktuell"
  elif [ -n "$cur" ]; then warn "Es gibt schon eine Statuszeile ($cur), nicht überschrieben. Abo-Anzeige: $SL_CMD dort mit aufrufen."
  else cp "$SETTINGS" "$SETTINGS.bak-herdr-pocket"; jq --arg c "$SL_CMD" '.statusLine = {type: "command", command: $c}' "$SETTINGS.bak-herdr-pocket" > "$SETTINGS"; ok "Statuszeile eingetragen"; fi
elif [ "$PREV_USAGE" = j ] && [ -s "$SETTINGS" ] && [ "$(jq -r '.statusLine.command // empty' "$SETTINGS")" = "$SL_CMD" ]; then
  cp "$SETTINGS" "$SETTINGS.bak-herdr-pocket"; jq 'del(.statusLine)' "$SETTINGS.bak-herdr-pocket" > "$SETTINGS"; ok "Statuszeile entfernt"
fi

# Tipps in Claude Code (eingebautes Plugin "You should know")
TIPS_PLUGIN="cc-plugin-you-should-know@builtin"
if on AG_CLAUDE && { on TIPS || [ "${PREV_TIPS:-n}" = j ]; }; then
  mkdir -p "$HOME/.claude"; [ -s "$SETTINGS" ] || echo '{}' > "$SETTINGS"
  want=false; on TIPS && want=true
  if [ "$(jq -r --arg p "$TIPS_PLUGIN" '.enabledPlugins[$p] // false' "$SETTINGS")" = "$want" ]; then ok "Tipps-Plugin aktuell ($want)"
  else cp "$SETTINGS" "$SETTINGS.bak-herdr-pocket"; jq --arg p "$TIPS_PLUGIN" --argjson v "$want" '.enabledPlugins[$p] = $v' "$SETTINGS.bak-herdr-pocket" > "$SETTINGS"; ok "Tipps-Plugin: $want"; fi
fi

# GitHub CLI
if on GH; then
  if ! have gh; then
    if apt_ok; then
      need_sudo; sudo install -d -m 755 /etc/apt/keyrings
      curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg | sudo tee /etc/apt/keyrings/githubcli.gpg >/dev/null
      echo "deb [signed-by=/etc/apt/keyrings/githubcli.gpg] https://cli.github.com/packages stable main" | sudo tee /etc/apt/sources.list.d/github-cli.list >/dev/null
      apt_install gh
    elif [ -n "$PM" ]; then apt_install gh
    else warn "gh selbst installieren"; fi
  fi
  have gh && { gh auth status >/dev/null 2>&1 && ok "gh angemeldet" || TODO+=("GitHub anmelden: gh auth login"); }
fi

# Sprachnachrichten
if on VOICE; then
  [ -n "${GROQ_NEW:-}" ] && printf '%s\n' "$GROQ_NEW" | write_if_changed "$STATE/groq.key" 600 && ok "Groq-Key gespeichert"
  if [ -s "$STATE/groq.key" ]; then ENV_LINES+=("HERDR_APP_GROQ_KEY_FILE=$STATE/groq.key"); ok "Sprachnachrichten über Groq"
  else TODO+=("Groq-Key in der App eintragen: Einstellungen, Spracheingabe"); fi
fi

# Telegram
on TELEGRAM && { [ -s "$STATE/telegram.key" ] && ok "Telegram-Bot eingerichtet" || TODO+=("Telegram: Bot bei @BotFather anlegen, in die Gruppe aufnehmen, Token und Gruppen-ID in der App eintragen (Einstellungen, Telegram)"); }

# E-Mail: die App verschickt selbst per SMTP, unabhängig davon, welche KI den Auftrag ausführt
if on MAIL; then
  if [ -n "${SMTP_HOST:-}" ]; then
    case "${SMTP_PORT:-}" in ''|*[!0-9]*) die "SMTP-Port muss eine Zahl sein" ;; esac
    case "$SMTP_FROM" in *@*.*) ;; *) die "Absender-Adresse für E-Mail fehlt oder ist ungültig" ;; esac
    sec=starttls; [ "$SMTP_PORT" = 465 ] && sec=tls; [ "$SMTP_PORT" = 25 ] && sec=none
    jq -n --arg h "$SMTP_HOST" --argjson p "$SMTP_PORT" --arg s "$sec" --arg u "${SMTP_USER:-}" --arg f "$SMTP_FROM" '{host: $h, port: $p, security: $s, user: $u, from: $f}' \
      | write_if_changed "$STATE/smtp.json" 600 && ok "E-Mail: Versand über $SMTP_HOST:$SMTP_PORT als $SMTP_FROM" || true
    [ -n "${SMTP_PASS_NEW:-}" ] && { printf '%s' "$SMTP_PASS_NEW" | write_if_changed "$STATE/smtp-pass" 600 && ok "Mail-Passwort gespeichert" || true; }
    [ -n "${SMTP_USER:-}" ] && [ ! -s "$STATE/smtp-pass" ] && TODO+=("E-Mail: Passwort bzw. App-Passwort in der App eintragen (Einstellungen, E-Mail)")
  elif [ -s "$STATE/smtp.json" ]; then ok "E-Mail eingerichtet"
  else TODO+=("E-Mail: Mailserver in der App eintragen (Einstellungen, E-Mail), z. B. Gmail mit App-Passwort"); fi
fi

# Browser-MCP (Playwright über den DevTools-Port) für jeden gewählten Agent eintragen oder entfernen
MCP_PKG="@playwright/mcp@$PLAYWRIGHT_MCP"
MCP_ARGS=(-y "$MCP_PKG" --cdp-endpoint http://127.0.0.1:9222 --output-dir "$HOME/.cache/playwright-mcp")
toml_block() { # toml_block datei inhalt|"" : markierten Block in einer TOML-Datei setzen oder entfernen
  local f=$1 body=$2 s="# herdr-pocket:browser:start" e="# herdr-pocket:browser:end" tmp
  [ -z "$body" ] && ! grep -qsF "$s" "$f" && return 1
  if [ -n "$body" ] && [ -f "$f" ] && [ "$(awk -v s="$s" -v e="$e" '$0==e{skip=0} skip{print} $0==s{skip=1}' "$f")" = "$body" ]; then return 1; fi
  mkdir -p "$(dirname "$f")"; touch "$f"; tmp=$(mktemp)
  awk -v s="$s" -v e="$e" '$0==s{skip=1} !skip{print} $0==e{skip=0}' "$f" > "$tmp"
  sed -i -e :a -e '/^\n*$/{$d;N;ba' -e '}' "$tmp"
  [ -n "$body" ] && { [ -s "$tmp" ] && echo; echo "$s"; printf '%s\n' "$body"; echo "$e"; } >> "$tmp"
  if cmp -s "$tmp" "$f"; then rm -f "$tmp"; return 1; fi
  cp "$f" "$f.bak-herdr-pocket"; mv "$tmp" "$f"; return 0
}
mcp_browser() { # mcp_browser on|off
  local mode=$1 f
  # Claude Code
  if have claude; then
    if [ "$mode" = on ] && on AG_CLAUDE; then
      cur=$(claude mcp get browser 2>/dev/null || true)
      if printf '%s' "$cur" | grep -qF "$MCP_PKG"; then ok "Claude: MCP-Server browser aktuell"
      elif [ -n "$cur" ] && ! printf '%s' "$cur" | grep -qF "$HOME/.cache/playwright-mcp"; then warn "Claude: es gibt schon einen eigenen MCP-Server namens browser, nicht verändert"
      else
        claude mcp remove --scope user browser >/dev/null 2>&1 || true
        mkdir -p "$HOME/.cache/playwright-mcp"
        claude mcp add --scope user browser -- npx "${MCP_ARGS[@]}" >/dev/null && ok "Claude: MCP-Server browser eingetragen"
      fi
    # nur den eigenen Eintrag entfernen (Kennzeichen: unser Ausgabeordner), einen selbst eingerichteten nicht
    elif claude mcp get browser 2>/dev/null | grep -qF "$HOME/.cache/playwright-mcp"; then
      claude mcp remove --scope user browser >/dev/null 2>&1 && ok "Claude: MCP-Server browser entfernt" || true
    fi
  fi
  # Codex: ~/.codex/config.toml, Tabelle [mcp_servers.browser]
  f="${CODEX_HOME:-$HOME/.codex}/config.toml"
  if [ "$mode" = on ] && on AG_CODEX; then
    if [ -f "$f" ] && grep -q '^\[mcp_servers\.browser\]' "$f" && ! grep -q '# herdr-pocket:browser:start' "$f"; then warn "Codex: $f hat schon einen eigenen Eintrag [mcp_servers.browser], nicht verändert"
    else
      args=$(printf '"%s", ' "${MCP_ARGS[@]}"); args="[${args%, }]"
      toml_block "$f" "$(printf '[mcp_servers.browser]\ncommand = "npx"\nargs = %s' "$args")" && ok "Codex: MCP-Server browser eingetragen" || ok "Codex: MCP-Server browser aktuell"
    fi
  else toml_block "$f" "" && ok "Codex: MCP-Server browser entfernt" || true; fi
  # opencode: ~/.config/opencode/opencode.json, Eintrag mcp.browser
  f="$HOME/.config/opencode/opencode.json"
  if [ "$mode" = on ] && on AG_OPENCODE; then
    mkdir -p "$(dirname "$f")"; [ -s "$f" ] || echo '{"$schema": "https://opencode.ai/config.json"}' > "$f"
    if ! jq -e . "$f" >/dev/null 2>&1; then warn "opencode: $f ist kein reines JSON (Kommentare?), MCP-Server browser bitte von Hand eintragen"
    else
      new=$(jq --argjson c "$(printf '%s\n' npx "${MCP_ARGS[@]}" | jq -R . | jq -s .)" '.mcp.browser = {type: "local", command: $c, enabled: true}' "$f")
      if [ "$new" = "$(jq . "$f")" ]; then ok "opencode: MCP-Server browser aktuell"
      else cp "$f" "$f.bak-herdr-pocket"; printf '%s\n' "$new" > "$f"; ok "opencode: MCP-Server browser eingetragen"; fi
    fi
  elif [ -s "$f" ] && jq -e --arg o "$HOME/.cache/playwright-mcp" '.mcp.browser.command | index($o)' "$f" >/dev/null 2>&1; then
    cp "$f" "$f.bak-herdr-pocket"; jq 'del(.mcp.browser)' "$f.bak-herdr-pocket" > "$f"; ok "opencode: MCP-Server browser entfernt"
  fi
}

# Browser
if on BROWSER; then
  if ! have docker; then
    need_sudo; . /etc/os-release
    case $PM in
      apt-get) ;;
      dnf) curl -fsSL https://get.docker.com | sudo sh >/dev/null ;;
      pacman) apt_install docker docker-compose ;;
      zypper) apt_install docker docker-compose ;;
      *) die "Docker bitte selbst installieren" ;;
    esac
    [ "$PM" != apt-get ] && sudo systemctl enable --now docker >/dev/null 2>&1
  fi
  if ! have docker && apt_ok; then
    sudo install -d -m 755 /etc/apt/keyrings
    curl -fsSL "https://download.docker.com/linux/$ID/gpg" | sudo tee /etc/apt/keyrings/docker.asc >/dev/null
    echo "deb [signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$ID $VERSION_CODENAME stable" | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
    apt_install docker-ce docker-ce-cli containerd.io docker-compose-plugin
  fi
  if ! id -nG "$USER" | tr ' ' '\n' | grep -qx docker; then need_sudo; sudo usermod -aG docker "$USER"; TODO+=("Einmal neu anmelden oder den Rechner neu starten, damit die App Docker nutzen darf (Gruppe docker)"); fi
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
  write_if_changed "$BROWSER_DIR/compose.yaml" 644 <<EOF || true
services:
  browser:
    image: $BROWSER_IMAGE
    container_name: browser
    restart: unless-stopped
    environment:
      - PUID=$(id -u)
      - PGID=$(id -g)
      - TZ=$(timedatectl show -p Timezone --value 2>/dev/null || echo Europe/Berlin)
      - SELKIES_ALLOWED_ORIGINS=$ORIGIN
      - CHROME_CLI=--remote-debugging-port=9222 --user-data-dir=/config/cdp-profile
    volumes:
      - $BROWSER_DIR/config:/config
      - $BROWSER_DIR/config/.config/google-chrome:/config/cdp-profile
      - $BROWSER_DIR/custom-services:/custom-services.d:ro
    ports:
      - "127.0.0.1:7684:3000"
      - "127.0.0.1:9222:9223"
    shm_size: "1gb"
    mem_limit: 4g
    security_opt:
      - seccomp:unconfined
EOF
  # Zweiter Versuch nach kurzer Pause (Laden des Images bricht gelegentlich ab); bei Misserfolg den Grund zeigen
  need_sudo
  if cout=$(sudo docker compose -f "$BROWSER_DIR/compose.yaml" up -d 2>&1) || { sleep 5; cout=$(sudo docker compose -f "$BROWSER_DIR/compose.yaml" up -d 2>&1); }; then
    ok "Chrome-Container läuft (nur 127.0.0.1:7684 und :9222)"
  else
    warn "Chrome-Container startet nicht: sudo docker compose -f $BROWSER_DIR/compose.yaml up"
    printf '%s\n' "$cout" | tail -3 | sed 's/^/      /'
  fi
  mcp_browser on
  rules browser "$APP/install/claude-md/browser.md" j
  ENV_LINES+=("HERDR_APP_BROWSER_UPSTREAM=http://127.0.0.1:7684")
  TODO+=("Im Tab Browser der App einmal bei den Seiten anmelden, die die Agents nutzen sollen")
else
  # Abgewählt: alles entfernen, was davon im System steht (auch wenn die Antwortdatei es nicht mehr weiß)
  have docker && [ -f "$BROWSER_DIR/compose.yaml" ] && { need_sudo; sudo docker compose -f "$BROWSER_DIR/compose.yaml" down >/dev/null 2>&1 && ok "Chrome-Container gestoppt (Profil bleibt in $BROWSER_DIR)"; }
  mcp_browser off
  rules browser "" n
fi

# Firewall
FW_NFT=/etc/nftables.d/herdr-pocket.nft
NFT=$(PATH="$PATH:/usr/sbin:/sbin" command -v nft || echo /usr/sbin/nft)
if on FIREWALL; then
  need_sudo
  rules="table inet herdr_pocket {
	chain input {
		type filter hook input priority filter - 10; policy accept;
		iifname \"lo\" accept
		tcp dport $PORT ip saddr { $(echo "$FW_FROM" | xargs | sed 's/ /, /g') } accept
		tcp dport $PORT drop
	}
}"
  if [ "$(sudo cat "$FW_NFT" 2>/dev/null)" != "$rules" ]; then
    sudo install -d -m 755 /etc/nftables.d
    printf '%s\n' "$rules" | sudo tee "$FW_NFT" >/dev/null
    printf '[Unit]\nDescription=Firewall herdr-pocket (Port %s)\nAfter=network-pre.target\n\n[Service]\nType=oneshot\nRemainAfterExit=yes\nExecStartPre=-%s delete table inet herdr_pocket\nExecStart=%s -f %s\nExecStop=%s delete table inet herdr_pocket\n\n[Install]\nWantedBy=multi-user.target\n' "$PORT" "$NFT" "$NFT" "$FW_NFT" "$NFT" | sudo tee /etc/systemd/system/herdr-pocket-fw.service >/dev/null
    sudo systemctl daemon-reload; sudo systemctl enable herdr-pocket-fw.service >/dev/null 2>&1; sudo systemctl restart herdr-pocket-fw.service
    ok "Firewall: Port $PORT nur für $FW_FROM"
  else ok "Firewall aktuell"; fi
elif [ -f /etc/systemd/system/herdr-pocket-fw.service ] || [ "$PREV_FIREWALL" = j ]; then
  need_sudo; sudo systemctl disable --now herdr-pocket-fw.service >/dev/null 2>&1 || true
  sudo rm -f /etc/systemd/system/herdr-pocket-fw.service "$FW_NFT"; sudo systemctl daemon-reload; ok "Firewall entfernt"
fi

# ---------- Bausteine für die App, Dienst ----------
step "Dienst"
kinds=(); on AG_CLAUDE && kinds+=('"claude"'); on AG_CODEX && kinds+=('"codex"'); on AG_OPENCODE && kinds+=('"opencode"')
jb() { on "$1" && echo true || echo false; }
jq -n --argjson k "[$(IFS=,; echo "${kinds[*]}")]" --arg m "$LOCAL_MODEL" \
  --argjson tg "$(jb TELEGRAM)" --argjson mail "$(jb MAIL)" --argjson s "$(jb SEARCH)" --argjson gh "$(jb GH)" \
  --argjson br "$(jb BROWSER)" --argjson at "$(jb AGENT_TIPS)" \
  '{kinds: $k, localModel: $m, telegram: $tg, mail: $mail, search: $s, gh: $gh, browser: $br, agentTips: $at}' 2>/dev/null \
  | write_if_changed "$STATE/features.json" 600 && ok "Bausteine für die App: $STATE/features.json" || true
[ -s "$STATE/features.json" ] || die "features.json fehlt (jq installiert?)"
# Eigene API für die Hintergrund-KI: nur eintragen, wenn gefragt und beantwortet; was in der App gewählt ist, bleibt sonst
if [ -n "${AI_BASE:-}" ] && [ -n "${AI_MODEL:-}" ]; then
  case "$AI_BASE" in http://*|https://*) ;; *) die "Adresse der API muss mit http:// oder https:// beginnen" ;; esac
  jq -n --arg b "${AI_BASE%/}" --arg m "$AI_MODEL" '{provider: "openai", baseUrl: $b, model: $m}' \
    | write_if_changed "$STATE/ai.json" 600 && ok "Hintergrund-KI: $AI_MODEL über ${AI_BASE%/}" || true
fi
if [ -n "${AI_KEY_NEW:-}" ]; then
  printf '%s' "$AI_KEY_NEW" | write_if_changed "$STATE/ai-key" 600 && ok "Schlüssel der Hintergrund-KI gespeichert" || true
fi

# Bestehende Unit zeigt auf einen anderen Ordner: erst nur WorkingDirectory umstellen und prüfen
health_wait() { for _ in $(seq 1 20); do curl -fsS -m 2 "http://$HOST:$PORT/api/health" >/dev/null 2>&1 && return 0; sleep 1; done; return 1; }
MIGRATE_FAILED=
OLD_APP=$(app_dir_for_unit "$UNIT_DIR/$UNIT")
if [ -n "$OLD_APP" ] && [ "$OLD_APP" != "$APP" ]; then
  OLD_LINE=$(migrate_workdir "$UNIT_DIR/$UNIT" "$APP") || die "WorkingDirectory in $UNIT_DIR/$UNIT ließ sich nicht umstellen"
  systemctl --user daemon-reload; systemctl --user restart "$UNIT"
  if health_wait; then ok "Unit auf eigenen App-Ordner $APP umgestellt (vorher $OLD_APP)"
  else
    # alte Zeile genau so zurückschreiben, wie sie war
    f="$UNIT_DIR/$UNIT"; tmp=$(mktemp "$f.XXXXXX")
    awk -v o="$OLD_LINE" 'BEGIN{d=0} /^WorkingDirectory=/ && !d {print o; d=1; next} {print}' "$f" > "$tmp" && cat "$tmp" > "$f"; rm -f "$tmp"
    systemctl --user daemon-reload; systemctl --user restart "$UNIT"
    if health_wait; then warn "App antwortete nach der Umstellung auf $APP nicht, Unit zeigt wieder auf $OLD_APP (läuft dort). Protokoll: journalctl --user -u $UNIT -n 50"
    else warn "App antwortet weder mit $APP noch mit $OLD_APP, Unit zeigt wieder auf $OLD_APP. Protokoll: journalctl --user -u $UNIT -n 50"; fi
    MIGRATE_FAILED=1
  fi
fi
if [ -z "$MIGRATE_FAILED" ]; then
{
  echo "[Unit]"
  echo "Description=herdr-pocket (Web-App für herdr)"
  echo "After=herdr.service"
  echo
  echo "[Service]"
  echo "Type=simple"
  echo "WorkingDirectory=$APP"
  for e in "${ENV_LINES[@]}"; do echo "Environment=\"$e\""; done
  on FIREWALL && echo "ExecStartPre=/bin/sh -c 'test -f $FW_NFT'"
  echo "ExecStart=$(command -v bun) server/main.ts"
  echo "Restart=on-failure"
  echo "RestartSec=5"
  echo "OOMPolicy=continue"
  echo
  echo "[Install]"
  echo "WantedBy=default.target"
} | write_if_changed "$UNIT_DIR/$UNIT" 644 && { systemctl --user daemon-reload; ok "$UNIT geschrieben"; } || ok "$UNIT unverändert"
# Wächter für PR-Tests: ExecStartPre-Drop-in für die Unit und Timer, Skript außerhalb des App-Ordners
# Zweite Sicherung: oben bricht das Skript bei einem laufenden PR-Test schon ab. Taucht der Marker trotzdem auf
# (PR-Test während des Laufs gestartet), stammt $APP/bin/pr-guard-setup.sh womöglich aus dem PR und darf den Wächter nicht ersetzen
if [ -f "$STATE/pr-test.json" ]; then warn "PR-Test läuft, Wächter für PR-Tests bleibt wie er ist. Nach der Rückkehr zu Production install-legacy.sh erneut ausführen."
elif bash "$APP/bin/pr-guard-setup.sh" "$UNIT" "$STATE" "$(command -v bun)" >/dev/null 2>&1; then ok "Wächter für PR-Tests eingerichtet"
else warn "Wächter für PR-Tests ließ sich nicht einrichten (PR testen bleibt gesperrt): bash $APP/bin/pr-guard-setup.sh $UNIT $STATE $(command -v bun)"; fi
systemctl --user enable "$UNIT" >/dev/null 2>&1
systemctl --user restart "$UNIT"
if health_wait; then ok "App antwortet auf http://$HOST:$PORT/api/health"
else warn "App antwortet nicht. Protokoll: journalctl --user -u $UNIT -n 50"; fi
fi

# ---------- Zusammenfassung ----------
step "Fertig"
echo "   Aufrufen: $ORIGIN"
[ ${#NOTES[@]} -gt 0 ] && { echo; echo "   Hinweise:"; for n in "${NOTES[@]}"; do echo "   - $n"; done; }
if [ ${#TODO[@]} -gt 0 ]; then echo; echo "   Noch selbst zu tun:"; i=1; for t in "${TODO[@]}"; do echo "   $i. $t"; i=$((i+1)); done; fi
echo
echo "   Erneut ausführen, um Bausteine an- oder abzuwählen: bash $APP/install-legacy.sh"
