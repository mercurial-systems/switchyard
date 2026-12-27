// Private, display-only Code scrollback. The thread snapshot is the manifest:
// a page is readable only once its end offset has been atomically committed.
// A crash while writing pages leaves the old snapshot intact. A retry may
// overwrite orphan pages but never one referenced by the previous manifest.
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const pageCount = 128, pageBytes = 256 * 1024;
const headCount = 512, headBytes = 1024 * 1024;
// One answer may contain up to 512,000 characters, including JSON escapes.
const maxPageBytes = 4 * 1024 * 1024;

function validPages(ends = []) {
  return Array.isArray(ends) && ends.every((end,i)=>{
    const count = end - (ends[i-1] ?? 0);
    return Number.isSafeInteger(end) && count>0 && count<=pageCount;
  });
}

function replace(dest, data, flush = false) {
  const temp = dest + "." + randomUUID() + ".tmp";
  try {
    fs.writeFileSync(temp, JSON.stringify(data), {mode:0o600,flag:"wx",flush});
    fs.renameSync(temp,dest);
  } finally { fs.rmSync(temp, {force:true}); }
}

function directory(file,create) {
  const dir = file + ".pages";
  if (create && !fs.existsSync(dir)) fs.mkdirSync(dir,{mode:0o700});
  if (!fs.lstatSync(dir).isDirectory()) throw Error("Invalid Code scrollback folder.");
  return dir;
}

// Rotate only between turns: event objects and their indices are live while
// tools stream. Keep half the head budget to leave space for new turns.
function stage(file,t) {
  const {events} = t;
  if (events.length < 2 || (events.length <= headCount && Buffer.byteLength(JSON.stringify(events)) <= headBytes)) return t;
  const dir = directory(file,true);
  const ends = [...(t.pageEnds ?? [])];
  const base = ends.at(-1) ?? 0;
  const sizes = events.map(event=>Buffer.byteLength(JSON.stringify(event))+1);
  let cut = events.length, bytes = 1;
  while (cut > 0 && events.length-cut < headCount/2) {
    if (cut < events.length && bytes + sizes[cut-1] > headBytes/2) break;
    bytes += sizes[--cut];
  }
  for (let start=0; start<cut;) {
    // Never split one message or a tool record, even for a long answer.
    let end = start+1, size = sizes[start]+1;
    while (end < cut && end-start < pageCount && size + sizes[end] <= pageBytes) size += sizes[end++];
    if (size > maxPageBytes) throw Error("Code scrollback event is too large.");
    replace(path.join(dir, String(base+end)),events.slice(start,end),true);
    ends.push(base+end);
    start = end;
  }
  return {...t,events:events.slice(cut),pageEnds:ends};
}

function earlier(file,{pageEnds = []},before = pageEnds.at(-1) ?? 0) {
  if (before === 0) return {events:[],earlier:0};
  const index = pageEnds.indexOf(before);
  if (!Number.isSafeInteger(before) || before < 1 || index < 0) throw Error("Invalid Code scrollback position.");
  const earlier = pageEnds[index-1] ?? 0;
  const source = path.join(directory(file,false), String(before));
  const stat = fs.lstatSync(source);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > maxPageBytes) throw Error("Invalid Code scrollback file.");
  const events = JSON.parse(fs.readFileSync(source,"utf8"));
  if (!Array.isArray(events) || events.length > pageCount || events.length !== before-earlier) {
    throw Error("Invalid Code scrollback page.");
  }
  return {events,earlier};
}

function remove(file) { fs.rmSync(file + ".pages",{force:true,recursive:true}); }

module.exports = { validPages, replace, stage, earlier, remove };
