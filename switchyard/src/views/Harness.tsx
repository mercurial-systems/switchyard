// The Harness space: every agent and personal session in the Workbench (Folders = role folders, sessions as tabs),
// where the founder chats, steers, stops and answers the questions sessions ask. Above it: the engine and the sign-ins on this
// Mac. Runs start from an agent's profile (Run on task) or the queue; the Workbench's own pickers stay within
// read-only and write-in-the-folder.
import { ViewHead } from "../components";
import { useHarness, useWaiting } from "../lib/harness";
import { nameOf } from "../lib/select";
import { useSnapshot } from "../lib/store";
import { EngineLine, HarnessFrame, SignIns } from "./harness-kit";

export default function Harness() {
  const st = useHarness(); const s = useSnapshot(); const waiting = useWaiting();
  const live = s.runs.filter((r) => r.live && r.runtime === "harness").length;
  return <div className="view harness-space">
    <ViewHead title="Harness" sub={`Agent sessions on this Mac's Claude Code and Codex sign-ins · runtime ${s.settings.runtime === "harness" ? "Harness" : "claude CLI (fallback)"} · ${live} live`} right={<EngineLine st={st} />} />
    <div className="harness-strip">
      <SignIns />
      {waiting.length > 0 && <span className="small c-caution" title="sessions waiting on a person">{waiting.length} waiting on you: {waiting.map((n) => (n.agentId ? nameOf(s, n.agentId) : n.title ?? n.sessionId)).join(", ")}</span>}
    </div>
    <HarnessFrame hash="#/sessions" className="fill" />
  </div>;
}
