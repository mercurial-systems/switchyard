// Town Hall: where the whole company hears the same thing. Company goals, the founder's directives (newest first), the
// executives' reports to the founder (message kind "report"), and the townhall channel, where the founder posts in person.
import { useState } from "react";
import { Empty, Panel, Select, ViewHead } from "../components";
import { agentById } from "../lib/select";
import { useSnapshot } from "../lib/store";
import { CompanyGoals } from "./ceo-goals";
import { Channel, MessageRow, plural } from "./ceo-kit";
import { DirectiveForm, DirectiveList } from "./ceo-levers";
import { MOD_ENTER } from "../os";

export default function TownHall() {
  const s = useSnapshot(); const [dept, setDept] = useState("");
  const deptOf = (id: string) => agentById(s, id)?.department ?? (id === s.founderId ? s.roster.departments.find((d) => d.executive === id)?.id ?? "" : "");
  const reports = s.messages.filter((m) => m.kind === "report" && (!dept || deptOf(m.actor) === dept)).reverse();
  const allReports = s.messages.filter((m) => m.kind === "report").length;
  return <div className="view">
    <ViewHead title="Town Hall" sub="Company goals, the founder's directives, executive reports and the company-wide channel" />
    <div className="grid g2 start">
      <div className="col">
        <Panel title="Company goals" right={<span>set in the Founder's Office</span>}><CompanyGoals /></Panel>
        <Panel title="Directives" right={<span>{plural(s.directives.length, "directive")} · newest first</span>}>
          <div className="col gap-m">
            <DirectiveList />
            <details style={{ margin: 0 }}><summary className="small">Issue a directive</summary><DirectiveForm /></details>
          </div>
        </Panel>
      </div>
      <div className="col">
        <Panel title="Executive reports" right={<Select value={dept} onChange={setDept} options={[{ value: "", label: "All departments" }, ...s.roster.departments.map((d) => ({ value: d.id, label: d.name }))]} />}>
          {reports.length
            ? <div className="vb-feed" style={{ maxHeight: 420 }}>{reports.map((m) => <MessageRow key={m.id} m={m} />)}</div>
            : <Empty>{allReports ? "No report from this department yet." : <span>No executive has reported yet. Executives report with <code style={{ whiteSpace: "nowrap" }}>switchyard say townhall "…" --report</code>.</span>}</Empty>}
        </Panel>
        <Panel title="Town Hall channel" right={<span>everyone reads this</span>}>
          <Channel channel="townhall" filter={(m) => m.kind !== "report"} empty="Nobody has posted here yet." placeholder={`Write to the whole company as the founder… (${MOD_ENTER} posts)`} />
        </Panel>
      </div>
    </div>
  </div>;
}
