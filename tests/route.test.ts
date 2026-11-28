import { test, expect } from "bun:test";
import { matchRoute } from "../server/route.ts";

test("matchRoute: optionale Gruppe ohne Treffer bleibt undefined", () => {
  const re = /^\/api\/jobs\/([\w-]+)(\/run|\/runs)?$/;
  expect(matchRoute("/api/jobs/a54dbd96", re)![2]).toBeUndefined();
  expect(matchRoute("/api/jobs/a54dbd96/run", re)![2]).toBe("/run");
  expect(matchRoute("/api/x/%C3%A4", /^\/api\/x\/([^/]+)$/)![1]).toBe("ä");
  expect(matchRoute("/api/x/%E0", /^\/api\/x\/([^/]+)$/)).toBeNull();
  expect(matchRoute("/anders", re)).toBeNull();
});
