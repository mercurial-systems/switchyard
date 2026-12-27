// Project grants come from the native picker or a confirmed session import. The renderer
// can pass opaque IDs and relative paths, never an arbitrary filesystem root.
const { createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const { basename, isAbsolute, join, parse, sep } = require("node:path");
const { homedir } = require("node:os");

function createProjects({ userData, dialog, platform=process.platform, homeRoot=homedir() }) {
  // macOS can renumber APFS devices at boot. Bind grants on the home
  // volume to their canonical path, inode and creation time instead.
  function homeDirectory(folder,stat) {
    return platform==="darwin" && folder.startsWith(homeRoot+sep) &&
      stat.dev===fs.statSync(homeRoot,{bigint:true}).dev && stat.birthtimeNs>0n;
  }
  function binding(folder,stat) {
    return homeDirectory(folder,stat) ? "home:"+stat.ino+":"+stat.birthtimeNs : stat.dev+":"+stat.ino;
  }
  const store = ctx => {
    const company = createHash("sha256").update(fs.realpathSync(ctx.home)).digest("hex");
    return join(userData, "code", company);
  };
  function grants(dir) {
    try {
      const data = JSON.parse(fs.readFileSync(join(dir, "projects.json"), "utf8"));
      if (!Array.isArray(data) || data.some(p => typeof p?.id !== "string" || !isAbsolute(p.path) || !p.identity)) throw Error();
      if(platform==="darwin" && data.some(p=>/^\d+:\d+$/.test(p.identity))) {
        const saved=fs.statSync(join(dir,"projects.json"),{bigint:true}).mtimeNs;
        const candidates=[];
        for(const item of data){
          if(!/^\d+:\d+$/.test(item.identity)) continue;
          try {
            const st=fs.lstatSync(item.path,{bigint:true});
            const [dev,ino]=item.identity.split(":");
            if(st.isDirectory() && st.ino.toString()===ino && st.birthtimeNs<=saved &&
              homeDirectory(item.path,st) && fs.realpathSync(item.path)===item.path)
              candidates.push({item,st,dev});
          } catch {} // Unavailable folders remain untrusted.
        }
        let changed=false;
        for(const {item,st,dev} of candidates){
          // A legacy grant has no birth timestamp. Require independent
          // corroboration for a changed device number before upgrading it.
          if(String(st.dev)!==dev && !candidates.some(c=>c.dev===dev && c.st.ino!==st.ino)) continue;
          item.scopeDevice=dev;
          item.identity=binding(item.path,st);
          changed=true;
        }
        if(changed)save(dir,data);
      }
      return data;
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw Error("Unable to read the project list for this company.");
    }
  }
  // Serialize the small read/modify/replace transaction in the main process.
  function save(dir, items) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = join(dir, randomUUID() + ".tmp");
    fs.writeFileSync(tmp, JSON.stringify(items), { flag: "wx", mode: 0o600 });
    try { fs.renameSync(tmp, join(dir, "projects.json")); }
    finally { fs.rmSync(tmp, { force: true }); }
  }
  const describe = p => {
    const result={ id:p.id,name:basename(p.path),path:p.path };
    // Keep existing memory/checkpoint keys. Never accept this value over IPC.
    if(p.scopeDevice)Object.defineProperty(result,"scopeDevice",{value:p.scopeDevice});
    return result;
  };
  function identity(folder) {
    const stat = fs.lstatSync(folder, { bigint: true });
    if (!stat.isDirectory() || fs.realpathSync(folder) !== folder) throw Error("Choose a local folder.");
    return binding(folder,stat);
  }
  async function pick(ctx, win) {
    const dir = store(ctx);
    const result = await dialog.showOpenDialog(win, {
      title: "Open a project", buttonLabel: "Open project", properties: ["openDirectory", "createDirectory"],
    });
    if (result.canceled || !result.filePaths.length) return null;
    const { blocked } = await import("../core/agent/tools.mjs");
    const selected = result.filePaths[0];
    if (!fs.lstatSync(selected).isDirectory()) throw Error("Select a folder directly, not a link.");
    const path = fs.realpathSync(selected);
    const data = fs.existsSync(userData) ? fs.realpathSync(userData) : userData;
    const root = parse(path).root;
    if (path === root || path === fs.realpathSync(homedir()) || path === data || path.startsWith(data + sep) || data.startsWith(path + sep)
      || path.slice(root.length).split(sep).some(blocked)) throw Error("Choose a project folder outside protected locations.");
    return grant(dir,path,identity(path));
  }
  function grant(dir,path,key) {
    const items = grants(dir);
    const old = items.find(p => p.path === path && p.identity === key);
    const project = old ?? { id:randomUUID(), path, identity:key };
    if(key.startsWith("home:")&&!old) project.scopeDevice=String(fs.lstatSync(path,{bigint:true}).dev);
    save(dir, [project, ...items.filter(p => p.path !== path)]);
    return describe(project);
  }
  // Only main can supply this path, taken from the selected transcript.
  // Bind the confirmation to the same directory inode even across a long replay.
  async function importTarget(ctx,cwd) {
    const {blocked}=await import("../core/agent/tools.mjs");
    const dir=store(ctx);
    const home=fs.realpathSync(homedir());
    const data=fs.realpathSync(userData);
    if(typeof cwd==="string" && isAbsolute(cwd)) {
      try {
        const key=identity(cwd);
        const known=grants(dir).find(p=>p.path===cwd && p.identity===key);
        const parts=cwd.slice(home.length+1).split(sep);
        const local=cwd.startsWith(home+sep) && !parts.some(s=>s.startsWith(".") || blocked(s)) &&
          !["Library","AppData"].includes(parts[0]) && !cwd.startsWith(data+sep) && cwd!==data &&
          !data.startsWith(cwd+sep) && !(parts.length===1 && ["Downloads","Desktop","Documents"].includes(parts[0]));
        if(known || local) return {path:cwd,commit(){
          if(identity(cwd)!==key) throw Error("Project changed. Select the session again.");
          if(known && !grants(dir).some(p=>p.id===known.id)) throw Error("Project closed.");
          return known?describe(known):grant(dir,cwd,key);
        }};
      } catch { /* No usable original folder. Import into an empty workspace. */ }
    }
    return {path:null,commit(){
      const base=join(dir,"imports");
      fs.mkdirSync(base,{recursive:true,mode:0o700});
      identity(base);
      const path=fs.mkdtempSync(join(base,"Session-"));
      return grant(dir,path,identity(path));
    }};
  }
  async function get(ctx, projectId) {
    const project = grants(store(ctx)).find(p => p.id === projectId);
    if (!project) throw Error("Open a project in the current company.");
    // A replacement directory or symlink must be granted separately.
    try {
      if (identity(project.path) === project.identity) return describe(project);
    } catch { /* renamed, moved, replaced, offline or inaccessible */ }
    throw Error("This project has moved or is unavailable. Open the folder again.");
  }
  async function forget(ctx, projectId) {
    const dir = store(ctx);
    save(dir, grants(dir).filter(p => p.id !== projectId));
  }
  async function inspect(ctx, op, args) {
    const { inspectProject } = await import("../core/agent/projects.mjs");
    const project = await get(ctx, args.projectId);
    const result = await inspectProject(project.path, op, args);
    await get(ctx, project.id); // Discard pending results after a grant is removed.
    return result;
  }
  return { list: async ctx => grants(store(ctx)).map(describe), pick, importTarget, get, forget, inspect };
}

module.exports = { createProjects };

// Only the user-facing project instructions editor can use this fixed filename.
// Never follow a link, overwrite an unseen revision, or use a partial preview.
function instructions(project,update) {
  const file=join(project.path,"AGENTS.md");
  const max=512*1024;
  const conflict="AGENTS.md changed on disk. Copy your edits and reopen Instructions.";
  function snapshot(){
    let stat;
    try{stat=fs.lstatSync(file);}catch(e){if(e.code==="ENOENT")return {text:"",revision:null};throw e;}
    if(!stat.isFile()||stat.nlink!==1||stat.size>max)throw Error("Open this file in an external editor.");
    const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
    try{
      const current=fs.fstatSync(fd);
      if(current.dev!==stat.dev||current.ino!==stat.ino||current.size!==stat.size)throw Error(conflict);
      const data=Buffer.alloc(stat.size);
      if(fs.readSync(fd,data)!==stat.size||data.includes(0))throw Error("Could not read AGENTS.md as text.");
      const text=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(data);
      return {text,revision:createHash("sha256").update(data).digest("hex"),mode:stat.mode&0o777};
    }finally{fs.closeSync(fd);}
  }
  const prior=snapshot();
  if(!update)return {text:prior.text,revision:prior.revision};
  if(update.revision!==prior.revision)throw Error(conflict);
  if(typeof update.text!=="string"||update.text.includes("\0")||Buffer.byteLength(update.text)>max)throw Error("Save plain text up to 512 KiB.");
  const tmp=join(project.path,".instructions-"+randomUUID());
  const fd=fs.openSync(tmp,"wx",0o600);
  try{
    try{fs.writeFileSync(fd,update.text);fs.fchmodSync(fd,prior.mode??0o600);}finally{fs.closeSync(fd);}
    if(snapshot().revision!==prior.revision)throw Error(conflict);
    if(prior.revision===null)fs.linkSync(tmp,file);
    else fs.renameSync(tmp,file);
  }finally{fs.rmSync(tmp,{force:true});}
  return true;
}
module.exports.instructions=instructions;
