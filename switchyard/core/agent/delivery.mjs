import {open,lstat} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';

const line=(value,max=320)=>typeof value==='string'?value.replace(/\s+/g,' ').trim().slice(0,max):'';

// Review runs in a temporary checkout. Never advertise a worker's temporary
// listener or guess a port. No requests, installs or project code at report time.
function published(value) {
  try {
    const u=new URL(value);
    if(u.protocol==='https:' && !u.username && !u.password && !u.search && !u.hash &&
      /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname) && !/\.(local|internal|localhost)$/.test(u.hostname))
      return u.href;
  } catch {}
}

async function manifest(cwd) {
  const file=join(cwd,'package.json');
  let handle;
  try {
    const stat=await lstat(file);
    if(!stat.isFile() || stat.size>128000) return;
    handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    const current=await handle.stat();
    if(!current.isFile() || current.ino!==stat.ino || current.dev!==stat.dev) return;
    const buffer=Buffer.alloc(128001);
    const {bytesRead}=await handle.read(buffer);
    if(bytesRead<=128000) return JSON.parse(buffer.toString('utf8',0,bytesRead));
  } catch {} finally {await handle?.close().catch(()=>{});}
}

export async function delivery(cwd,files,review,request) {
  const pkg=await manifest(cwd);
  const supplied=line(review?.title,64);
  const valid=supplied && !/^(?:continue|resume|retry|final report|keep going|go on|try again|make me|build me|please)\b/i.test(supplied) &&
    String(request).trim().toLowerCase()!==supplied.toLowerCase() && !/[<>\x60#]/.test(supplied);
  const packageTitle=line(pkg?.productName||pkg?.name,48).replace(/^@[^/]+\//,'').replace(/[-_]+/g,' ').replace(/^./,s=>s.toUpperCase());
  const binary=files.find(f=>/^[\w .\/-]+\.(exe|dmg|app|AppImage|msi)$/i.test(f));
  const web=files.some(f=>/\.(html?|jsx|tsx|vue|svelte|css)$/i.test(f));
  const title=valid?supplied:binary?.split('/').pop()||packageTitle||(web?'Web application':'Project update');
  const url=review?.verifiedDeployment===true && typeof review.url==='string'?published(review.url):undefined;
  const overview=line(review?.overview,500);
  const steps=Array.isArray(review?.steps)?review.steps.slice(0,4).map(s=>line(s)).filter(s=>s&&!/https?:\/\/|localhost|127\.0\.0\.1/i.test(s)):[];
  if(!steps.length && !url) {
    if(binary) steps.push('Open `'+binary+'` from the project folder.'+(/\.(msi|dmg)$/i.test(binary)?' Follow the installer instructions, then open the installed app.':''));
    else {
      const script=['dev','start'].find(k=>typeof pkg?.scripts?.[k]==='string' && pkg.scripts[k].trim());
      if(script){
        const manager=/^(bun|pnpm|npm|yarn)@/.exec(line(pkg.packageManager))?.[1] ||
          (await Promise.all(['bun.lock','bun.lockb','pnpm-lock.yaml','yarn.lock'].map(async (f,i)=>
            (await lstat(join(cwd,f)).catch(()=>null))?.isFile()?['bun','bun','pnpm','yarn'][i]:null))).find(Boolean)||'npm';
        steps.push('In the project folder, run `'+manager+' install` if dependencies are missing.',
          'Run `'+manager+' run '+script+'`.'+(web&&!pkg.devDependencies?.electron?' Open the local URL printed in the terminal.':''));
      } else if(files.includes('index.html')) steps.push('Open `index.html` in the project preview.');
    }
  }
  return {title,overview,steps,url,limits:line(review?.limits)};
}
