import { Icon, ViewHead } from "../components";
import { useHarness, useWaiting } from "../lib/harness";
import { navigate } from "../lib/routes";
import { useLiveRuns, useSnapshot } from "../lib/store";
import { EngineLine, HarnessFrame, SignIns } from "./harness-kit";

export default function Harness() {
  const st = useHarness();
  const s = useSnapshot();
  const live = useLiveRuns();
  const active = live.filter(r => r.state === "running");
  const waiting = useWaiting().filter(n => active.some(r => r.sessionId === n.sessionId));
  return <div className="view harness-space">
    <ViewHead title="Harness"
      sub={s.settings.runtime !== "harness" ? "Using Claude Code CLI" :
        [active.length ? active.length + " running" : "", waiting.length ? waiting.length + " waiting for you" : ""].filter(Boolean).join(" · ") || undefined}
      right={<div className="hy-health">
        <EngineLine st={st} />
        <SignIns compact />
        <button className="hy-models" onClick={() => navigate({ name: "models" })}><Icon name="chip" size={16} />Models</button>
      </div>} />
    <HarnessFrame hash="#/sessions" className="fill" />
  </div>;
}
