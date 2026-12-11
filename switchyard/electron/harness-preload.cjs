// The Workbench page's whole bridge (workbench/EMBED.md): window.verityHarnessHost. Arguments come from the page, so
// they are coerced and clipped here and checked again in electron/harness.cjs.
const { contextBridge, ipcRenderer } = require("electron");

const s = (v, n) => String(v ?? "").slice(0, n);
const founder = (process.argv.find((a) => a.startsWith("--switchyard-founder=")) ?? "").slice(21) || "founder";
contextBridge.exposeInMainWorld("verityHarnessHost", Object.freeze({
  version: 1,
  // ponytail: the Switchyard app is the founder's; the id is the roster's founder id, handed over by electron/harness.cjs.
  currentUser: Object.freeze({ id: founder, name: "The founder" }),
  theme: "dark",
  openAgent: (sessionId) => ipcRenderer.send("harness:openAgent", s(sessionId, 128)),
  notify: (e) => ipcRenderer.send("harness:notify", { kind: e?.kind === "question" ? "question" : "finished", sessionId: s(e?.sessionId, 128), ...(typeof e?.title === "string" ? { title: s(e.title, 200) } : {}) }),
}));
