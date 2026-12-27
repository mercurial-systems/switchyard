const {stripVTControlCharacters}=require('node:util');
exports.approval=raw=>{
  try{
    const u=new URL(raw),q=u.searchParams;
    if(u.origin!=='https://auth.x.ai'||u.username||u.password||u.hash||u.pathname!=='/oauth2/authorize')return;
    const allowed=['response_type','client_id','redirect_uri','scope','code_challenge','code_challenge_method','state','nonce','referrer'];
    for(const key of q.keys())if(!allowed.includes(key)||q.getAll(key).length!==1)return;
    if(q.get('response_type')!=='code'||q.get('code_challenge_method')!=='S256'||!q.get('code_challenge')||!q.get('client_id')||!q.get('state'))return;
    if(!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/callback$/.test(q.get('redirect_uri')))return;
    return u.href;
  }catch{return;}
};
// Only parse completed lines. The vendor owns the callback and PKCE exchange.
exports.listen=(child,open)=>{
  let opened=false;
  for(const stream of [child.stdout,child.stderr]){
    let buffer='';
    stream.setEncoding('utf8').on('data',part=>{
      if(opened)return;
      const lines=(buffer+part).split(/[\r\n]/);
      buffer=lines.pop().slice(-8192);
      for(const line of lines){
        const raw=stripVTControlCharacters(line).match(/https:\/\/auth\.x\.ai\/oauth2\/authorize\?\S+/)?.[0];
        const url=raw&&exports.approval(raw);
        if(url){opened=true;buffer='';open(url);return;}
      }
    });
  }
};
