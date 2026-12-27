// Only complete user commands qualify. Quoted phrases, file requests and compound
// edits stay with the ordinary coding workflow.
const command = /^(?:please )?(?:(stop|pause|cancel|abort)(?: (?:here|now|working|(?:this |the )?(?:task|run|swarm)))?[,.;! ]+(?:and |then )?)?(?:(?:please )?(?:give|show|send|provide|generate|summarize|write)(?: me)? )?(?:(?:a|the|my|your) )?(?:final (?:report|summary|recap)|progress report|session recap|summary of (?:the )?(?:work|progress)(?: so far)?)[.!?]*$/i;
function request(text) {
  if(typeof text!=="string") return;
  const match=command.exec(text.trim().replace(/\s+/g," "));
  if(match) return {stop:!!match[1]};
}

function finish(thread,text,now) {
  const {swarm,checkpoint,events}=thread;
  const prior=thread.report;
  const previous=events.at(-1);
  if(prior?.final && previous?.type==="assistant") {
    thread.updatedAt=now;
    events.push({type:"user",text},{...previous});
    return;
  }
  const jobs=swarm?.nodes.filter(n=>n.role==="worker")??[];
  const checks=swarm?.nodes.filter(n=>n.role==="checks")??[];
  const oldFailure=thread.state==="error" && request(checkpoint?.goal) &&
    events.at(-1)?.text==="Workers produced no changes to review.";
  const report=oldFailure && jobs.find(n=>n.result)?.result;
  const goal=prior?.goal || (!request(checkpoint?.goal) && checkpoint?.goal) || thread.title;
  const lines=["**Final report**",goal];
  if(oldFailure) {
    lines.push("The previous report produced no file changes."+ (report?"\n\nSaved worker excerpt\n\n"+report:""));
    delete thread.swarm;
    delete thread.checkpoint;
    thread.state="idle";
  } else if(swarm?.phase==="Applied" && swarm.delivery && previous?.type==="assistant") {
    // Preserve the actual product handoff on repeated report requests.
    lines.push(previous.text);
  } else if(swarm) {
    const merged=jobs.filter(n=>n.status==="merged");
    lines.push(swarm.phase==="Applied"
      ? merged.length+" of "+jobs.length+" assignments merged and applied."
      : "Mega Cook "+swarm.phase.toLowerCase()+". "+merged.length+" of "+jobs.length+" assignments merged in the temporary checkout. No completed application to the project was recorded.");
    for(const job of jobs) lines.push("- "+job.title+" — "+job.status);
    for(const check of checks) lines.push("Checks · "+check.status+" "+(check.result||""));
    const review=swarm.nodes.findLast(n=>n.role==="reviewer" && n.status==="done");
    const answer=events.findLast(e=>e.type==="assistant")?.text;
    const summary=swarm.phase==="Applied" && answer?.match(/^Applied \d+ files from \d+ assignments\. ([\s\S]+)\n\nChecks: /)?.[1];
    if(summary || review?.result) lines.push("Review · "+(summary || review.result));
  } else if(checkpoint) {
    lines.push("Work "+thread.state+". Check the project before continuing.");
    for(const step of checkpoint.completed) lines.push("- "+step);
    for(const step of checkpoint.pending) lines.push("- Unconfirmed · "+step);
  } else {
    const last=thread.history?.findLast(m=>m.role==="assistant");
    lines.push(last?.content || "No completed answer was recorded.");
  }
  if(prior?.files.length) lines.push("Files recorded\n"+prior.files.map(f=>"- "+f).join("\n"));
  lines.push("Based on saved session activity. No new checks or edits were run.");
  thread.report=prior??{goal,seconds:0,actions:checkpoint?.completed.length??0,files:[]};
  thread.report.final=true;
  thread.updatedAt=now;
  events.push({type:"user",text},{type:"assistant",text:lines.join("\n\n"),agentId:thread.agentId});
}
// Use the outcome of this turn. Tool counts and latency also grow on simple lookups.
function present(report,swarm) {
  return !!report && (report.final===true || !!request(report.goal) ||
    swarm?.phase==="Applied" || (!swarm && report.files?.length>0));
}
module.exports={request,finish,present};
