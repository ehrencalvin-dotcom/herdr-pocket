#!/usr/bin/env bun
// MCP-Server "herdr" für die Agents (stdio, JSON-RPC 2.0 zeilenweise): schickt dem Nutzer eine Push-Mitteilung aufs Handy
// und zeigt, was die anderen Agents gerade tun. Spricht mit der App auf diesem Rechner über /api/agent/* mit dem Token aus
// agent-token im Zustandsordner. Adresse: HERDR_APP_URL (Vorgabe http://127.0.0.1:7683), Zustand: HERDR_APP_STATE.
import { readFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";

const VERSION = "1";
const URL_BASE = (process.env.HERDR_APP_URL || "http://127.0.0.1:" + (process.env.PORT || "7683")).replace(/\/+$/, "");
const STATE = process.env.HERDR_APP_STATE || join(homedir(), ".config", "herdr-app");

function token(): string {
  try { return readFileSync(join(STATE, "agent-token"), "utf8").trim(); } catch { return ""; }
}

async function api(method: string, path: string, body?: unknown): Promise<any> {
  const r = await fetch(URL_BASE + path, {
    method, signal: AbortSignal.timeout(10_000),
    headers: { "x-herdr-agent-token": token(), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "HTTP " + r.status);
  return j;
}

export const TOOLS = [
  {
    name: "notify_user",
    description: "Send a push notification to the user's phone. Use it sparingly: when a long task is finished, when you are blocked and need a decision, or when something important happened. Keep the message short (max 300 characters).",
    inputSchema: { type: "object", properties: { message: { type: "string", description: "What the user should know, one or two sentences" }, title: { type: "string", description: "Optional short title, defaults to the project name" } }, required: ["message"] },
  },
  {
    name: "list_agents",
    description: "List the coding agents running on this server with project, folder, kind and status (working, blocked = waiting for the user, done, idle).",
    inputSchema: { type: "object", properties: {} },
  },
];

export async function callTool(name: string, args: any): Promise<{ content: { type: "text"; text: string }[]; isError?: boolean }> {
  try {
    if (name === "notify_user") {
      const r = await api("POST", "/api/agent/notify", { message: String(args?.message || ""), title: args?.title ? String(args.title) : undefined, cwd: process.cwd() });
      return { content: [{ type: "text", text: r.devices ? `Sent to ${r.devices} device(s).` : "No device has push notifications turned on, the message only appears in the app's activity list." }] };
    }
    if (name === "list_agents") {
      const r = await api("GET", "/api/agent/agents");
      const lines = (r.agents || []).map((a: any) => `${a.project} (${a.kind}, ${a.status}) in ${a.cwd}`);
      return { content: [{ type: "text", text: lines.length ? lines.join("\n") : "No agents running." }] };
    }
    return { content: [{ type: "text", text: "Unknown tool " + name }], isError: true };
  } catch (e: any) {
    return { content: [{ type: "text", text: "herdr app not reachable: " + (e?.message || e) }], isError: true };
  }
}

export async function handle(msg: any): Promise<any | null> {
  const { id, method, params } = msg || {};
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result });
  if (method === "initialize") return ok({ protocolVersion: params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "herdr", version: VERSION } });
  if (method === "ping") return ok({});
  if (method === "tools/list") return ok({ tools: TOOLS });
  if (method === "tools/call") return ok(await callTool(params?.name, params?.arguments));
  if (id === undefined || id === null) return null; // Benachrichtigung, keine Antwort
  return { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } };
}

if (import.meta.main) {
  let buf = "";
  const dec = new TextDecoder();
  for await (const chunk of Bun.stdin.stream()) {
    buf += dec.decode(chunk, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      let msg: any;
      try { msg = JSON.parse(line); } catch { process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n"); continue; }
      const res = await handle(msg);
      if (res) process.stdout.write(JSON.stringify(res) + "\n");
    }
  }
}
