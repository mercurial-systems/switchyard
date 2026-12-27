// Route only among seats explicitly chosen for this turn. No prompt leaves the host.
export function discipline(text) {
  if (/\b(test(s|ing)?|qa|spec|regression|vitest|playwright)\b/i.test(text)) return "Testing";
  if (/\b(css|ui|ux|design|layout|frontend|tsx|jsx|html|svelte|vue|visual)\b/i.test(text)) return "Interface";
  if (/\b(debug|bug|fix|repair|crash|trace)\b/i.test(text)) return "Debugging";
  if (/\b(api|server|database|sql|backend|schema|migration)\b/i.test(text)) return "Backend";
  if (/\b(architecture|architect|plan|design system|refactor)\b/i.test(text)) return "Architecture";
  return "General";
}
export function allocate(tasks,count,lookup=()=>null) {
  const loads=Array(count).fill(0);
  return tasks.map(t=>{
    const area=discipline([t.specialty,...t.files,t.goal].join(" "));
    const candidates=loads.map((load,i)=>{
      const h=lookup(i+1,area);
      const experience=h && h.runs>=2;
      const score=experience?(h.wins+1)/(h.runs+2)-Math.min(.15,(h.ms/h.runs)/1200000):.5;
      return {seat:i+1,load,experience,score:score-load*.26};
    });
    const best=candidates.sort((a,b)=>Number(!!a.load)-Number(!!b.load)||b.score-a.score||a.load-b.load)[0];
    loads[best.seat-1]++;
    return {seat:best.seat,area,reason:best.experience?"Project history and workload":"Balanced workload"};
  });
}
