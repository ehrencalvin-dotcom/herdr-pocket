#!/usr/bin/env bash
# Tests für install.sh ohne Docker: die Hilfsfunktionen direkt (source), dazu ganze Läufe mit gefälschtem docker,
# systemctl, ss, curl und timedatectl, die nur protokollieren und feste Antworten geben.
set -uo pipefail
cd "$(dirname "$0")/.."
REPO=$PWD
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
FAIL=0
check() { local name=$1; shift; if "$@"; then echo "ok   $name"; else echo "FEHL $name"; FAIL=1; fi; }
not() { ! "$@"; }

# ---------- Hilfsfunktionen ----------
# shellcheck source=../install.sh
source "$REPO/install.sh"
set +e

# install.conf: Werte wie die Shell lesen, aber nie ausführen
cat > "$T/conf" <<'C'
# Kommentar
AG_CLAUDE=j
AG_CODEX=n
LOCAL_MODEL='Qwen 3.5 9B'
PROJECTS='~/src'
PORT=7683
ORIGIN=https://herdr.example.com
CF_EMAIL='a@example.com,b@example.com'
AI_MODEL='it'\''s'
SMTP_USER=Max\ Muster
HOST=$(touch /tmp/pocket-test-pwned)
BROWSER=`id`
SEARCH=vielleicht
ACCESS=root
PATH=/evil
UNBEKANNT=x
C
unset AG_CLAUDE AG_CODEX LOCAL_MODEL PROJECTS PORT ORIGIN CF_EMAIL AI_MODEL SMTP_USER HOST BROWSER SEARCH ACCESS
OLDPATH=$PATH; CONF_BAD=()
parse_conf "$T/conf"
check "conf: j/n" test "$AG_CLAUDE$AG_CODEX" = jn
check "conf: Leerzeichen in Anführungszeichen" test "$LOCAL_MODEL" = "Qwen 3.5 9B"
check "conf: Tilde bleibt wörtlich" test "$PROJECTS" = "~/src"
check "conf: Zahl" test "$PORT" = 7683
check "conf: Adresse" test "$ORIGIN" = https://herdr.example.com
check "conf: Liste mit Komma" test "$CF_EMAIL" = "a@example.com,b@example.com"
check "conf: Apostroph" test "$AI_MODEL" = "it's"
check "conf: Backslash-Escape" test "$SMTP_USER" = "Max Muster"
check "conf: Befehlsersetzung nicht ausgeführt" test ! -e /tmp/pocket-test-pwned
check "conf: Befehlsersetzung abgelehnt" test -z "${HOST:-}"
check "conf: Backticks abgelehnt" test -z "${BROWSER:-}"
check "conf: ungültiges j/n abgelehnt" test -z "${SEARCH:-}"
check "conf: ungültiger Zugang abgelehnt" test -z "${ACCESS:-}"
check "conf: unbekannte Schlüssel übergangen" test "$PATH" = "$OLDPATH"
check "conf: Ungültiges gemeldet" test "${CONF_BAD[*]}" = "HOST BROWSER SEARCH ACCESS"
for v in "" "~/src" "Qwen 3.5 9B" "it's" 'a"b$c`d\e' "http://127.0.0.1:11434/v1" "a@b.de,c@d.de"; do
  q=$(conf_quote "$v")
  check "conf_quote [$v] liest conf_unquote zurück" test "$(conf_unquote "$q")" = "$v"
  check "conf_quote [$v] liest die Shell gleich" bash -c 'eval "x=$1"; [ "$x" = "$2" ]' _ "$q" "$v"
done
check "conf_quote einfache Werte ohne Anführungszeichen" test "$(conf_quote n)$(conf_quote 7683)" = n7683
# docker/pocket-setup.sh liest install.conf mit derselben Liste
check "pocket-setup.sh hat dieselbe Schlüsselliste" grep -qxF "CONF_KEYS=\"$CONF_KEYS\"" "$REPO/docker/pocket-setup.sh"
check "pocket-setup.sh sourct install.conf nicht" not grep -qE '^[[:space:]]*\. "\$CONF"' "$REPO/docker/pocket-setup.sh"

# Zeitzone
mkdir -p "$T/bin" "$T/tz/usr/share/zoneinfo/Europe" "$T/tz/usr/share/zoneinfo/America/Argentina" "$T/tz/etc"
touch "$T/tz/usr/share/zoneinfo/Europe/Berlin" "$T/tz/usr/share/zoneinfo/America/Argentina/Cordoba" "$T/tz/usr/share/zoneinfo/UTC"
printf '#!/bin/sh\n[ -n "$FAKE_TZ" ] && echo "$FAKE_TZ" && exit 0\nexit 1\n' > "$T/bin/timedatectl"; chmod +x "$T/bin/timedatectl"
tz() { PATH="$T/bin:$PATH" FAKE_TZ="$1" TZ_ROOT="$T/tz" detect_tz; }
check "TZ aus timedatectl" test "$(tz Europe/Berlin)" = Europe/Berlin
check "TZ mit drei Teilen" test "$(tz America/Argentina/Cordoba)" = America/Argentina/Cordoba
echo "Europe/Berlin" > "$T/tz/etc/timezone"
check "TZ aus /etc/timezone, wenn timedatectl fehlt" test "$(tz "")" = Europe/Berlin
check "TZ aus /etc/timezone, wenn timedatectl Unsinn liefert" test "$(tz 'x;rm -rf /')" = Europe/Berlin
rm "$T/tz/etc/timezone"; ln -s ../usr/share/zoneinfo/Europe/Berlin "$T/tz/etc/localtime"
check "TZ aus dem Link /etc/localtime" test "$(tz "")" = Europe/Berlin
rm "$T/tz/etc/localtime"
check "TZ sonst UTC" test "$(tz "")" = UTC
check "TZ, die es nicht gibt: UTC" test "$(tz Mars/Olympus)" = UTC
check "POCKET_TZ geht vor (Host in UTC)" test "$(POCKET_TZ=Europe/Berlin tz UTC)" = Europe/Berlin
check "POCKET_TZ ungültig: Zeitzone des Hosts" test "$(POCKET_TZ='x;y' tz America/Argentina/Cordoba)" = America/Argentina/Cordoba

# Port belegt: ss, sonst /proc/net/tcp
printf '#!/bin/sh\necho "State Recv-Q Send-Q Local Address:Port Peer Address:Port"\n[ -n "$FAKE_BUSY" ] && case "$*" in *":$FAKE_BUSY"*) echo "LISTEN 0 4096 127.0.0.1:$FAKE_BUSY 0.0.0.0:*" ;; esac\n' > "$T/bin/ss"; chmod +x "$T/bin/ss"
check "ss: belegter Port" env PATH="$T/bin:$PATH" FAKE_BUSY=7683 bash -c "source '$REPO/install.sh'; port_busy 7683"
check "ss: freier Port (Kopfzeile zählt nicht)" env PATH="$T/bin:$PATH" FAKE_BUSY=7683 bash -c "source '$REPO/install.sh'; ! port_busy 7684"
mkdir -p "$T/noss" "$T/proc"
for c in awk grep tail printf; do ln -sf "$(command -v $c)" "$T/noss/$c"; done
printf '  sl  local_address rem_address   st\n   0: 0100007F:1E07 00000000:0000 0A 00000000\n   1: 0100007F:2400 0100007F:9999 01 00000000\n' > "$T/proc/tcp"
pb() { PATH="$T/noss" PROC_NET="$T/proc" "$BASH" -c "source '$REPO/install.sh'; port_busy $1"; }
check "/proc/net/tcp: lauschender Port" pb 7687
check "/proc/net/tcp: nur verbundener Port gilt nicht" not pb 9216
check "/proc/net/tcp: freier Port" not pb 7683

# Adressen und JSON
for h in 127.0.0.1 192.168.1.20 herdr.lan my-host; do check "HOST gültig [$h]" valid_host "$h"; done
for h in ::1 '' 256.1.1.1 'a b' 'x;y' http://x; do check "HOST ungültig [$h]" not valid_host "$h"; done
for o in https://herdr.example.com http://10.0.0.2:7683; do check "ORIGIN gültig [$o]" valid_origin "$o"; done
for o in '' herdr.example.com https://x/pfad 'https://a b' ftp://x; do check "ORIGIN ungültig [$o]" not valid_origin "$o"; done
ORIGIN=https://herdr.example.com
for o in '' https://preview.example.com; do check "Vorschau-Adresse gültig [$o]" valid_preview "$o"; done
for o in https://herdr.example.com https://x/pfad herdr; do check "Vorschau-Adresse ungültig [$o]" not valid_preview "$o"; done
check "json_str escapt" test "$(json_str 'a"b\c')" = '"a\"b\\c"'
check "json_str lehnt Steuerzeichen ab" not json_str $'a\nb'
check "Port gültig" valid_port 7683
check "Port ungültig" not valid_port 70000

# ---------- Ganze Läufe mit Fälschungen ----------
H="$T/home/u"; S="$H/.config/herdr-app"; D="$S/docker"
mkdir -p "$H" "$T/fbin"
python3 -c "import socket,sys; socket.socket(socket.AF_UNIX).bind(sys.argv[1])" "$T/docker.sock"
cat > "$T/fbin/docker" <<'X'
#!/usr/bin/env bash
echo "$*" >> "$FAKE_LOG"
a="$*"
case "$a" in
  "version -f"*) echo 27.5.1; exit 0 ;;
  version) echo "Client: Docker Engine"; exit 0 ;;
  "info -f {{.SecurityOptions}}") echo "[name=seccomp]"; exit 0 ;;
  info*|"compose version"*) exit 0 ;;
  "image inspect -f {{.Id}} "*) echo "sha256:${FAKE_NEW_ID:-neu000000000}"; exit 0 ;;
  "run --rm --pull never --network none --entrypoint tar "*) tar -cf - -C "$FAKE_REPO/docker" compose.yaml compose.dev.yaml compose.docker.yaml ctl.sh; exit 0 ;;
  "run --rm -i --pull never --network none --entrypoint jq "*) shift 10; exec /usr/bin/jq "$@" ;;
  "ps --filter name=^browser$"*) [ -n "${FAKE_LEGACY_BROWSER:-}" ] && echo "$FAKE_LEGACY_BROWSER"; exit 0 ;;
  "inspect -f {{.Image}} "*) echo "sha256:${FAKE_RUN_ID:-neu000000000}"; exit 0 ;;
  "inspect -f {{.State.Status}} "*) echo running; exit 0 ;;
  "inspect -f {{range .Config.Env}}"*) echo "PATH=/x"; echo "HERDR_POCKET_COMMIT=abc123"; exit 0 ;;
  "image ls"*) exit 0 ;;
esac
case "$a" in
  *" ps -q --status running herdr") [ -n "${FAKE_HERDR_UP:-}" ] && echo cid-herdr; exit 0 ;;
  *" ps -q --status running "*) exit 0 ;;
  *" ps -a -q "*) echo "cid-${a##* }"; exit 0 ;;
  *" config --services") printf 'herdr\napp\nctl\n'; exit 0 ;;
  *" up -d"*) [ -n "${FAKE_UP_FAIL:-}" ] && { echo "Error response from daemon: Ports are not available: 7683" >&2; exit 1; }; exit 0 ;;
esac
exit 0
X
printf '#!/bin/sh\necho "{\\"ok\\":true,\\"herdr\\":true,\\"commit\\":\\"${FAKE_COMMIT:-abc123}\\"}"\n' > "$T/fbin/curl"
cat > "$T/fbin/systemctl" <<'X'
#!/bin/sh
echo "systemctl $*" >> "$FAKE_LOG"
case "$*" in
  "--user disable --now"*) exit 0 ;;
  "--user is-active --quiet "*|"--user is-enabled --quiet "*) for u in $FAKE_UNITS; do [ "$u" = "${*##* }" ] && exit 0; done; exit 1 ;;
  "is-active --quiet cloudflared.service") [ -n "${FAKE_CF:-}" ] && exit 0; exit 1 ;;
esac
exit 1
X
cp "$T/bin/timedatectl" "$T/bin/ss" "$T/fbin/"
chmod +x "$T/fbin/"*
write_conf() {
  mkdir -p "$S"
  cat > "$S/install.conf" <<C
AG_CLAUDE=j
AG_CODEX=n
AG_OPENCODE=n
ACCESS=lokal
LOGIN=keine
PROJECTS='~/src'
PORT=7683
BROWSER=n
MAIL=n
ANSWERS=j
GH=j
SEARCH=j
C
}
inst() { # inst [optionen]: install.sh mit Fälschungen, Ausgabe in $T/out, Protokoll in $T/log
  : > "$T/log"
  env PATH="$T/fbin:$PATH" FAKE_LOG="$T/log" FAKE_REPO="$REPO" FAKE_TZ=Europe/Berlin DOCKER_HOST="unix://$T/docker.sock" \
    POCKET_HOME="$H" POCKET_PROJECT=testpocket POCKET_IMAGE=example.test/herdr-pocket POCKET_TAG=sha-abc123 \
    bash "$REPO/install.sh" "$@" > "$T/out" 2>&1
}
out() { grep -qF -- "$1" "$T/out" || { echo "     '$1' fehlt in der Ausgabe:"; tail -5 "$T/out" | sed 's/^/     | /'; return 1; }; }
logged() { grep -qF -- "$1" "$T/log"; }

write_conf; inst --yes; c=$?
check "Lauf endet mit 0" test $c = 0
check "Lauf: Compose-Dateien aus dem Image" out "compose.yaml aktualisiert (aus dem Image)"
check "Lauf: ctl.sh aus dem Image" cmp -s "$D/ctl.sh" "$REPO/docker/ctl.sh"
check "Lauf: TZ des Hosts in .env" grep -qx 'TZ=Europe/Berlin' "$D/.env"
POCKET_TZ=America/Argentina/Cordoba inst --yes
check "POCKET_TZ: in .env" grep -qx 'TZ=America/Argentina/Cordoba' "$D/.env"
check "POCKET_TZ: gemerkt" grep -qx 'ZONE=America/Argentina/Cordoba' "$S/install.conf"
inst --yes
check "gemerkte Zeitzone gilt beim nächsten Lauf" grep -qx 'TZ=America/Argentina/Cordoba' "$D/.env"
inst --doctor
check "Diagnose: gemerkte Zeitzone ist kein Problem" not out "Container America/Argentina/Cordoba, Host"
check "Diagnose: zeigt die Zeitzone" out "America/Argentina/Cordoba"
sed -i 's/^ZONE=.*/ZONE=/' "$S/install.conf"; inst --yes
check "ohne gemerkte Zeitzone wieder die des Hosts" grep -qx 'TZ=Europe/Berlin' "$D/.env"
check "Lauf: Socket aus DOCKER_HOST" grep -qx "DOCKER_SOCK=$T/docker.sock" "$D/.env"
check "Lauf: install.conf ohne Shell-Code lesbar" grep -qx "PROJECTS='~/src'" "$S/install.conf"
check "Lauf: up gestartet" logged "up -d --remove-orphans"
check "Lauf: App gesund erkannt" out "App antwortet"
check "Lauf: keine Reste temporärer Dateien" not bash -c "ls -a '$S' '$D' | grep -q 'pocket-tmp\|^\.files\.'"

# Zweiter Lauf mit laufendem herdr und gleichem Image: herdr bleibt, die Sitzungen laufen weiter
FAKE_HERDR_UP=1 inst --yes
check "gleiches Image: herdr nicht neu angelegt" logged "up -d --no-recreate herdr"
check "gleiches Image: übrige Dienste ohne herdr" logged "up -d --no-deps --remove-orphans app ctl"
check "gleiches Image: kein volles up" not logged "up -d --remove-orphans"
FAKE_HERDR_UP=1 FAKE_RUN_ID=alt000000000 inst --yes
check "neues Image mit --yes: Hinweis vor dem Neustart" out "herdr startet neu, laufende Agents werden dabei beendet"
check "neues Image: volles up" logged "up -d --remove-orphans"
check "neues Image: voriges als previous getaggt" logged "tag sha256:alt000000000 example.test/herdr-pocket:previous"

# Eine alte App auf dem Port antwortet ohne den Commit des neuen Images: nicht als gesund melden
FAKE_COMMIT=alt inst --yes
check "fremde App auf dem Port gilt nicht als gesund" out "App antwortet nicht"

# Zweiter Lauf, während einer läuft: bricht mit klarer Meldung ab, ohne etwas anzufassen
if command -v flock >/dev/null; then
  mkdir -p "$D"; exec 8>"$D/install.lock"; flock 8
  inst --uninstall --yes; c=$?
  check "Doppellauf: Deinstallieren wartet auch" test $c != 0
  inst --yes; c=$?
  check "Doppellauf: Abbruch" test $c != 0
  check "Doppellauf: Meldung" out "Es läuft schon eine Installation"
  exec 8>&-
  inst --yes; c=$?
  check "nach dem anderen Lauf: geht wieder" test $c = 0
fi

# Fehler von up werden gezeigt
FAKE_UP_FAIL=1 inst --yes; c=$?
check "up scheitert: Abbruch" test $c != 0
check "up scheitert: Meldung von Docker sichtbar" out "Ports are not available"

# Belegter Port vor dem Start
FAKE_BUSY=7683 inst --yes; c=$?
check "belegter Port: Abbruch" test $c != 0
check "belegter Port: Meldung" out "Port 7683 ist schon belegt"
check "belegter Port: kein up" not logged "up -d"

# Alte Installation (systemd): ohne --migrate Abbruch vor jedem Container, mit --migrate abschalten
FAKE_UNITS="herdr.service herdr-pocket.service" inst --yes; c=$?
check "alte Dienste: Abbruch" test $c != 0
check "alte Dienste: Hinweis auf --migrate" out "--migrate"
check "alte Dienste: nichts angehalten" not logged "disable --now"
check "alte Dienste: kein Container gestartet" not logged "up -d"
check "alte Dienste: kein Setup-Container" not logged "run --rm --no-deps"
POCKET_IGNORE_LEGACY=1 FAKE_UNITS="herdr.service herdr-pocket.service" inst --yes; c=$?
check "zweite Installation neben der alten: kein Abbruch" test $c = 0
check "zweite Installation: alte Dienste bleiben" not logged "disable --now"
FAKE_UNITS="herdr.service herdr-pocket.service" inst --yes --migrate; c=$?
check "--migrate endet mit 0" test $c = 0
check "--migrate schaltet die alten Dienste ab" logged "systemctl --user disable --now herdr-pocket.service herdr.service"
FAKE_LEGACY_BROWSER="$H/.local/share/herdr-pocket/browser" inst --yes; c=$?
check "alter Container browser: Abbruch" test $c != 0
FAKE_LEGACY_BROWSER="$H/.local/share/herdr-pocket/browser" inst --yes --migrate
check "--migrate entfernt den alten Container browser" logged "rm -f browser"
FAKE_LEGACY_BROWSER="/anderswo" inst --yes; c=$?
check "fremder Container namens browser stört nicht" test $c = 0
printf 'x' > "$D/cloudflared.token"; sed -i 's/^ACCESS=.*/ACCESS=cloudflare/; s/^LOGIN=.*/LOGIN=passwort/' "$S/install.conf"
echo "ORIGIN=https://herdr.example.com" >> "$S/install.conf"; echo "HOST=127.0.0.1" >> "$S/install.conf"
FAKE_CF=1 inst --yes; c=$?
check "cloudflared als Systemdienst und Token: Abbruch" test $c != 0
check "cloudflared: Hinweis" out "cloudflared service uninstall"
inst --yes; c=$?
check "eigener Tunnel-Container: Lauf endet mit 0" test $c = 0
check "eigener Tunnel-Container: App glaubt cf-connecting-ip" grep -qx 'HERDR_APP_TRUST_CF_IP=1' "$D/app.env"
check "ohne Vorschau-Adresse: keine eigene Vorschau" not grep -q 'HERDR_APP_PREVIEW_ORIGIN' "$D/app.env"
echo "PREVIEW=https://preview.example.com" >> "$S/install.conf"
inst --yes; c=$?
check "Vorschau-Adresse: Lauf endet mit 0" test $c = 0
check "Vorschau-Adresse an die App" grep -qx 'HERDR_APP_PREVIEW_ORIGIN=https://preview.example.com' "$D/app.env"
check "Vorschau-Adresse: Hinweis auf den Hostnamen im Tunnel" out "preview.example.com"
sed -i 's|^PREVIEW=.*|PREVIEW=https://herdr.example.com|' "$S/install.conf"
inst --yes; c=$?
check "Vorschau-Adresse gleich der App: Abbruch" test $c != 0
sed -i '/^PREVIEW=/d' "$S/install.conf"
rm -f "$D/cloudflared.token"; write_conf
inst --yes
check "ohne eigenen Tunnel: App glaubt cf-connecting-ip nicht" not grep -q 'HERDR_APP_TRUST_CF_IP' "$D/app.env"

# Ungültige Werte mit --yes: klarer Abbruch statt einer App, die in Schleife neu startet
sed -i 's/^ACCESS=.*/ACCESS=vpn/' "$S/install.conf"; echo "HOST=::1" >> "$S/install.conf"; echo "ORIGIN=herdr.example.com" >> "$S/install.conf"
inst --yes; c=$?
check "ungültige Adresse: Abbruch" test $c != 0
check "ungültige Adresse: Meldung" out "Keine gültige IPv4-Adresse"
write_conf; sed -i "s#^PROJECTS=.*#PROJECTS=/srv/projekte#" "$S/install.conf"
inst --yes; c=$?
check "Projektordner außerhalb des Heimatordners: Abbruch" test $c != 0
write_conf

# Schalter der App (features.json) gelten auch ohne jq auf dem Host: jq aus dem Image
echo '{"kinds":["claude","codex"],"localModel":"","telegram":true,"mail":false,"search":false,"gh":true,"browser":false,"agentTips":false}' > "$S/features.json"
printf '#!/bin/sh\nexit 127\n' > "$T/fbin/jq"; chmod +x "$T/fbin/jq"
inst --yes
check "ohne jq: jq im Image genutzt" logged "--entrypoint jq"
check "ohne jq: Codex aus der App übernommen" grep -qx 'AG_CODEX=j' "$S/install.conf"
check "ohne jq: Suche aus der App übernommen" grep -qx 'SEARCH=n' "$S/install.conf"
rm -f "$T/fbin/jq" "$S/features.json"; write_conf

# smtp.json und ai.json: gültiges JSON, auch mit Sonderzeichen
write_conf; cat >> "$S/install.conf" <<'C'
MAIL=j
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_FROM=a@example.com
SMTP_USER='a"b'
AG_CLAUDE=n
AG_OPENCODE=j
AI_BASE=http://127.0.0.1:11434/v1
AI_MODEL='qwen "3"'
C
inst --yes
jqok() { jq -e "$1" "$2" >/dev/null; }
check "smtp.json ist gültiges JSON" jqok '.user == "a\"b" and .port == 587 and .security == "starttls"' "$S/smtp.json"
check "ai.json ist gültiges JSON" jqok '.model == "qwen \"3\""' "$S/ai.json"
write_conf

# --doctor ändert nichts, --uninstall braucht ein Ja
inst --doctor
check "--doctor: Zusammenfassung" out "Diagnose herdr-pocket"
check "--doctor: kein up, kein rm" not bash -c "grep -qE 'up -d|rm |down' '$T/log'"
inst --uninstall --yes; c=$?
check "--uninstall: compose down" logged "down --remove-orphans"
check "--uninstall: Daten bleiben" test -f "$S/install.conf"
inst --uninstall --purge --yes
check "--uninstall --purge löscht die Daten" test ! -e "$S"

# Ohne Terminal und ohne --yes: klarer Abbruch statt Endlosschleife
write_conf
if command -v setsid >/dev/null; then
  : > "$T/log"
  env PATH="$T/fbin:$PATH" FAKE_LOG="$T/log" FAKE_REPO="$REPO" DOCKER_HOST="unix://$T/docker.sock" POCKET_HOME="$H" \
    timeout 20 setsid -w bash "$REPO/install.sh" < /dev/null > "$T/out" 2>&1; c=$?
  check "ohne Terminal: Abbruch statt Schleife" test $c = 1
  check "ohne Terminal: Meldung" out "Kein Terminal"
fi

# ---------- install-legacy.sh: App-Ordner der Units ----------
eval "$(sed -n '/^# app-dir-start/,/^# app-dir-end/p' "$REPO/install-legacy.sh")"
export -f migrate_workdir
UT="$T/unit"
printf '%s\n' '[Unit]' 'After=herdr.service' '[Service]' 'WorkingDirectory=%h/src/x' 'Environment="A=1"' 'Environment="B=2"' \
  "ExecStartPre=/bin/sh -c 'test -f /x'" 'ExecStart=/bin/true' '[Install]' 'WantedBy=default.target' > "$UT"
cp "$UT" "$UT.vorher"
check "app_dir_for_unit: %h wird zu HOME" test "$(app_dir_for_unit "$UT")" = "$HOME/src/x"
check "app_dir_for_unit: fehlende Datei gibt nichts" test -z "$(app_dir_for_unit "$T/gibt-es-nicht")"
OLDLINE=$(migrate_workdir "$UT" "$HOME/herdr-pocket")
check "migrate_workdir: alte Zeile auf stdout" test "$OLDLINE" = "WorkingDirectory=%h/src/x"
check "migrate_workdir: neue Zeile" grep -qxF "WorkingDirectory=$HOME/herdr-pocket" "$UT"
check "migrate_workdir: nur diese Zeile geändert" test -z "$(diff <(grep -v '^WorkingDirectory=' "$UT.vorher") <(grep -v '^WorkingDirectory=' "$UT"))"
check "migrate_workdir: Zeilenzahl gleich" test "$(wc -l < "$UT")" = "$(wc -l < "$UT.vorher")"
check "app_dir_for_unit nach Umstellung" test "$(app_dir_for_unit "$UT")" = "$HOME/herdr-pocket"

check "migrate_workdir: ohne WorkingDirectory-Zeile Fehler, Datei unverändert" bash -c '
  printf "[Service]\nExecStart=/bin/true\n" > "$1/nowd"; cp "$1/nowd" "$1/nowd.vorher"
  ! migrate_workdir "$1/nowd" /x >/dev/null && cmp -s "$1/nowd" "$1/nowd.vorher"' _ "$T"
# Worktree-Sperre
G="$T/git"; mkdir -p "$G"
git init -q -b main "$G/plain" && git -C "$G/plain" -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m i
git clone -q "$G/plain" "$G/main" && git -C "$G/main" -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m j
check "app_dir_problem: normaler Klon ok" test -z "$(app_dir_problem "$G/main")"
check "app_dir_problem: Ordner ohne Git ok" test -z "$(app_dir_problem "$G/gibt-es-nicht")"
git -C "$G/main" worktree add -q -b zweig "$G/linked"
check "app_dir_problem: Hauptordner mit Worktree abgelehnt" test -n "$(app_dir_problem "$G/main")"
check "app_dir_problem: verknüpfter Worktree abgelehnt" test -n "$(app_dir_problem "$G/linked")"
# Laufender PR-Test: install-legacy.sh bricht vor dem App-Ordner ab
PS="$T/prstate"; mkdir -p "$PS"
check "pr_test_problem: ohne Marker nichts" test -z "$(pr_test_problem "$PS")"
: > "$PS/pr-test.json"
check "pr_test_problem: mit Marker Abbruchgrund" test "$(pr_test_problem "$PS")" = "Ein PR-Test läuft. Erst in der App zurück zu Production, dann install-legacy.sh erneut ausführen."
pp=$(grep -n '^PR_PROBLEM=' "$REPO/install-legacy.sh" | cut -d: -f1); pf=$(grep -nF 'git -C "$APP" fetch' "$REPO/install-legacy.sh" | cut -d: -f1)
check "install-legacy.sh: Abbruch vor dem Umstellen des App-Ordners" test -n "$pp" -a -n "$pf" -a "${pp:-0}" -lt "${pf:-0}"

exit $FAIL
