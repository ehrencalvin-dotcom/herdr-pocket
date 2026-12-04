#!/usr/bin/env bash
# Einstieg des Images. Läuft als root, legt den Benutzer mit UID, GID und Heimatordner des Hosts an,
# prüft, dass der Heimatordner eingehängt ist und ihm gehört, und wechselt dann auf diesen Benutzer.
# Rollen: herdr (Sitzungsserver), app (Webserver), setup (Einrichtung), shell (Befehl als Benutzer)
set -euo pipefail
die() { echo "herdr-pocket: $*" >&2; exit 2; }

ROLE=${1:-app}; [ $# -gt 0 ] && shift
[ -n "${POCKET_HOME:-}" ] || die "POCKET_HOME fehlt (Pfad des Heimatordners auf dem Host)"
[ -n "${POCKET_UID:-}" ] && [ -n "${POCKET_GID:-}" ] || die "POCKET_UID und POCKET_GID fehlen"
case "$POCKET_UID$POCKET_GID" in *[!0-9]*) die "POCKET_UID und POCKET_GID müssen Zahlen sein" ;; esac
[ "$POCKET_UID" != 0 ] || die "nicht als root starten: POCKET_UID ist 0"
case "$POCKET_HOME" in /*) ;; *) die "POCKET_HOME muss ein absoluter Pfad sein" ;; esac
[ -d "$POCKET_HOME" ] || die "Heimatordner $POCKET_HOME ist nicht eingehängt (Volume ${POCKET_HOME}:${POCKET_HOME})"
owner=$(stat -c %u "$POCKET_HOME")
[ "$owner" = "$POCKET_UID" ] || die "Heimatordner $POCKET_HOME gehört nicht UID $POCKET_UID (sondern $owner)"

if [ "$(id -u)" = 0 ]; then
  getent group "$POCKET_GID" >/dev/null || groupadd -o -g "$POCKET_GID" pocket
  if ! getent passwd "$POCKET_UID" >/dev/null; then
    useradd -o -u "$POCKET_UID" -g "$POCKET_GID" -d "$POCKET_HOME" -M -s /bin/bash pocket
  fi
  # Gruppe des Docker-Sockets, falls eingehängt (nur mit compose.docker.yaml)
  if [ -S /var/run/docker.sock ]; then
    dg=$(stat -c %g /var/run/docker.sock); getent group "$dg" >/dev/null || groupadd -o -g "$dg" docker-host
    usermod -aG "$(getent group "$dg" | cut -d: -f1)" "$(getent passwd "$POCKET_UID" | cut -d: -f1)"
  fi
  NAME=$(getent passwd "$POCKET_UID" | cut -d: -f1)
  export HOME="$POCKET_HOME" USER="$NAME" LOGNAME="$NAME" SHELL=/bin/bash
  # Werkzeuge aus dem Image zuerst, Claude Code aus dem Heimatordner
  export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$HOME/.local/bin"
  exec setpriv --reuid "$POCKET_UID" --regid "$POCKET_GID" --init-groups -- "$0" "$ROLE" "$@"
fi

APP=${POCKET_APP_DIR:-/opt/herdr-pocket}
case "$ROLE" in
  shell) exec bash "$@" ;;
  setup) exec /usr/local/bin/pocket-setup "$@" ;;
  herdr)
    [ -x /usr/local/bin/pocket-setup ] && { /usr/local/bin/pocket-setup || echo "herdr-pocket: Einrichtung mit Warnungen" >&2; }
    exec herdr server ;;
  app) cd "$APP"; exec bun server/main.ts ;;
  *) die "unbekannte Rolle $ROLE (herdr, app, setup, shell)" ;;
esac
