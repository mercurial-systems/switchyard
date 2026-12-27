// No page text, account data, project paths, URLs or pixels in design history.
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const valid=row=>Array.isArray(row)&&row.length===2&&row.every(v=>Array.isArray(v)&&v.length===9&&v.every(n=>Number.isInteger(n)&&n>=0&&n<=360));
const legend="desktop then phone: dominant hue (360 neutral), brightness %, saturation %, visual detail by quadrant TL TR BL BR %, headline height % and center X %";
function studio(directory,scope){
  const file=path.join(directory,'design-'+scope+'.json');
  const load=async()=>{
    try{return JSON.parse(await fs.readFile(file,'utf8')).filter(valid).slice(-5);}
    catch{return []}
  };
  return {
    recent:async()=>{const rows=await load();return rows.length?[legend,...rows]:[];},
    remember:async signature=>{
      if(!valid(signature))return;
      const rows=await load();
      const tmp=file+'.'+randomUUID();
      try{
        await fs.writeFile(tmp,JSON.stringify([...rows,signature].slice(-5)),{mode:0o600,flag:'wx'});
        await fs.rename(tmp,file);
      }finally{await fs.rm(tmp,{force:true});}
    },
    bake:(cwd,signal)=>require("./code-web-check.cjs").bake(cwd,signal),
    combine
  };
}
function bitmap(png,width,height){
  const {nativeImage}=require('electron');
  const image=nativeImage.createFromBuffer(png);
  if(image.isEmpty())throw Error('Missing capture');
  const bytes=image.resize({width,height,quality:'good'}).toBitmap();
  if(bytes.length!==width*height*4)throw Error('Invalid capture dimensions');
  return bytes;
}
function combine(pairs,strips=[]){
  if(!pairs.length||pairs.length>3||!pairs.every(p=>p?.length===2))return;
  try{
    return [0,1].map(i=>{
      const w=i?390:704,h=i?844:440,width=(w+8)*pairs.length-8;
      const lower=pairs.every((_,k)=>strips[k]?.[i]?.length===2);
      const height=lower?h+h/2:h;
      const sheet=Buffer.alloc(width*height*4,255);
      pairs.forEach((p,k)=>{
        if(lower)strips[k][i].forEach((png,j)=>{
          const b=bitmap(png,w/2,h/2);
          for(let y=0;y<h/2;y++)b.copy(sheet,((y+h)*width+k*(w+8)+j*w/2)*4,y*w*2,(y+1)*w*2);
        });
        const b=bitmap(p[i],w,h);
        for(let y=0;y<h;y++) b.copy(sheet,(y*width+k*(w+8))*4,y*w*4,(y+1)*w*4);
      });
      const encode=rows=>require('electron').nativeImage.createFromBitmap(sheet.subarray(0,width*rows*4),{width,height:rows}).toPNG();
      const png=encode(height);
      return lower && png.length>5*1024*1024 ? encode(h) : png;
    });
  }catch{return strips.length?combine(pairs):undefined}
}
function measure(report){
  const b=bitmap(report.screenshot,64,64), detail=[0,0,0,0], hues=Array(12).fill(0);
  let brightness=0,color=0;
  for(let j=0;j<4096;j++){
    const i=j*4,r=b[i+2],g=b[i+1],blue=b[i],hi=Math.max(r,g,blue),d=hi-Math.min(r,g,blue);
    brightness+=(r+g+blue)/3;
    color+=d;
    if(d>25){
      const h=hi===r?(g-blue)/d:hi===g?2+(blue-r)/d:4+(r-g)/d;
      hues[(Math.round(h*2)+12)%12]+=d;
    }
    if(j%64 && j>=64 && [0,1,2].some(c=>Math.abs(b[i+c]-b[i+c-4])+Math.abs(b[i+c]-b[i+c-256])>35))
      detail[(j>=2048?2:0)+(j%64>=32?1:0)]++;
  }
  const peak=Math.max(...hues);
  return [peak?hues.indexOf(peak)*30:360,Math.round(brightness/10444.8),Math.round(color/10444.8),...detail.map(n=>Math.round(n/10.24)),...(report.headline||[0,0])];
}
module.exports={studio,combine,measure,legend};
