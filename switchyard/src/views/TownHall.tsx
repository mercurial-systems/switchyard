// Town Hall: the company square, where everyone hears the same thing. The pulse (people, work, what waits on the
// founder, 30 days of activity, who is working), what each department's executive reports (or, until they do, what its
// record shows), the Town Hall channel, company goals, the founder's directives, and the company feed built from the
// record. Executives report with `switchyard say townhall "…" --report`. Parts: townhall-parts.tsx; data: lib/townhall.ts.
import { ViewHead } from "../components";
import { Directives, Feed, Goals, Pulse, Reports, TownChannel } from "./townhall-parts";
import "./townhall.css";

export default function TownHall() {
  return <div className="view th-view">
    <ViewHead title="Town Hall" sub="Where the whole company hears the same thing: how it is doing, what each department reports, and what you ask of everyone" />
    <Pulse />
    <Reports />
    <div className="th-cols">
      <div className="th-col">
        <TownChannel />
        <Feed />
      </div>
      <div className="th-col side">
        <Goals />
        <Directives />
      </div>
    </div>
  </div>;
}
