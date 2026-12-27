// Serve only a frozen public build. Never run a project's startup script,
// forward its development proxies, or read the project on HTTP requests.
import {createServer} from 'node:http';
import {lstat,opendir,open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,extname} from 'node:path';
const mime=new Map(Object.entries({
  '.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript',
  '.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp',
  '.gif':'image/gif','.avif':'image/avif','.ico':'image/x-icon','.woff2':'font/woff2','.woff':'font/woff',
  '.ttf':'font/ttf','.wasm':'application/wasm','.mp4':'video/mp4','.webm':'video/webm','.mp3':'audio/mpeg'
}));
const live=new Map();
export async function captureSite(dir,signal,allow) {
  const files=new Map();
  let remaining=24*1024*1024,count=0;
  async function visit(rel,depth){
    const folder=join(dir,rel);
    if(depth>10 || !(await lstat(folder)).isDirectory()) throw Error('Unsafe preview folder');
    for await (const item of await opendir(folder)){
      signal?.throwIfAborted();
      if(++count>1024) throw Error('Too many preview files');
      if(item.name.startsWith('.') || item.name==='node_modules' || item.name.includes('\\')) continue;
      const key=rel+item.name;
      if(allow && !allow.has(key) && !(item.isDirectory() && [...allow].some(p=>p.startsWith(key+"/"))))continue;
      if(item.isDirectory()){await visit(key+'/',depth+1);continue;}
      const type=mime.get(extname(key).toLowerCase());
      if(!item.isFile() || !type)continue;
      const f=await open(join(dir,key),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        const st=await f.stat();
        if(!st.isFile()||st.nlink!==1||(remaining-=st.size)<0)throw Error('Unsupported preview artifact');
        const data=Buffer.alloc(st.size);
        let offset=0;
        while(offset<data.length){
          const {bytesRead}=await f.read(data,offset,data.length-offset,offset);
          if(!bytesRead)throw Error('Preview output changed');
          offset+=bytesRead;
        }
        files.set('/'+key,{data,type});
      } finally {await f.close();}
    }
  }
  await visit('',0);
  const html=files.get('/index.html')?.data.toString();
  if(!html?.trim())throw Error('Missing preview page');
  for(const [,src] of html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)){
    const url=new URL(src,'http://localhost/');
    if(url.origin==='http://localhost' && !files.has(decodeURIComponent(url.pathname)))throw Error('Missing script');
  }
  return files;
}
export function stopSite(key){live.get(key)?.close();}
export async function serveSite(key,files,{ttl=2*60*60*1000,keepAlive=false}={}){
  let host,timer;
  const server=createServer((req,res)=>{
    const reject=code=>{res.writeHead(code);res.end();};
    if(req.headers.host!==host || req.headers['sec-fetch-site']==='cross-site' && req.headers['sec-fetch-mode']!=='navigate')return reject(403);
    if(!['GET','HEAD'].includes(req.method))return reject(405);
    let path;
    try{path=decodeURIComponent(req.url.split('?')[0]);}catch{return reject(400);}
    if(!path.startsWith('/') || path.includes('\\') || path.split('/').some(x=>x.startsWith('.')) || /^\/api(?:\/|$)/.test(path))return reject(404);
    if(path.endsWith('/') && files.has(path+'index.html'))path+='index.html';
    const file=files.get(path) || (!extname(path)&&req.headers.accept?.includes('text/html')&&files.get('/index.html'));
    if(!file)return reject(404);
    res.writeHead(200,{'Content-Type':file.type,'Content-Length':file.data.length,'Cache-Control':'no-store',
      'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin',
      'Content-Security-Policy':"frame-ancestors 'none'; object-src 'none'; base-uri 'self'; worker-src 'none'"});
    res.end(req.method==='HEAD'?undefined:file.data);
  });
  const close=()=>{clearTimeout(timer);server.close();server.closeAllConnections();if(live.get(key)?.close===close)live.delete(key);};
  try{
    await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
    host='127.0.0.1:'+server.address().port;
    const url='http://'+host+'/';
    const response=await fetch(url,{signal:AbortSignal.timeout(2500),redirect:'error'});
    if(!response.ok || !files.get('/index.html').data.equals(Buffer.from(await response.arrayBuffer())))throw Error('Preview not ready');
    stopSite(key);
    while(live.size>=3)stopSite(live.keys().next().value);
    live.set(key,{close,url});
    timer=setTimeout(close,ttl);
    if(!keepAlive){timer.unref();server.unref();}
    return url;
  }catch(e){close();throw e;}
}

// Only expose a compiled public directory or explicitly delivered static assets.
export async function previewLink(cwd,signal,{site,entry,files=[]}){
  try{
    if(!site && /^(dist|build|out)\/index\.html$/.test(entry))
      site=await captureSite(join(cwd,entry.split('/')[0]),signal);
    if(!site && files.includes('index.html') && !await lstat(join(cwd,'package.json')).catch(e=>{if(e.code!=='ENOENT')throw e;}))
      site=await captureSite(cwd,signal,new Set(files));
    if(!site || signal?.aborted)return '';
    const url=await serveSite(cwd,site);
    return '**[Open local preview ↗]('+url+')** · <'+url+'>\n\nFrontend only. Available for up to two hours while Switchyard is open.';
  }catch{return '';}
}
