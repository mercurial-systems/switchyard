// Fetch once at handoff. A replay must never query a port that could now
// belong to another project. No renderer-supplied fetch, cookies or scripts.
const dns = require("node:dns");
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const ip = require("ipaddr.js");

function local(url) {
  return ["localhost","127.0.0.1","[::1]"].includes(url.hostname) && Number(url.port)>=1024;
}
function publicAddress(host) {
  const address=ip.parse(host);
  return address.range()==="unicast" && (address.kind()==="ipv4" || address.match(ip.parse("2000::"),3));
}
function allowed(url) {
  if(url.username || url.password) return false;
  if(local(url)) return ["http:","https:"].includes(url.protocol);
  const host=url.hostname.replace(/^\[|\]$/g,"");
  return url.protocol==="https:" && !url.port && (net.isIP(host)?publicAddress(host):host.includes("."));
}
function requestsLink(prompt) {
  return /^(?:(?:ok|please|can you|could you|just|now|and)\s+)*(?:(?:send|share|give|show|drop|resend|get|provide|paste|copy|what['’]?s|what is|where['’]?s|where is)\s+)?(?:me\s+)?(?:(?:the|a|that|my|your|local|app|live|preview|website|site|test|server|dev|project|running)\s+)*(?:url|link|address)(?:\s+(?:again|please|to (?:test|try|open)(?: it)?))?[?!. ]*$/i.test(prompt.trim());
}
function target(text,verified,requested=false) {
  const lines=text.replace(/^\s*(?:~~~|\x60{3})[\s\S]*?^(?:~~~|\x60{3}).*$/gm,"").split("\n");
  let section="";
  for(const line of lines) {
    if(/^#{1,4} /.test(line)) section=line.replace(/^#+ /,"").trim();
    const match=line.match(/https?:\/\/[^\s<>"\x60)\]]+/i);
    if(!match) continue;
    const raw=match[0].replace(/[.,;!*]+$/,"");
    const before=line.slice(0,match.index).replace(/[*_#\[\]()·↗:<>\s-]+/g," ").trim();
    const standalone=/^(?:[-+•] |\d+\. )?(?:\*{0,2}|_{1,2})(?:<https?:\/\/[^>]+>|https?:\/\/\S+|\[[^\]]+\]\(https?:\/\/\S+\))[*_.,!]*$/i.test(line.trim());
    const launch=/^(?:(?:the |your )?(?:app|website|site|preview|landing page|studio|web app) (?:is )?(?:ready|running|live)(?: at| on)?|open it here|here(?: is|[’']s)?(?: the)?(?: url| link)?|open(?: the)?(?: local)?(?: app| site| preview| website| landing page)?(?: at)?|try (?:it|the app)(?: at)?|live preview|local preview|preview|app url|test it|launch app)$/i.test(before);
    const inSteps=/^(try it|open the app|preview|live demo|test it)$/i.test(section);
    if(raw!==verified && !standalone && !requested && !launch && !(inSteps && /^(?:\d+\. )?(?:open|visit|launch|try|$)/i.test(before))) continue;
    try {
      const url=new URL(raw);
      if(allowed(url) && !url.search) return url;
    } catch {}
  }
}

function read(url,signal,limit) {
  return new Promise((resolve,reject)=>{
    const transport=url.protocol==="https:"?https:http;
    const loopback=url.hostname==="localhost";
    const req=transport.get(url,{agent:false,signal,autoSelectFamily:loopback,
      lookup(host,opts,cb){
        if(loopback) {
          const addresses=[{address:"::1",family:6},{address:"127.0.0.1",family:4}];
          return opts.all ? cb(null,addresses) : cb(null,"127.0.0.1",4);
        }
        dns.lookup(host,{family:opts.family||0},(err,address,family)=>{
          if(err || !publicAddress(address)) return cb(Error("Unavailable host"));
          cb(null,address,family);
        });
      }
    },res=>{
      const chunks=[];
      let size=0;
      res.on("error",reject);
      if(res.statusCode!==200 || Number(res.headers["content-length"])>limit) return res.destroy(Error("Unavailable preview"));
      res.on("data",chunk=>{
        size+=chunk.length;
        if(size>limit) res.destroy(Error("Preview too large"));
        else chunks.push(chunk);
      });
      res.on("end",()=>resolve({type:res.headers["content-type"]?.split(";")[0].trim().toLowerCase(),data:Buffer.concat(chunks)}));
    });
    req.on("error",reject);
  });
}

function metadata(html) {
  const {parse}=require("parse5");
  const root=parse(html).childNodes.find(n=>n.tagName==="html");
  const head=root?.childNodes.find(n=>n.tagName==="head");
  const values=new Map();
  for(const node of head?.childNodes??[]) {
    if(node.tagName==="title") values.set("title",node.childNodes[0]?.value);
    if(node.tagName==="link") {
      const {rel,href}=Object.fromEntries(node.attrs.map(a=>[a.name,a.value]));
      if(href && /(?:^|\s)icon(?:\s|$)/i.test(rel)) values.set("icon",href);
    }
    if(node.tagName!=="meta") continue;
    const attrs=Object.fromEntries(node.attrs.map(a=>[a.name,a.value]));
    const key=(attrs.property||attrs.name||"").toLowerCase();
    if(!values.has(key) && attrs.content?.trim()) values.set(key,attrs.content.trim());
  }
  const title=(values.get("og:title")||values.get("title")||"").replace(/\s+/g," ").trim().slice(0,140);
  const description=(values.get("og:description")||values.get("description")||"").replace(/\s+/g," ").slice(0,180);
  const icon=values.get("icon");
  return {title,...(description && {description}),...(icon && {icon}),image:values.get("og:image")||values.get("og:image:url")||values.get("og:image:secure_url")};
}

async function cardFor(url,signal,thumbnail) {
  try {
    const page=await read(url,signal,384*1024);
    if(page.type!=="text/html") return;
    const {title,image,description,icon}=metadata(page.data.toString());
    if(!title) return;
    const card={url:url.href,title};
    if(description) card.description=description;
    if(!image && icon) try {
      const src=new URL(icon,url);
      if(src.origin===url.origin) {
        const art=await read(src,signal,64*1024);
        if(["image/svg+xml","image/png","image/x-icon","image/webp"].includes(art.type))
          card.icon="data:"+art.type+";base64,"+art.data.toString("base64");
      }
    } catch {}
    if(image) try {
      const src=new URL(image,url);
      if(!allowed(src) || (local(src) && src.origin!==url.origin)) return card;
      const photo=await read(src,signal,3*1024*1024);
      if(!["image/png","image/jpeg","image/webp"].includes(photo.type)) return card;
      const {width,height,type}=require("image-size").imageSize(photo.data);
      if(["jpg","png","webp"].includes(type) && width*height<=6000000 && width>=64 && height>=32) {
        const jpeg=thumbnail(photo.data,width,height);
        if(jpeg?.length && jpeg.length<=120*1024) card.image="data:image/jpeg;base64,"+jpeg.toString("base64");
      }
    } catch {}
    return card;
  } catch { return undefined; }
}

module.exports={target,metadata,cardFor,requestsLink};
