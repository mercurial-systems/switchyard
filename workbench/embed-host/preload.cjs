// Reference preload for the embed contract (EMBED.md): the whole of what the renderer gets.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("verityHarnessHost", {
    version: 1,
    currentUser: { id: "founder", name: "Founder" },
    theme: "dark",
    openAgent: (agentId) => ipcRenderer.send("harness:openAgent", String(agentId)),
    notify: (event) =>
        ipcRenderer.send("harness:notify", {
            kind: String(event?.kind),
            sessionId: String(event?.sessionId),
            ...(typeof event?.title === "string" ? { title: event.title } : {}),
        }),
});
