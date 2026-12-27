import {useMemo, useState, type RefObject} from "react";
import {ChevronDown, ChevronUp} from "lucide-react";

export function promptSize(text:string) {
  const lines=(text.match(/\r\n?|\n/g)?.length??0)+1;
  if(lines>=8) return lines.toLocaleString()+" lines";
  if(text.length>=600) return text.length.toLocaleString()+" characters";
}

// Keep native paste, selection, undo, mentions and submission on the same full textarea.
export function useDraftFold(value:string, area:RefObject<HTMLTextAreaElement|null>) {
  const size=useMemo(()=>promptSize(value),[value]);
  const [compact,setCompact]=useState(!!size);
  return {
    compact:!!size && compact,
    onInput(event:React.FormEvent<HTMLTextAreaElement>) {
      if(!promptSize(event.currentTarget.value)) setCompact(false);
      else if((event.nativeEvent as InputEvent).inputType==="insertFromPaste") setCompact(true);
    },
    toggle:size && <button type="button" className="cx-draft-fold" aria-expanded={!compact}
      onClick={()=>{setCompact(!compact);area.current?.focus({preventScroll:true});}}>
      {compact?<ChevronDown size={14}/>:<ChevronUp size={14}/>}
      {compact?"Expand":"Collapse"} prompt · {size}
    </button>
  };
}

export function Highlight({text,query,match}:{text:string;query?:string;match?:number}) {
  if(!query || match===undefined)return <>{text}</>;
  return <>{text.slice(0,match)}<mark>{text.slice(match,match+query.length)}</mark>{text.slice(match+query.length)}</>;
}

export function PromptBody({text,onExpand,hit}:{text:string;onExpand:()=>void;hit?:{query?:string;match?:number}}) {
  const size=useMemo(()=>promptSize(text),[text]);
  const [expanded,setExpanded]=useState(false);
  if(!size) return <div><Highlight text={text} query={hit?.query} match={hit?.match}/></div>;
  return <div>
    <button type="button" className="ct-fold" aria-expanded={expanded} onClick={()=>{
      if(!expanded) onExpand();
      setExpanded(!expanded);
    }}>
      {expanded?<ChevronUp size={14}/>:<ChevronDown size={14}/>}
      {expanded?"Collapse":"Show full prompt"} · {size}
    </button>
    <div className={expanded?undefined:"ct-prompt-preview"}>{text}</div>
  </div>;
}
