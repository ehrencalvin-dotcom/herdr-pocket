#!/bin/sh
# Codex im Container: bubblewrap braucht Namespaces, die der Host (AppArmor-Sperre bei Ubuntu ab 24.04) dem
# Container nicht gibt. Die Grenze ist hier der Container selbst, darum läuft Codex ohne eigene Sandbox.
# POCKET_CODEX_SANDBOX=bwrap nutzt wieder die Sandbox von Codex (nur, wenn der Host Namespaces erlaubt).
if [ "${POCKET_CODEX_SANDBOX:-container}" = bwrap ]; then exec /usr/local/bin/codex.real "$@"; fi
exec /usr/local/bin/codex.real -c 'sandbox_mode="danger-full-access"' "$@"
