import { App } from "../fundraising/App";
import "../fundraising/styles.css";
import "../fundraising/dawn.css";

export default function Fundraising({ tab }: { tab?: string }) {
  return <div className="fundraising beui dark">
    <App tab={tab} />
  </div>;
}
