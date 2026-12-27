import { useEffect, useState } from "react";
import { FileText, FolderOpen, Presentation } from "lucide-react";
import { Action } from "@fund/controls";
import { deckStore, useDeck } from "./deckStore";

export function DeckResults({dashboard=false, since, expectsFile=false}: {dashboard?:boolean; since?:number; expectsFile?:boolean}) {
    const {decks,exports:files}=useDeck();
    const [expanded,setExpanded]=useState(false);
    useEffect(()=>{
        void deckStore.refreshFiles();
        window.addEventListener("focus",deckStore.refreshFiles);
        return ()=>window.removeEventListener("focus",deckStore.refreshFiles);
    },[since]);
    const recent=dashboard?[]:decks?.filter(d=>d.slideCount)??[];
    const missing=expectsFile && since!==undefined && !files.some(f=>f.createdAt>=since);
    if (!files.length&&!recent.length&&!missing) return null;
    return <section aria-label="Workspace decks" className="mx-auto my-2 w-full max-w-[880px] shrink-0 rounded-xl border border-line bg-card px-4 py-2 text-xs">
        <div className="flex items-center justify-between text-ink-3">
            <span>{dashboard?"Saved exports":"Workspace decks"} · Local</span>
            {(files.length>1||recent.length>1)&&<Action className="text-signal" onClick={()=>setExpanded(!expanded)}>{expanded?"Show latest":"View all"}</Action>}
        </div>
        {missing&&<p className="mt-1">No new deck file was saved for this request.</p>}
        <div className="max-h-[22vh] overflow-y-auto">
            {recent.slice(0,expanded?undefined:1).map(d=>
                <Action key={d.id} className="flex w-full items-center gap-2 py-1.5 hover:text-signal" onClick={()=>{
                    void deckStore.open(d.id);
                    window.dispatchEvent(new Event("raise:edit-deck"));
                }}>
                    <Presentation size={15}/><span className="truncate">{d.title}</span>
                    <span className="ml-auto shrink-0 text-signal">Edit · {d.slideCount} slides</span>
                </Action>)}
            {files.slice(0,expanded?undefined:1).map(f=>
                <div key={f.name} className="flex items-center gap-3">
                    <Action className="flex min-w-0 flex-1 items-center gap-2 py-1.5 hover:text-signal" onClick={()=>void deckStore.openFile(f.name)}>
                        <FileText size={15}/><span className="truncate" title={f.name}>{f.name}</span>
                        <span className="ml-auto shrink-0 text-signal">Open {f.format.toUpperCase()}</span>
                    </Action>
                    <Action aria-label={"Show "+f.name+" in Finder"} onClick={()=>void deckStore.reveal(f.name)}><FolderOpen size={15}/></Action>
                </div>)}
        </div>
    </section>;
}
