import { test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { paneAgentPids } from "../server/actions.ts";

// Nachgebautes /proc: pid, ppid, comm, Kommandozeile, Pane
function fakeProc(list: [number, number, string, string[], string | null][]) {
  const root = mkdtempSync(join(tmpdir(), "proc-"));
  for (const [pid, ppid, comm, argv, pane] of list) {
    const d = join(root, String(pid)); mkdirSync(d);
    writeFileSync(join(d, "comm"), comm + "\n");
    writeFileSync(join(d, "cmdline"), argv.join("\0") + "\0");
    writeFileSync(join(d, "environ"), ["PATH=/bin", ...(pane ? ["HERDR_PANE_ID=" + pane] : [])].join("\0") + "\0");
    writeFileSync(join(d, "stat"), `${pid} (${comm}) S ${ppid} ${pid} ${pid} 0`);
  }
  mkdirSync(join(root, "self"));
  return root;
}

test("Claude: oberste Instanz samt Kindern, Shell und andere Panes bleiben", () => {
  const root = fakeProc([
    [1, 0, "herdr", ["herdr"], null],
    [10, 1, "bash", ["bash"], "w1:p1"],
    [11, 10, "claude", ["claude", "--resume", "x"], "w1:p1"],
    [12, 11, "claude", ["claude"], "w1:p1"],
    [13, 11, "node", ["node", "mcp.js"], "w1:p1"],
    [20, 1, "bash", ["bash"], "w1:p2"],
    [21, 20, "claude", ["claude"], "w1:p2"],
  ]);
  expect(paneAgentPids("w1:p1", "claude", root).sort()).toEqual([11, 12, 13]);
});

test("Codex als Node-Skript mit nativem Kind: wird gefunden, Hintergrundjob der Shell nicht", () => {
  const root = fakeProc([
    [10, 1, "zsh", ["zsh"], "w1:p1"],
    [11, 10, "node", ["node", "/home/u/.bun/bin/codex", "resume", "s"], "w1:p1"],
    [12, 11, "codex", ["/x/codex-x86_64", "resume"], "w1:p1"],
    [14, 10, "node", ["node", "vite"], "w1:p1"],
  ]);
  expect(paneAgentPids("w1:p1", "codex", root).sort()).toEqual([11, 12]);
});

test("opencode direkt als Binary", () => {
  const root = fakeProc([
    [10, 1, "bash", ["bash"], "w1:p1"],
    [11, 10, ".opencode", ["/home/u/.opencode/bin/opencode", "--session", "s"], "w1:p1"],
  ]);
  expect(paneAgentPids("w1:p1", "opencode", root)).toEqual([11]);
});
