// Only parse the user's composer submission. Agent output and tool text never spawn sessions.
export function delegation(text:string){
  const match=text.trim().match(/^(?:\/agent\s+|(?:hey[,\s]+)?(?:also[,\s]+)?(?:(?:can|could|would) you |i (?:want|need) you to |please )?(?:launch|start|open|spawn|create|send|ask|dispatch) (?:an? |another |a new |new |a separate )?(?:child |nested )?(?:coding |sub[- ]?)?(?:agent|session)\b(?: (?:and )?(?:have (?:it|them) |ask (?:it|them) )?(?:to )?)?\s*[:,-]?\s*)([\s\S]+)$/i);
  return match?.[1].trim();
}
