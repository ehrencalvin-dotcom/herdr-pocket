#!/usr/bin/env bash
# Paketschicht von install.sh auf einer Distribution prüfen (läuft im CI als root in einem Container dieser Distribution)
set -euo pipefail
cd "$(dirname "$0")/../.."
R=; N=; Y=; NOTES=()
ok() { echo "ok: $*"; }
warn() { echo "warn: $*"; }
die() { echo "Fehler: $*"; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }
need_sudo() { :; }
sudo() { env "$@"; }   # im Container ist man root; env versteht VAR=wert vor dem Befehl
eval "$(sed -n '/^# Paketverwaltung:/,/^write_if_changed()/p' install-legacy.sh | sed '$d')"
[ -n "$PM" ] || die "keine Paketverwaltung erkannt"
echo "Paketverwaltung: $PM"
apt_install git curl jq ca-certificates iproute2 unzip ripgrep nftables gh
apt_install git curl jq   # zweiter Aufruf: nichts zu tun
for c in git curl jq ip unzip rg nft gh; do have "$c" || PATH="$PATH:/usr/sbin:/sbin" have "$c" || die "$c fehlt"; echo "da: $c"; done
echo "Paketschicht ok auf $PM"
