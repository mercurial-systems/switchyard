// The renderer's whole bridge (window.switchyard). Every call is validated again in main.cjs; nothing here touches disk.
const { contextBridge, ipcRenderer, webUtils } = require("electron");

const listen = (channel, withPayload) => (cb) => {
  const f = (_e, m) => cb(withPayload ? m : undefined);
  ipcRenderer.on(channel, f);
  return () => ipcRenderer.removeListener(channel, f);
};

const ACCOUNT_OPS = new Set(["state", "createWallet", "importWallet", "signIn", "signOut", "rename", "setEmail", "unlink", "revealSecret", "cancel", "google", "github", "githubStart", "githubWait"]);
const CONN_OPS = new Set(["state", "connect", "reconnect", "disconnect", "toggle", "test", "cancel", "search", "tools"]);
const INTAKE_OPS = new Set(["pick", "stage", "list", "show", "github", "think", "apply"]);
const BROWSER_OPS = new Set(["state", "show", "go", "nav", "close", "enable", "clear", "set", "newtab"]);
const DRIVE_OPS = new Set(["list", "open", "usage", "reveal"]);
const ARCHIVE_OPS = new Set(["plan", "export", "reveal", "pick", "inspect", "restore", "companies", "open", "create"]);
const ORG_OPS = new Set(["library", "addDepartment", "hire", "jobs", "hireJob"]);
const GATEWAY_OPS = new Set(["state", "slackManifest", "add", "remove", "set", "unpair", "pair", "retry", "test", "signalLink", "openPrivacy", "alwaysOn"]);
const BRIDGE_OPS = new Set(["state", "add", "setup", "key", "connect", "remove", "set", "server", "tailscale", "quick", "test"]);
const MODEL_OPS = new Set(["state", "scan", "enable", "disable", "findModels", "apply"]);

contextBridge.exposeInMainWorld("switchyard", {
  load: () => ipcRenderer.invoke("switchyard:load"),
  append: (type, data) => ipcRenderer.invoke("switchyard:append", { type, data }),
  readFile: (path) => ipcRenderer.invoke("switchyard:readFile", String(path ?? "")),
  listDir: (path) => ipcRenderer.invoke("switchyard:listDir", String(path ?? "")),
  runStart: (opts) => ipcRenderer.invoke("switchyard:run:start", opts ?? {}),
  runStop: (runId) => ipcRenderer.invoke("switchyard:run:stop", String(runId ?? "")),
  runList: () => ipcRenderer.invoke("switchyard:run:list"),
  runLog: (runId) => ipcRenderer.invoke("switchyard:run:log", { runId: String(runId ?? "") }),
  queueStart: (department) => ipcRenderer.invoke("switchyard:queue:start", { department: String(department ?? "") }),
  // The master STOP: records autonomy.paused and stops every session in every department (electron/main.cjs).
  stopAll: (from) => ipcRenderer.invoke("switchyard:stopAll", { from: String(from ?? "") }),
  openPath: (path) => ipcRenderer.invoke("switchyard:openPath", String(path ?? "")),
  info: () => ipcRenderer.invoke("switchyard:info"),
  // First run: a folder with no company yet (electron/setup.cjs).
  setupOptions: () => ipcRenderer.invoke("switchyard:setup:options"),
  setupDraft: (answers) => ipcRenderer.invoke("switchyard:setup:draft", answers ?? {}),
  setupTailor: (answers) => ipcRenderer.invoke("switchyard:setup:tailor", answers ?? {}),
  setupCreate: (plan) => ipcRenderer.invoke("switchyard:setup:create", plan ?? {}),
  // The founder's account on this computer (electron/account.cjs), the connections store (electron/connections.cjs)
  // and the model providers (electron/providers.cjs). One door each: op is checked against the list here and in main.
  account: (op, arg) => (ACCOUNT_OPS.has(op) ? ipcRenderer.invoke(`switchyard:account:${op}`, arg ?? {}) : Promise.reject(new Error("unknown account call"))),
  onAccount: listen("switchyard:account:update", true),
  memory: (op, arg) => (["state", "set", "review"].includes(op) ? ipcRenderer.invoke(`switchyard:memory:${op}`, arg ?? {}) : Promise.reject(new Error("unknown memory call"))),
  onMemory: listen("switchyard:memory:changed", true),
  connections: (op, arg) => (CONN_OPS.has(op) ? ipcRenderer.invoke(`switchyard:conn:${op}`, arg ?? {}) : Promise.reject(new Error("unknown connections call"))),
  onConnections: listen("switchyard:conn:update", true),
  onConnectionUsed: listen("switchyard:conn:used", true),
  intake: (op, arg) => (INTAKE_OPS.has(op) ? ipcRenderer.invoke(`switchyard:intake:${op}`, arg) : Promise.reject(new Error("unknown import call"))),
  onIntakeChanged: listen("switchyard:intake:changed", true),
  pathFor: (file) => { try { return webUtils.getPathForFile(file); } catch { return ""; } },
  browser: (op, arg) => (BROWSER_OPS.has(op) ? ipcRenderer.invoke(`switchyard:browser:${op}`, arg) : Promise.reject(new Error("unknown browser call"))),
  onBrowserChanged: listen("switchyard:browser:changed", true),
  archive: (op, arg) => (ARCHIVE_OPS.has(op) ? ipcRenderer.invoke(`switchyard:archive:${op}`, arg) : Promise.reject(new Error("unknown export call"))),
  onMenu: listen("switchyard:menu", true),
  drive: (op, arg) => (DRIVE_OPS.has(op) ? ipcRenderer.invoke(`switchyard:drive:${op}`, arg) : Promise.reject(new Error("unknown drive call"))),
  org: (op, arg) => (ORG_OPS.has(op) ? ipcRenderer.invoke(`switchyard:org:${op}`, arg) : Promise.reject(new Error("unknown call"))),
  // Your agents (electron/bridge.cjs): Hermes, OpenClaw, Grok, Claude, ChatGPT or any MCP client reaching this company.
  bridge: (op, arg) => (BRIDGE_OPS.has(op) ? ipcRenderer.invoke(`switchyard:bridge:${op}`, arg ?? {}) : Promise.reject(new Error("unknown agents call"))),
  onBridge: listen("switchyard:bridge:changed", false),
  // Messaging (electron/gateway.cjs): the founder's own Telegram, Discord, Slack, iMessage and Signal.
  gateway: (op, arg) => (GATEWAY_OPS.has(op) ? ipcRenderer.invoke(`switchyard:gateway:${op}`, arg ?? {}) : Promise.reject(new Error("unknown messaging call"))),
  onGateway: listen("switchyard:gateway:changed", false),
  // Outside work (electron/outside.cjs): the founder's own Claude Code, Codex, Cursor and Gemini sessions, kept in step with the tasks.
  outside: (op, arg) => (["state", "folders", "pick", "set", "sync", "apply", "dismiss", "stop"].includes(op) ? ipcRenderer.invoke(`switchyard:outside:${op}`, arg ?? {}) : Promise.reject(new Error("unknown call"))),
  onOutside: listen("switchyard:outside:update", true),
  // Another startup is on screen now (main.cjs switchTo): the window reloads into it.
  onCompany: listen("switchyard:company", true),
  models: (op, arg) => (MODEL_OPS.has(op) ? ipcRenderer.invoke(`switchyard:models:${op}`, arg ?? {}) : Promise.reject(new Error("unknown models call"))),
  onModels: listen("switchyard:models:update", true),
  onChanged: listen("switchyard:changed", false),
  onRunLine: listen("switchyard:run:line", true),
  onRunUsage: listen("switchyard:run:usage", true),
  // Verity Harness: engine status, sign-ins, and where the Workbench view sits over this window (electron/harness.cjs).
  harnessStatus: () => ipcRenderer.invoke("switchyard:harness:status"),
  harnessProviders: () => ipcRenderer.invoke("switchyard:harness:providers"),
  harnessRestart: () => ipcRenderer.invoke("switchyard:harness:restart"),
  harnessShow: (bounds, hash) => ipcRenderer.send("switchyard:harness:show", { bounds, hash: String(hash ?? "") }),
  harnessHide: () => ipcRenderer.send("switchyard:harness:hide"),
  harnessCast: (cast) => ipcRenderer.send("switchyard:harness:cast", cast),
  onHarnessState: listen("switchyard:harness:state", true),
  onHarnessNotice: listen("switchyard:harness:notice", true),
  onNavigate: listen("switchyard:navigate", true),
  // The founder's assistant in the Founder's Office (electron/assistant.cjs).
  assistantState: () => ipcRenderer.invoke("switchyard:assistant:state"),
  assistantSend: (text) => ipcRenderer.invoke("switchyard:assistant:send", { text: String(text ?? "") }),
  assistantStop: () => ipcRenderer.invoke("switchyard:assistant:stop"),
  assistantSignIn: () => ipcRenderer.invoke("switchyard:assistant:signIn"),
  assistantReset: () => ipcRenderer.invoke("switchyard:assistant:reset"),
  // the conversations: op is list, search { q }, open { id }, rename { id, title }, pin { id, pinned }, remove { id }
  assistantChats: (op, arg) => (["list", "search", "open", "rename", "pin", "remove"].includes(op) ? ipcRenderer.invoke("switchyard:assistant:chats", { ...(arg ?? {}), op }) : Promise.reject(new Error("unknown call"))),
  assistantApply: (messageId, index) => ipcRenderer.invoke("switchyard:assistant:apply", { messageId: String(messageId ?? ""), index: Number(index) }),
  assistantPlan: () => ipcRenderer.invoke("switchyard:assistant:plan"),
  onAssistant: listen("switchyard:assistant:update", true),
});

// sessions (Review Room): the Sessions tab's one extra read (electron/main.cjs, same block name).
contextBridge.exposeInMainWorld("switchyardSessions", { questions: (ids) => ipcRenderer.invoke("switchyard:sessions:questions", Array.isArray(ids) ? ids.map(String).slice(0, 32) : []) });
