// A per-turn observer. It never dispatches work or places a status question
// into the workers' steering queue. Only use structured, observed milestones.
const statusQuestion = text => typeof text==="string" &&
  /^(?:hey[, ]+)?(?:please )?(?:status(?: update)?|progress(?: update)?|any (?:updates?|progress)|(?:give|send|show) me (?:an? )?(?:status update|update)|how(?:'s|’s| is) (?:it|the (?:swarm|task|build|project)) (?:going|coming along|progressing)|how (?:are we|are you) doing|what(?:'s|’s| is) (?:happening|left|the status)|what (?:are (?:you|the agents) working on|have you (?:done|finished)(?: so far)?)|check[ -]?in)[.!?]*$/i.test(text.trim().replace(/\s+/g," "));
const list=new Intl.ListFormat("en",{style:"long",type:"conjunction"});
// Presentation only. Keep scheduler and checkpoint keys unchanged.
function label(n) {
  const clean=value=>String(value||"").replace(/[-_]+/g," ").replace(/[*$\x60\r\n]/g,"").trim().slice(0,48);
  const team=clean(n.team), id=clean(n.id);
  if(n.role==="lead") return (team||"Team")+" lead";
  if(n.role==="repair") {
    const file=clean(n.files?.[0]?.split("/").pop()?.split(".")[0]).replace(/([a-z])([A-Z])/g,"$1 $2");
    return file && !/^(index|main|app)$/i.test(file) ? file+" fix" : team||"Repair";
  }
  if(n.role!=="worker") return clean(n.role).replace(/^./,c=>c.toUpperCase());
  if(n.specialty) return clean(n.specialty);
  const goal=n.title||"";
  const rules=[
    [/^(?:scaffold|bootstrap|initialize)\b/i,"Project setup"],
    [/\b(?:job worker|background jobs?|job queue)\b/i,"Background jobs"],
    [/\bAPI and (?:persistence|storage)\b/i,"API & storage"],
    [/\b(?:shared visual primitives|design system|UI kit)\b/i,"Design system"],
    [/\blanding page\b/i,"Landing page"],
    [/\bstudio (?:app|interface|screen)\b/i,"Studio interface"],
    [/\b(?:end-to-end|acceptance tests?)\b/i,"Quality assurance"]
  ];
  if(/^integration$/i.test(team)) {
    const service=goal.match(/\b(Neon|Supabase|Stripe|GitHub|Vercel|Notion)\b/i);
    return service ? service[1]+" integration" : "Service integration";
  }
  const match=rules.find(([pattern])=>pattern.test(goal.slice(0,100)));
  return match?.[1] || (team==="Engineering" && id.length>1 ? id.replace(/^./,c=>c.toUpperCase()) : team) || (id.length>1?id:"Project work");
}
function namedNodes(nodes){
  const counts=new Map();
  return nodes.map(n=>{
    const base=label(n), count=(counts.get(base)||0)+1;
    counts.set(base,count);
    return {...n,displayName:count===1?base:base+" "+count};
  });
}
function names(nodes,showFiles=false) {
  const visible=nodes.slice(0,3).map(n=>{
    const file=showFiles && n.files?.[0]?.split("/").pop();
    const name="**"+(n.displayName||label(n)).replaceAll("*","")+"**";
    return file && !file.startsWith(".") && file.length<=55 ? name+" (`"+file.replaceAll("`","")+"`)" : name;
  });
  if(nodes.length>3) visible.push((nodes.length-3)+" more");
  return list.format(visible);
}
// Only the deliberately public line of a completed handoff can enter chat.
function publicUpdate(n) {
  if(n.restored) return;
  const text=n.result?.match?.(/^Update: ([^\r\n]{12,160})(?:\r?\n|$)/)?.[1]?.trim();
  if(text && !/[\x60*<>{}@/\\=]|\b(?:password|secret|token|key|bearer|https?|deployed|published)\b|[\w-]{30}/i.test(text)) return text;
}
function summary(s,previous) {
  s={...s,nodes:namedNodes(s.nodes)};
  const jobs=s.nodes.filter(n=>n.role==="worker");
  const merged=jobs.filter(n=>n.status==="merged");
  const fresh=merged.filter(n=>!previous.has(n.id));
  const active=jobs.filter(n=>n.status==="running");

  const running=role=>s.nodes.some(n=>n.role===role&&n.status==="running");
  const parts=[];
  const added=fresh.filter(n=>!n.restored);
  const update=added.length===1 && publicUpdate(added[0]);
  if(update) parts.push(names(added)+" — "+update);
  else if(added.length) parts.push("I’ve merged "+names(added)+" into the working copy.");
  else if(fresh.length) parts.push("I picked up **"+merged.length+" of "+jobs.length+" assignments** from the saved work.");
  if(s.phase==="Researching") return "I’m checking the reference product’s public workflows before I plan the build.";
  if(s.phase==="Planning") return s.nodes.some(n=>n.title==="Correct the proposed file lists")
    ?"I’m correcting the file assignments before starting the workers."
    :"I’m mapping dependencies and deciding which parts can run in parallel.";
  if(s.phase==="Applying") return "Review is complete. I’m applying the combined changes to the project.";
  const fixing=s.nodes.filter(n=>n.role==="repair"&&n.status==="running");
  if(fixing.length) {
    const done=s.nodes.filter(n=>n.role==="repair"&&n.status==="merged").length;
    if(done) parts.push("**"+done+" "+(done===1?"fix is":"fixes are")+" in the working copy.**");
    parts.push(fixing.length>1?"I’m working on **"+fixing.length+" fixes in parallel**. I’ll check them together before applying the changes.":
      "I’m repairing "+(fixing[0].files?.length?names(fixing,true):"the remaining issue")+". I’ll rerun the checks afterward.");
  }
  else if(running("resolver")) parts.push("I’m resolving a merge conflict before continuing integration.");
  else if(running("reviewer")) parts.push("I’m reviewing the combined changes against your request.");
  else if(s.phase==="Verifying") parts.push("I’m checking how the merged work fits together.");
  else if(active.length) {
    const focus=names(active,active.length===1 && !active[0].specialty);
    parts.push(active.length===1 && /^(QA|Quality assurance|End.to.end test)/i.test(active[0].displayName)
      ?"I’m testing how the pieces work together before the final review."
      :"I’m working on "+focus+(active.length>1?" in parallel.":"."));

  } else if(running("lead") || s.phase==="Delegating") parts.push("The team leads are coordinating file ownership and shared interfaces.");
  else if(jobs.length) parts.push("I’m bringing the workers’ changes together and checking dependencies.");
  else parts.push("I’m preparing the project for the team.");
  return parts.join("\n");
}
function describe(action) {
  const file=action.path?.split?.(/[\\/]/).pop()?.slice(0,90).replace(/[`\r\n]/g,"");
  const label=({Read:"File read",Edit:"File edit",Write:"File write",Grep:"Search",Glob:"File search",
    Bash:"Shell command",command_execution:"Shell command",browser_check:"Browser check",file_change:"File change"})[action.name];
  const title=action.text?.split?.("\n",1)[0];
  if(label==="Shell command" && ["Browser automation","Project build","Test run","Type check","Preview server"].includes(title)) return title;
  return (typeof label==="string"?label:"Tool call")+(file?" on `"+file+"`":"");
}
function activity(actions,now,toolTimes,requested,started) {
  const active=actions.filter(a=>["running","pending","in_progress"].includes(a.status));
  const completed=actions.filter(a=>a.status==="completed");
  const failures=actions.filter(a=>a.status==="failed");
  const parts=[];
  if(active.length) {
    const job=active[0];
    const since=toolTimes?.get(job);
    const seconds=Math.floor((now-(since??now))/1000);
    const duration=seconds>=60?Math.floor(seconds/60)+"m "+seconds%60+"s":seconds+"s";
    if(!requested && (since==null || seconds<90)) return;
    parts.push("**"+describe(job)+"** "+(since==null||seconds<1?"is running":"has been running for "+duration)+"."+
      (active.length>1?" "+(active.length-1)+" other steps are running.":seconds>=90?" No result has come back yet.":""));
  } else if(!requested) return;
  else if(!actions.length) return "The agent started "+Math.floor((now-started)/1000)+"s ago. No tool activity yet.";
  else parts.push("No tools are running right now.");
  const recent=completed.at(-1);
  if(recent) parts.push("Last completed step was **"+describe(recent)+"**.");
  if(requested && failures.length) {
    const failed=failures.at(-1);
    const reason=failed.text?.split?.("\n")[1];
    const detail=/^(Exit \d{1,3}|Timed out|Permission denied|Command not found)$/.test(reason)? " ("+reason+")":"";
    parts.push("**"+describe(failed)+"** failed"+detail+" earlier this turn.");
  }
  return parts.join("\n");
}
function coordinator(started) {
  let last=started, prior, milestone;
  const merged=new Set();
  return ({now,swarm,actions=[],requested=false,toolTimes})=>{
    if(!requested && now-last<(prior===undefined?60000:180000)) return;
    if(swarm && ["Applied","Stopped","Failed"].includes(swarm.phase)) return;
    let message;
    if(swarm) {
      const marker=swarm.phase+"|"+swarm.nodes.filter(n=>n.status==="merged").length+"|"+
        swarm.nodes.filter(n=>n.status==="running" && ["reviewer","resolver","checks"].includes(n.role)).map(n=>n.role).join();
      if(!requested && marker===milestone) return;
      milestone=marker;
      message=summary(swarm,merged);
      for(const n of swarm.nodes) if(n.role==="worker"&&n.status==="merged") merged.add(n.id);
    } else {
      const current=actions.find(a=>["running","pending","in_progress"].includes(a.status));
      if(!requested && current===milestone) return;
      message=activity(actions,now,toolTimes,requested,started);
      if(!message) return;
      milestone=current;
    }
    if(!requested && (message===prior || (!swarm && !actions.length))) return;
    prior=message;
    return emit(message);
    function emit(text) {last=now;return text;}
  };
}
function activityLine(swarm) {
  const jobs=swarm?.nodes.filter(n=>n.role==="worker")||[];
  if(!jobs.length) return;
  const merged=jobs.filter(n=>n.status==="merged").length;
  const active=jobs.filter(n=>n.status==="running");
  const file=active[0]?.files?.[0]?.split("/").pop();
  const count=merged+" of "+jobs.length+" merged";
  if(swarm.phase==="Building" && active.length>1) return active.length+" working in parallel · "+count;
  if(swarm.phase==="Building" && active.length===1 && active[0].specialty && file && !file.startsWith(".")) return count+" · Assigned file "+file.slice(0,50);
  return count;
}
module.exports={coordinator,statusQuestion,namedNodes,activityLine};
