// Never replace other providers' keys after a locked or unreadable vault.
exports.providerStore=file=>{
  function read(){
    try {
      const data=file.read();
      if(data && typeof data==='object' && !Array.isArray(data) &&
        Object.values(data).every(v=>typeof v==='string'))return data;
    }catch{}
    throw Error('Unlock your system keychain and try again. Saved provider keys were left untouched.');
  }
  return {
    read,
    inspect(){try{return {keys:read(),locked:false};}catch{return {keys:{},locked:true};}},
    set(id,value){file.write({...read(),[id]:value});},
    remove(id){const data=read();if(Object.hasOwn(data,id)){delete data[id];file.write(data);}}
  };
};

// Status updates may arrive in bursts as installed agents reconnect.
exports.versionCache=(probe,clock=Date.now)=>{
  const entries=new Map();
  return {clear:()=>entries.clear(),get(bin){
    const old=entries.get(bin);
    if(old && old.until>clock())return old.pending;
    const entry={until:clock()+60000};
    const discard=()=>{if(entries.get(bin)===entry)entries.delete(bin);};
    entry.pending=Promise.resolve().then(()=>probe(bin)).then(result=>{
      if(!result)discard();
      return result;
    },error=>{discard();throw error;});
    entries.set(bin,entry);
    return entry.pending;
  }};
};
