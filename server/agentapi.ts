// Schnittstelle für die Agents selbst (MCP-Server bin/herdr-mcp.ts): Push an den Nutzer schicken, Agents auflisten.
// Nur von diesem Rechner (Loopback, ohne Cloudflare-Kopfzeilen) und mit dem Token aus agent-token (0600, nur der Nutzer liest ihn).
import { readFileSync, writeFileSync, chmodSync, renameSync } from "fs";
import { join } from "path";
import { randomBytes, timingSafeEqual } from "crypto";

export const AGENT_TOKEN_FILE = "agent-token";

export function ensureAgentToken(dir: string): string {
  const p = join(dir, AGENT_TOKEN_FILE);
  try { const t = readFileSync(p, "utf8").trim(); if (/^[\w-]{40,}$/.test(t)) return t; } catch {}
  const t = randomBytes(32).toString("base64url");
  writeFileSync(p + ".tmp", t + "\n", { mode: 0o600 }); chmodSync(p + ".tmp", 0o600); renameSync(p + ".tmp", p);
  return t;
}

const LOOPBACK = /^(127\.|::1$|::ffff:127\.)/;
// ownIps: Adresse, auf der die App lauscht (HOST); Verbindungen von dort kommen vom selben Rechner
export function agentAuthOk(req: Request, token: string, socketIp: string | undefined, ownIps: string[] = []): boolean {
  const ip = (socketIp || "").replace(/^::ffff:(?=\d)/, "");
  if (!ip || !(LOOPBACK.test(ip) || ownIps.includes(ip))) return false;
  if (req.headers.has("cf-connecting-ip") || req.headers.has("cf-access-jwt-assertion")) return false;
  const got = Buffer.from(req.headers.get("x-herdr-agent-token") || ""), want = Buffer.from(token);
  return got.length === want.length && timingSafeEqual(got, want);
}

export class NotifyLimit {
  private at: number[] = [];
  constructor(private max: number, private windowMs: number, private now = () => Date.now()) {}
  take(): boolean {
    const t = this.now(); this.at = this.at.filter(x => t - x < this.windowMs);
    if (this.at.length >= this.max) return false;
    this.at.push(t); return true;
  }
}
