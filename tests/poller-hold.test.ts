import { test, expect } from "bun:test";
import { Poller } from "../server/poller.ts";

test("Neustart: Agent bleibt im Zustand, solange die Pane kurz ohne Agent ist", async () => {
  let agent: any = { pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1", cwd: "/x", agent: "claude", agent_status: "idle", agent_session: { value: "s1" } };
  const shell = { pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1", cwd: "/x" };
  let panes: any[] = [agent];
  const p = new Poller(async (m: string) => m === "pane.list" ? { panes } : { workspaces: [{ workspace_id: "w1", number: 1 }] });
  await p.tick();
  p.hold(p.snapshot.agents[0]);
  panes = [shell];                       // Claude beendet, Shell sichtbar
  await p.tick();
  expect(p.snapshot.agents.map(a => a.id)).toEqual(["w1:p1"]);
  expect(p.snapshot.shells).toEqual([]);
  panes = [{ ...agent, agent_session: { value: "s1" }, agent_status: "working" }];   // fortgesetzt
  await p.tick();
  expect(p.snapshot.agents[0].status).toBe("working");
  panes = [shell];                       // danach wirklich beendet: nicht mehr gehalten
  await p.tick();
  expect(p.snapshot.agents).toEqual([]);
});
