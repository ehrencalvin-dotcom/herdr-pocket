import { test, expect } from "bun:test";
import { isLongRequest, IDLE_TIMEOUT } from "../server/longreq.ts";

test("lange Anfragen bekommen kein Zeitlimit für Stille", () => {
  for (const p of ["/api/optimize", "/api/jobs/optimize", "/api/jobs/abc/run", "/api/brief/summarize", "/api/settings/ai/test", "/api/update/check", "/api/update/apply",
    "/api/report", "/api/transcribe", "/api/settings/browser/restart", "/api/agents/restart-all", "/api/agents", "/api/search", "/api/costs", "/api/talk/w1%3Ap1",
    "/api/sessions/abc-1/resume", "/api/sleeping/abc-1/wake", "/api/agents/w1:p1/config", "/api/agents/w1:p1/restart", "/api/agents/w1:p1/sleep",
    "/api/agents/w1:p1/end", "/api/agents/w1:p1/git/push", "/preview/5173/", "/browser", "/browser/json"])
    expect(isLongRequest(p)).toBe(true);
});

test("normale Anfragen behalten das Zeitlimit", () => {
  for (const p of ["/", "/api/state", "/api/agents/w1:p1/feed", "/api/agents/w1:p1/prompt", "/app.js", "/api/jobs", "/browserx"])
    expect(isLongRequest(p)).toBe(false);
  expect(IDLE_TIMEOUT).toBe(255);
});
