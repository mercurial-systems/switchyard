import {MemberPicker} from "./MemberPicker";
import {useEffect,useRef,useState} from "react";
import {Icon} from "../../components/Icon";
import {ThinkingShimmer} from "@fund/components/agents/loading-states";

import {type Member} from "./Teammate";
declare global {
    interface Window {
        yard?:{
            knowledge():Promise<{overview:string;products:string[];fees:string[];repositories:string[];records:number;guideAvailable:boolean;recordAvailable:boolean}>;
            roster():Promise<Member[]>;
            ask(input:{agentId:string;question:string;tab:string}):Promise<string>;
        };
    }
}
export function useTeam(){
    const [team,setTeam]=useState<Member[]>([]);
    useEffect(()=>{
        let alive=true;
        void window.yard?.roster().then(value=>{if(alive)setTeam(value)}).catch(()=>{});
        return ()=>{alive=false};
    },[]);
    return team;
}

export function Team({page,draft,visibility}:{page:string;draft:(id:string,text:string)=>void;visibility:(open:boolean)=>void}){
    const team=useTeam();
    const dialog=useRef<HTMLDialogElement>(null);
    const [id,pick]=useState("");
    const member=team.find(x=>x.id===id)??team[0];
    const [question,setQuestion]=useState("");
    const [answer,setAnswer]=useState("");
    const [error,setError]=useState("");
    const [working,setWorking]=useState(false);
    const [unread,setUnread]=useState(false);
    if(!window.yard || !member)return null;
    const ask=async()=>{
        if(!question.trim() || working)return;
        setWorking(true); setError(""); setAnswer("");
        try{
            const reply=await window.yard!.ask({agentId:member.id,question,tab:page});
            setAnswer(reply);
        }catch(e){setError(e instanceof Error?e.message:"The team run stopped.")}
        finally{setWorking(false);setUnread(!dialog.current?.open)}
    };
    return <>
        <button type="button" className="team-open" aria-label="Ask team" title="Ask team" onClick={()=>{
            visibility(true);setUnread(false);dialog.current?.showModal();
        }}>
            <Icon name="users" size={16}/><span>Ask team</span>{(working||unread)&&<i/>}
        </button>
        <dialog className="team-sheet" ref={dialog} onClose={()=>visibility(false)}>
            <header><Icon name="users" size={17}/>Ask your team<button aria-label="Close team" onClick={()=>dialog.current?.close()}><Icon name="x" size={17}/></button></header>
            <MemberPicker team={team} value={member.id} disabled={working} onChange={id=>{pick(id);setAnswer("");setError("")}}/>
            <textarea placeholder="What would you like a second opinion on?" aria-label="Question for team" maxLength={6000} disabled={working} value={question} onChange={e=>{setQuestion(e.target.value);setAnswer("")}}/>
            <p>Ask in Switchyard shares your question, company context and fundraising totals with this teammate. Investor records stay out of the brief.</p>
            {working && <div role="status"><ThinkingShimmer>{member.name} is working…</ThinkingShimmer></div>}
            {answer && <article>{answer}</article>}{error&&<p role="alert">{error}</p>}
            <footer>
                <button disabled={working || !question.trim()} onClick={()=>void ask()}>Ask in Switchyard</button>
                <button disabled={working} onClick={()=>{
                    draft(member.id,answer?question+"\n\nTeam recommendation for review:\n"+answer:question);
                    dialog.current?.close();
                }}>{answer?"Continue":"Work"} in Raise <Icon name="forward" size={15}/></button>
            </footer>
            <p>Work in Raise prepares an editable chat with this role, your selected ACP agent and your Raise permissions.</p>
        </dialog>
    </>;
}
