import {useEffect,useState} from "react";
import {FileText,X} from "lucide-react";
import {intake} from "../lib/computer";

export function mergeFiles(existing:File[], incoming:File[]) {
  const files=[...existing];
  for(const f of incoming) {
    if(/^(?:\.env(?:\.|$)|id_(?:rsa|ed25519)|.*\.(?:pem|key|p12|pfx)$)/i.test(f.name))
      throw Error("Remove private keys and environment files before attaching.");
    if(!files.some(x=>x===f || (intake.pathFor(f) && intake.pathFor(f)===intake.pathFor(x)))) files.push(f);
  }
  return files;
}

function FileChip({file,remove,busy}:{file:File;remove:()=>void;busy:boolean}) {
  const [url,setUrl]=useState("");
  useEffect(()=>{
    if(!/^image\/(?:jpeg|png|webp|gif|avif)$/i.test(file.type)) return;
    const src=URL.createObjectURL(file);
    setUrl(src);
    return ()=>URL.revokeObjectURL(src);
  },[file]);
  return <div className="cx-file-chip" title={file.name}>
    {url?<img alt="" src={url}/>:<FileText size={19}/>}
    <span className="ellipsis">{file.name}</span>
    <button type="button" aria-label={"Remove "+file.name} disabled={busy} onClick={remove}><X size={14}/></button>
  </div>;
}

export function Attachments({files,busy,change}:{files:File[];busy:boolean;change:(files:File[])=>void}) {
  return <div className="cx-attachments" aria-label="Attachments">{files.map((file,i)=>
    <FileChip file={file} key={i+file.name} busy={busy} remove={()=>change(files.filter(f=>f!==file))}/>)}</div>;
}

export type Attachment={name:string;image?:Uint8Array;text?:string;path?:string};
export async function prepareFiles(files:File[],full:boolean) {
  const result:Attachment[]=[];
  let remaining=128*1024;
  for(const file of files) {
    const name=file.name;
    if(/^image\/(?:jpeg|png|webp|gif|avif|bmp)$/i.test(file.type)) {
      const bitmap=await createImageBitmap(file);
      try {
        const canvas=document.createElement("canvas");
        const scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));
        canvas.width=Math.max(1,Math.round(bitmap.width*scale));
        canvas.height=Math.max(1,Math.round(bitmap.height*scale));
        const ctx=canvas.getContext("2d");
        if(!ctx) throw Error("Could not prepare "+name);
        ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
        const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error("Invalid image"))));
        result.push({name,image:new Uint8Array(await blob.arrayBuffer())});
      } finally {bitmap.close();}
      continue;
    }
    if(file.size<=remaining) {
      const bytes=await file.arrayBuffer();
      let text:string|undefined;
      try {text=new TextDecoder("utf-8",{fatal:true}).decode(bytes);} catch {}
      if(text!==undefined && !text.includes("\0")) {
        remaining-=file.size;
        result.push({name,text});
        continue;
      }
    }
    const path=intake.pathFor(file);
    if(!path || !full) throw Error(name+" needs Full access and a local file so the agent can read it by path.");
    result.push({name,path});
  }
  return result;
}
