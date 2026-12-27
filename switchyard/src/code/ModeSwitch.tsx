import { useId } from "react";
import { Character } from "../components/Character";
import { characterFor } from "../lib/characters";
import { setCodeMode } from "../lib/routes";
import { MOD } from "../os";
import logo from "../assets/brand/switchyard-mark.png";
import "./modes.css";

const engineer=characterFor({id:"switchyard-code",title:"Engineer",department:"engineering",level:"employee"});

function CodingIcon(){
  const metal=useId();
  return <span aria-hidden="true" className="work-coder">
    <Character c={engineer} mood="coding" size={24}/>
    <svg viewBox="0 0 32 30" fill="none">
      <defs><linearGradient id={metal} x1="0" y1="0" x2=".28" y2="1">
        <stop stopColor="#e5edf6"/><stop offset=".4" stopColor="#a2b2c5"/><stop offset="1" stopColor="#647385"/>
      </linearGradient></defs>
      <path d="m3 25 10-3 17 3-9 3.5-16-1Q3 27 3 25" fill="#657486"/>
      <path d="m3 25 11-3 16 3-9 2Z" fill="#d8e2eb"/>
      <ellipse className="work-paw" cx="9" cy="22.9" rx="3" ry="2.1" fill={engineer.color}/>
      <path d="M11.8 17.6q-.2-1.6 1.5-1.7l15.6-1.4q1.7-.1 1.4 1.6L29 25q-.1 1-1.4 1.1L14.5 27q-1.1.1-1.3-1Z" fill={"url(#"+metal+")"} stroke="#edf6ff" strokeWidth=".55"/>
      <path d="m19.1 19.6 1.6 1.2-1.6 1.6m2.6-.2 2-.2" stroke="#263545" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.25"/>
    </svg>
  </span>;
}

export function ModeSwitch({ coding, compact = false }: { coding: boolean; compact?: boolean }) {
  return <div role="group" aria-label="Workspace" className={"work-modes beui" + (compact ? " compact" : "")}>
    <button data-mode="switchyard" aria-pressed={!coding} title={`Switchyard (${MOD}1)`} onClick={() => setCodeMode(false)}>
      <img src={logo} alt="" />Switchyard
    </button>
    <button data-mode="code" aria-pressed={coding} title={`Code (${MOD}2)`} onClick={() => setCodeMode(true)}>
      <CodingIcon/>Code
    </button>
  </div>;
}
