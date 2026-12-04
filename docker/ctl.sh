#!/bin/sh
# Steuerdienst: der einzige Dienst mit dem Docker-Socket. Er führt nur feste Befehle aus, die die App
# (oder ein Agent) als Datei $CTL_DIR/request.json ablegt:
#   {"id":"<hex>","cmd":"restart-app"|"restart-herdr"|"restart-browser"|"browser-on"|"browser-off"|"update-app","tag":"sha-<hex>"|"latest"}
# Ergebnis in $CTL_DIR/result.json: {"id":"…","ok":true|false,"msg":"…","at":<ms>}. Lebenszeichen: $CTL_DIR/alive.
# Fortschritt von browser-on und browser-off: $CTL_DIR/browser.log ("phase pull|start|stop", dazu die Ausgabe von docker pull).
# update-app merkt sich vorher die Image-ID der laufenden App (Tag <image>:previous), wartet nach dem Start bis zu
# CTL_HEALTH_WAIT Sekunden (120) auf den Healthcheck und geht sonst auf diese ID zurück. Danach übernimmt es Compose-Dateien
# und ctl.sh aus dem neuen Image und löscht alte Images (behalten: neu, vorig, das von herdr).
# Aufruf: ctl.sh (Schleife) oder ctl.sh --once (ein Durchlauf, für Tests)
set -u
CTL_DIR=${CTL_DIR:-/ctl}
POCKET_DIR=${POCKET_DIR:?POCKET_DIR fehlt}
P=${COMPOSE_PROJECT_NAME:-herdr-pocket}
REQ="$CTL_DIR/request.json"
NL='
'
CR=$(printf '\r')
ENVF="$POCKET_DIR/.env"
dc() { docker compose -p "$P" --project-directory "$POCKET_DIR" --env-file "$ENVF" "$@"; }   # Dateien aus COMPOSE_FILE in .env

result() { # id ok msg
  tmp="$CTL_DIR/.result.$$"
  printf '{"id":"%s","ok":%s,"msg":"%s","at":%s}\n' "$1" "$2" "$3" "$(date +%s)000" > "$tmp" && chmod 600 "$tmp" && mv -f "$tmp" "$CTL_DIR/result.json"
}

handle() {
  [ -e "$REQ" ] || [ -L "$REQ" ] || return 0
  if [ -L "$REQ" ] || [ ! -f "$REQ" ]; then rm -f "$REQ"; result "" false "Ungültiger Auftrag"; return 0; fi
  size=$(wc -c < "$REQ")
  if [ "$size" -gt 1024 ]; then rm -f "$REQ"; result "" false "Ungültiger Auftrag"; return 0; fi
  body=$(cat "$REQ"); rm -f "$REQ"
  # Eine Zeile, sonst nichts: grep, cut und sed arbeiten zeilenweise und ließen weitere Zeilen durch
  case "$body" in *"$NL"*|*"$CR"*) result "" false "Ungültiger Auftrag"; return 0 ;; esac
  # Genau diese Form, sonst nichts: keine weiteren Felder, keine Sonderzeichen
  if ! printf '%s' "$body" | grep -Eqx '\{"id":"[0-9a-f-]{8,64}","cmd":"(restart-app|restart-herdr|restart-browser|browser-on|browser-off|update-app)"(,"tag":"[^"]{0,80}")?\}'; then
    id=$(printf '%s' "$body" | grep -Eo '"id":"[0-9a-f-]{8,64}"' | head -1 | cut -d'"' -f4)
    result "$id" false "Ungültiger Auftrag"; return 0
  fi
  id=$(printf '%s' "$body" | cut -d'"' -f4)
  cmd=$(printf '%s' "$body" | cut -d'"' -f8)
  tag=$(printf '%s' "$body" | sed -n 's/.*"tag":"\([^"]*\)".*/\1/p')
  # Dieselbe Sperre wie install.sh: läuft gerade eine Installation, nichts anfassen (beide schreiben .env und starten neu)
  if command -v flock >/dev/null 2>&1 && exec 9>>"$POCKET_DIR/install.lock"; then
    if ! flock -n 9; then exec 9>&-; result "$id" false "Gerade läuft eine Installation oder ein Update, bitte später erneut versuchen"; return 0; fi
  fi
  run_cmd
  exec 9>&- 2>/dev/null
}

run_cmd() {
  case "$cmd" in
    restart-app)
      # Die App wartet auf das Ergebnis und ist nach dem Neustart weg: Ergebnis vorher schreiben
      result "$id" true "App startet neu"
      dc restart app >/dev/null 2>&1 || echo "ctl: Neustart der App ging nicht" >&2 ;;
    restart-browser)
      if dc restart browser >/dev/null 2>&1; then result "$id" true "Browser neu gestartet"; else result "$id" false "Neustart des Browsers ging nicht"; fi ;;
    browser-on)
      # Chrome gibt es für Linux nur auf x86_64; das Image steht fest in .env (install.sh), nie aus dem Auftrag
      case "$(uname -m)" in x86_64|amd64) ;; *) result "$id" false "Chrome gibt es für Linux nur auf x86_64"; return 0 ;; esac
      img=$(sed -n 's/^BROWSER_IMAGE=//p' "$ENVF" | head -1)
      if ! printf '%s' "$img" | grep -Eqx '[a-z0-9][a-z0-9./_-]*(:[A-Za-z0-9._-]+)?'; then result "$id" false "Kein gültiges Browser-Image in .env, install.sh erneut ausführen"; return 0; fi
      old=$(sed -n 's/^COMPOSE_PROFILES=//p' "$ENVF" | head -1)
      log="$CTL_DIR/browser.log"; echo "phase pull" > "$log"; chmod 600 "$log"
      if ! docker pull "$img" >> "$log" 2>&1; then result "$id" false "Chrome ließ sich nicht herunterladen"; return 0; fi
      echo "phase start" >> "$log"
      set_env COMPOSE_PROFILES "$(profiles_with "$old" browser)" || { result "$id" false "Einstellung ließ sich nicht speichern"; return 0; }
      if ! dc --profile browser up -d --no-deps browser >> "$log" 2>&1; then set_env COMPOSE_PROFILES "$old"; result "$id" false "Chrome ließ sich nicht starten"; return 0; fi
      result "$id" true "Browser läuft" ;;
    browser-off)
      # Nur der Container geht; Image und Profil (Anmeldungen) bleiben für ein späteres Einschalten
      old=$(sed -n 's/^COMPOSE_PROFILES=//p' "$ENVF" | head -1)
      echo "phase stop" > "$CTL_DIR/browser.log"
      if ! dc --profile browser rm -sf browser >/dev/null 2>&1; then result "$id" false "Chrome ließ sich nicht anhalten"; return 0; fi
      set_env COMPOSE_PROFILES "$(profiles_with "$old" "")" || { result "$id" false "Einstellung ließ sich nicht speichern"; return 0; }
      result "$id" true "Browser ist aus" ;;
    restart-herdr)
      if [ -e "$CTL_DIR/busy" ]; then result "$id" false "Ein Agent arbeitet noch"; return 0; fi
      result "$id" true "Agents starten neu"
      # neu anlegen (nicht restart), damit herdr den Tag aus .env bekommt; danach die App, die am Prozessraum von herdr hängt
      dc up -d --no-deps --force-recreate herdr >/dev/null 2>&1 || echo "ctl: Neustart von herdr ging nicht" >&2
      dc up -d --no-deps --force-recreate app >/dev/null 2>&1 || echo "ctl: Neustart der App ging nicht" >&2 ;;
    update-app)
      if ! printf '%s' "$tag" | grep -Eqx 'sha-[0-9a-f]{7,40}|latest'; then result "$id" false "Ungültiger Tag"; return 0; fi
      img=$(sed -n 's/^POCKET_IMAGE=//p' "$ENVF" | head -1)
      if ! printf '%s' "$img" | grep -Eqx '[a-z0-9][a-z0-9./:_-]*'; then result "$id" false "Kein gültiges Image in .env, install.sh erneut ausführen"; return 0; fi
      old=$(sed -n 's/^POCKET_TAG=//p' "$ENVF" | head -1)
      # Rückweg über die Image-ID, nicht den Tag: bei latest zeigt der alte Tag nach dem Pull schon aufs neue Image
      prev=$(ctr_image app)
      [ -n "$prev" ] && docker tag "$prev" "$img:previous" >/dev/null 2>&1
      set_tag "$tag" || { result "$id" false "Update auf $tag ging nicht, alter Stand bleibt"; return 0; }
      if ! dc pull app >/dev/null 2>&1; then set_tag "$old"; result "$id" false "Update auf $tag ging nicht, alter Stand bleibt"; return 0; fi
      result "$id" true "Aktualisiert auf $tag, die App startet neu"
      # --no-deps: sonst legt Compose auch herdr mit dem neuen Image an und beendet alle Sitzungen
      if dc up -d --no-deps app >/dev/null 2>&1 && wait_app; then
        refresh_files "$img:$tag"
        prune_images "$img" "$prev"
      else
        echo "ctl: Start mit $tag ging nicht, zurück auf den vorigen Stand" >&2
        [ -n "$prev" ] && [ -n "$old" ] && docker tag "$prev" "$img:$old" >/dev/null 2>&1
        set_tag "$old"
        dc up -d --no-deps app >/dev/null 2>&1 || echo "ctl: Start mit dem vorigen Stand ging auch nicht" >&2
        result "$id" false "Die App startete mit $tag nicht, zurück auf den vorigen Stand"
      fi ;;
  esac
}

set_env() { # set_env NAME wert: eine Zeile in .env setzen (Werte ohne / und &, geprüft von den Aufrufern)
  tmp="$ENVF.tmp.$$"
  if grep -q "^$1=" "$ENVF"; then sed "s/^$1=.*/$1=$2/" "$ENVF" > "$tmp"
  else { cat "$ENVF"; echo "$1=$2"; } > "$tmp"; fi
  # nie eine kaputte .env einsetzen
  if [ -s "$tmp" ] && grep -qx "$1=$2" "$tmp"; then chmod 600 "$tmp"; mv -f "$tmp" "$ENVF"; else rm -f "$tmp"; return 1; fi
}
set_tag() { set_env POCKET_TAG "$1"; }
ctr_image() { # ID des Images, mit dem der Container des Dienstes läuft
  c=$(dc ps -q "$1" 2>/dev/null | head -1)
  [ -n "$c" ] && docker inspect -f '{{.Image}}' "$c" 2>/dev/null
}
wait_app() { # wartet, bis die neue App gesund ist; Fehler: unhealthy, Neustart in Schleife oder nicht laufend bis zum Ende
  w=${CTL_HEALTH_WAIT:-120}; t=0
  while [ "$t" -lt "$w" ]; do
    c=$(dc ps -q app 2>/dev/null | head -1)
    st=$(docker inspect -f '{{.State.Status}} {{.RestartCount}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$c" 2>/dev/null)
    case "$st" in
      "running "*" healthy") return 0 ;;
      *unhealthy) return 1 ;;
      "running 0 "*|"running 0") ;;
      *) [ "$t" -ge 10 ] && return 1 ;;
    esac
    sleep 1; t=$((t + 1))
  done
  # Zeit um, Healthcheck noch nicht entschieden: läuft der Container ohne Neustarts, gilt er als gut
  case "$st" in "running 0"*) return 0 ;; esac
  return 1
}
refresh_files() { # Compose-Dateien und ctl.sh aus dem neuen Image übernehmen (gilt beim nächsten Anlegen bzw. Neustart von ctl)
  t="$POCKET_DIR/.files.$$"; rm -rf "$t"; mkdir "$t" || return 0
  if docker run --rm --network none --entrypoint tar "$1" -C /opt/herdr-pocket/docker -cf - compose.yaml compose.dev.yaml compose.docker.yaml ctl.sh 2>/dev/null \
    | tar -xf - -C "$t" 2>/dev/null && [ -s "$t/compose.yaml" ] && [ -s "$t/ctl.sh" ]; then
    for f in compose.yaml compose.dev.yaml compose.docker.yaml ctl.sh; do
      if [ -s "$t/$f" ] && ! cmp -s "$t/$f" "$POCKET_DIR/$f"; then chmod 644 "$t/$f" && mv -f "$t/$f" "$POCKET_DIR/$f"; fi
    done
  fi
  rm -rf "$t"
}
prune_images() { # prune_images image vorige-id: löscht alte Images, behält das neue, das vorige und das von herdr
  keep=" "
  for k in "$2" "$(ctr_image app)" "$(ctr_image herdr)"; do
    k=${k#sha256:}; [ -n "$k" ] && keep="$keep$(printf '%.12s' "$k") "
  done
  [ "$keep" = " " ] && return 0
  docker image ls --format '{{.Repository}}:{{.Tag}} {{.ID}}' "$1" 2>/dev/null | while read -r ref iid; do
    iid=${iid#sha256:}
    case "$keep" in *" $(printf '%.12s' "$iid") "*) continue ;; esac
    case "$ref" in *:"<none>") ref=$iid ;; esac
    docker image rm "$ref" >/dev/null 2>&1 || true
  done
}
profiles_with() { # profiles_with "a,b" browser|"": Liste ohne browser, bei Bedarf mit browser am Ende
  out=""
  for x in $(printf '%s' "$1" | tr ',' ' '); do
    case "$x" in browser|*[!a-z0-9_-]*) ;; *) out="${out:+$out,}$x" ;; esac
  done
  [ -n "$2" ] && out="${out:+$out,}$2"
  printf '%s' "$out"
}

mkdir -p "$CTL_DIR"
if [ "${1:-}" = --once ]; then touch "$CTL_DIR/alive"; handle; exit 0; fi
# SIGTERM (docker compose stop): den laufenden Auftrag zu Ende bringen, dann aufhören
STOP=0
trap 'STOP=1' TERM INT
n=0
while [ "$STOP" = 0 ]; do
  [ $((n % 5)) = 0 ] && touch "$CTL_DIR/alive"
  handle
  n=$((n + 1)); [ "$STOP" = 0 ] && sleep 2
done
