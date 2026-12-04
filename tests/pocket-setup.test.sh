#!/usr/bin/env bash
# Einzelne Funktionen aus docker/pocket-setup.sh ohne Container: hier claude_mcp_add mit einer claude-Attrappe.
set -uo pipefail
cd "$(dirname "$0")/.."
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
FAIL=0
check() { local name=$1; shift; if "$@"; then echo "ok   $name"; else echo "FEHL $name"; FAIL=1; fi; }
mkdir -p "$T/bin"
# Attrappe: FAKE_MODE=flaky: erstes add schreibt den Eintrag, meldet aber Fehler, das zweite meldet "already exists"
#           FAKE_MODE=broken: add scheitert immer, nichts wird eingetragen
cat > "$T/bin/claude" <<'C'
#!/bin/bash
case "$1 $2" in
  "mcp add")
    [ "$FAKE_MODE" = broken ] && { echo "kaputt" >&2; exit 1; }
    if [ -f "$FAKE_STATE" ]; then echo "MCP server already exists" >&2; exit 1; fi
    touch "$FAKE_STATE"; exit 1 ;;
  "mcp get") [ -f "$FAKE_STATE" ] && { echo "Command: bun"; exit 0; }; exit 1 ;;
esac
exit 1
C
chmod +x "$T/bin/claude"
eval "$(sed -n '/^claude_mcp_add() {/,/^}/p' docker/pocket-setup.sh)"
sleep() { :; }
export PATH="$T/bin:$PATH"
export FAKE_STATE="$T/state" FAKE_MODE=flaky
check "claude_mcp_add: Eintrag trotz Fehlercode da, keine falsche Warnung" claude_mcp_add --scope user herdr -- bun x
rm -f "$FAKE_STATE"; export FAKE_MODE=broken
if claude_mcp_add --scope user herdr -- bun x 2>/dev/null; then echo "FEHL claude_mcp_add: Fehler verschluckt"; FAIL=1; else echo "ok   claude_mcp_add: Fehler bleibt Fehler"; fi
exit $FAIL
