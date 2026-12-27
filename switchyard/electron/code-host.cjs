// Only the current shell document can open a folder or run coding tools.
// Project grants, provider credentials and session storage stay in main.
const { ipcMain, dialog } = require("electron");
const approval=require("./code-approval.cjs");
const { createProjects } = require("./code-projects.cjs");
const { create } = require("./code.cjs");
const { checkWebsite } = require("./code-web-check.cjs");

exports.register = ({ userData, active, hx, canRun, canWrite, onRelease }) => {
  const projects = createProjects({ userData, dialog });
  const sessions = create({ userData, active, hx, projects, canRun, onRelease, checkWebsite,
    send: (ctx, change) => ctx.send("switchyard:code:change", change) });
  const browser = require("./code-browser.cjs").create();
  const terminal = require("./code-terminal.cjs").create();
  let shell;
  function closeTools() {
    if(shell) approval.close(shell.win);
    shell?.login.cancel();
    browser.close();
    if (shell) terminal.close(shell);
  }
  const revoking = new Set();
  const trusted = (e, doc) => doc && shell === doc && doc.ctx === active()
    && doc.win.webContents === e.sender && e.senderFrame === e.sender.mainFrame;

  function registerWindow(win, url) {
    const contents = win.webContents;
    const expected = new URL(url).href.split("#")[0];
    const retire = () => {
      if (shell?.win !== win) return;
      closeTools();
      shell = null;
    };
    contents.on("render-process-gone", retire);
    contents.on("did-start-navigation", event => {
      if (event.isMainFrame && !event.isSameDocument) retire();
    });
    contents.on("did-navigate", (_, target) => {
      if (target.split("#")[0] === expected) shell = { win, ctx: active(), grants: new Map(), login: require("./code-login.cjs").create() };
    });
    win.once("closed", retire);
  }

  ipcMain.handle("switchyard:code", async (event, op, args = {}) => {
    const doc = shell;
    if (!trusted(event, doc)) throw Error("Open Code in the current Switchyard window.");
    if (!args || typeof args !== "object" || Array.isArray(args)) throw Error("Invalid request.");
    const { ctx, win } = doc;
    const readingMemory = op==="memory" && (args.action===undefined || args.action==="get");
    if (!canWrite && !readingMemory && !["state", "projects", "thread", "threadSummary", "earlier", "preview", "tree", "read", "search", "changes", "diff"].includes(op)) {
      throw Error("Read-only test window.");
    }
    let result;
    switch (op) {
      case "cancelLogin": {
        if (typeof args.id!=="string" || !args.id) throw Error("Choose a session.");
        doc.login.cancel(args.id);
        break;
      }
      case "login": {
        const thread=await sessions.invoke(ctx,"thread",{id:args.id},{grants:doc.grants});
        await doc.login.start(thread,{
          engineForSession:()=>hx.engineForSession(),
          current:()=>trusted(event,doc) && !revoking.has(thread.projectId),
          notify:id=>ctx.send("switchyard:code:change",{id}),
          focus:()=>{
            doc.grants.delete(thread.id);
            if (win.isMinimized()) win.restore();
            win.show();
            if (process.platform==="darwin") require("electron").app.focus({steal:true});
            win.focus();
          },
        },args.mode);
        break;
      }
      case "instructions": {
        const project=await projects.get(ctx,args.projectId);
        if(!trusted(event,doc)||revoking.has(project.id))throw Error("This project has closed.");
        const {instructions}=require("./code-projects.cjs");
        if(args.action==="save"){
          const choice=await approval.show(win,{
            topic:"Project instructions",project:project.path,type:"question",
            buttons:["Cancel","Save instructions"],defaultId:1,cancelId:0,
            message:"Save AGENTS.md in "+project.name+"?",
            detail:"This changes the project instructions shared by coding tools in this folder.",
          });
          if(choice.response!==1)throw Error("Save canceled. Your edits are still here.");
          const current=await projects.get(ctx,args.projectId);
          if(!trusted(event,doc)||revoking.has(project.id)||current.path!==project.path)throw Error("Project changed.");
          result=instructions(current,args);
        }else result=instructions(project);
        break;
      }
      case "projects": result = await projects.list(ctx); break;
      case "pick": result = await projects.pick(ctx, win); break;
      case "forget": {
        if (typeof args.projectId !== "string" || !args.projectId) throw Error("Choose a project.");
        if (sessions.busy(ctx.home, args.projectId)) throw Error("Stop this project’s sessions first.");
        if (revoking.has(args.projectId)) throw Error("Already removing the folder.");
        revoking.add(args.projectId);
        try {
          await projects.forget(ctx, args.projectId);
          sessions.dropPreviews(ctx, args.projectId);
          browser.close(ctx, args.projectId);
          terminal.close(doc, args.projectId);
          sessions.forgetMemory(ctx, args.projectId);
        }
        finally { revoking.delete(args.projectId); }
        break;
      }
      case "browser": {
        let project;
        if (!["hide","close"].includes(args.action)) {
          // A standalone web tab has no filesystem grant. Local previews still need one.
          if(args.projectId!==":web" || args.action==="local") project = await projects.get(ctx, args.projectId);
          if (!trusted(event, doc) || revoking.has(args.projectId)) throw Error("This project has closed.");
        }
        result = await browser.invoke(win, ctx, args, project);
        approval.raise(win);
        break;
      }
      case "terminal": {
        result = await terminal.invoke(doc, args, {
          getProject: () => projects.get(ctx, args.projectId),
          current: () => trusted(event, doc) && !revoking.has(args.projectId) && canRun(),
          confirm: async project => {
            const choice = await approval.show(win,{
              topic:"Terminal",project:project.path,
              type: "warning", buttons: ["Cancel", "Open terminal"], defaultId: 0, cancelId: 0,
              message: "Open a shell in " + project.name + "?",
              detail: "The terminal runs as you, with access to files and the network. Shell startup scripts may run. This does not change the coding agent’s permissions.",
            });
            return choice.response === 1 && trusted(event, doc);
          },
        });
        break;
      }
      case "tree": case "read": case "search": case "changes": case "diff":
        result = await projects.inspect(ctx, op, args); break;
      case "retarget": case "importSources": case "importList": case "importTarget": case "importSession":
      case "insights": case "workerPreview": case "preview": case "send": case "state": case "threadSummary": case "thread": case "recall": case "earlier": case "answer": case "stop":
      case "prepareSwarm": case "cancelSwarm": case "lowerAccess": case "profile": case "steer": case "organize": case "rename": case "deleteClosed": case "delete": case "resume": case "memory":
        if (["send","prepareSwarm","resume","memory","recall"].includes(op) && revoking.has(args.projectId)) throw Error("Removing this folder.");
        // The fourth argument stays in main. A renderer cannot send an
        // approval or carry one to a different shell document.
        result = await sessions.invoke(ctx, op, args, {
          grants: doc.grants,
          pickFolder:()=>projects.pick(ctx,win),
          current: () => trusted(event, doc) && !revoking.has(args.projectId),
          confirmDependencies: async (project,mode)=>{
            const choice=await approval.show(win,{
              topic:"Verification",project:project.path,
              type:"question",buttons:["Cancel","Restore & verify"],defaultId:0,cancelId:0,
              message:mode==="resolve"?"Resolve new project dependencies?":"Restore dependencies?",
              detail:mode==="resolve"?"Bun will resolve the new project’s package versions, add bun.lock to the proposed changes and install dependencies for verification in a temporary folder. Install scripts stay off.":"Bun may download packages listed in bun.lock to run checks in a temporary folder. Install scripts stay off and your project files stay untouched."
            });
            return choice.response===1 && trusted(event,doc);
          },
          confirmProfile: async ({project,provider,model,teammate,access}) => {
            const choice=await approval.show(win,{
              topic:"Model switch",project:project.path,identity:teammate,
              type:"warning",buttons:["Cancel","Switch"],defaultId:0,cancelId:0,
              message:"Use "+provider+" · "+(model || "Default")+" for upcoming requests?",
              detail:teammate+" will use "+access.replaceAll("_"," ")+
                ". Task context, previous messages and project data may be shared with this provider. Running requests keep their settings.",
            });
            return choice.response===1 && trusted(event,doc);
          },
          confirmRecovery: async ({project,provider,prompt}) => {
            const choice = await approval.show(win,{
              topic:"Review",project:project.path,request:prompt.slice(0,240)+(prompt.length>240?"…":""),
              type:"warning", buttons:["Cancel","Review interruption"], defaultId:0, cancelId:0,
              message:"Start a new review with " + provider + "?",
              detail:[
                "Switchyard will ask the external agent to inspect the current files and report what remains. The agent controls its own tools and file access. Switchyard cannot enforce read-only access.",
                "Previous approvals have expired. You’ll be asked about each new permission request.",
              ].join("\n\n"),
            });
            return choice.response===1 && trusted(event,doc);
          },
          confirm: async ({ project, provider, model, teammate, prompt, swarm, preparing, shareImages, directImages, deepBuild, tryForms, specialists }) => {
            const choice = await approval.show(win,{
              topic:"Permissions",project:project.path,identity:[teammate,provider,model].filter(Boolean).join(" · "),request:prompt.slice(0,240)+(prompt.length>240?"…":""),
              type: "warning", buttons: ["Cancel", "Allow full access"], defaultId: 0, cancelId: 0,
              megaCook: !!(preparing || swarm),
              message: preparing || swarm ? "You're Gonna Mega Cook? with full access?" : deepBuild ? "Run Deep build with full access?" : "Allow full access for this Code session?",
              detail: [
                "This agent can run commands as you, read or change files outside the project, and use the network without further approval. Only continue if you trust the project and agent.",
                ...(swarm?.labels ? ["Team for this request\n"+swarm.labels.join("\n")+"\nEach selected provider can receive the request, project context, attachments and connected tool data. Each uses its own account and billing."] : []),
                ...(preparing ? ["Mega Cook starts only when you send your next message. You can keep editing your prompt. For this turn, Bun may download locked dependencies or resolve versions for a new project and include the generated bun.lock in the proposed changes. Verification runs in a temporary folder with dependency install scripts disabled."] : []),
                ...(swarm ? ["When Review websites is on, creative web tasks can use extra model calls to build and compare alternatives and refine the winner. Only recent numeric style measurements are remembered locally for this company and provider. This turn can use up to 48 workers plus planning, team leads, conflict resolution and review, with up to "+swarm.width+" simultaneous sessions. Company concurrency, plan pause, time and spending limits do not apply to Mega Cook. Models on the same account share its quota. "+(swarm.tokenLimit?"Mega Cook stops at "+swarm.tokenLimit+" reported tokens. In-flight usage can exceed this threshold.":"Mega Cook has no token or spending limit.")+" It has no hard spending limit and can incur charges on metered plans. Switchyard uses temporary Git worktrees, runs checks and applies the reviewed patch to your folder. No repository will be created there. Worktrees do not sandbox commands."] : []),
                ...(deepBuild ? ["Deep build applies only to this turn. One build and up to three review and repair passes use your ACP agent’s quota. Allow up to six additional token-cutoff continuations and two extra repairs for failing checks." +
                  (specialists ? " Two additional specialist sessions can receive project excerpts and use more quota." : "")] : []),
                ...(tryForms ? ["Try forms offline applies only to this turn. Switchyard may submit forms to create new records with synthetic data in a disposable Chromium session. This can trigger page scripts. The preview blocks external requests."] : []),
                ...(shareImages ? ["For website work, Code may send desktop and mobile screenshots of the project to " + provider + " for review. Screenshots can include private project content." +
                  (directImages ? " Image sharing applies only to this turn." : "")] : []),
                "Full access stays on for this session across app restarts. Choose Read only or Allow edits to turn it off. Switchyard’s company Stop does not stop Code. Use Stop in Code to interrupt it.",
              ].join("\n\n"),
            });
            return choice.response === 1 && trusted(event,doc);
          },
        });
        break;
      default: throw Error("Unknown Code operation.");
    }
    if (!trusted(event, doc)) throw Error("The active company changed.");
    if (op==="thread") result.login=doc.login.status(result);
    return result;
  });
  return { ...sessions, registerWindow, closeTools,
    shutdown() { closeTools(); return sessions.shutdown(); },
  };
};
