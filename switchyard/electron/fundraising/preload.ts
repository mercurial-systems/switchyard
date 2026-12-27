import { contextBridge, ipcRenderer } from "electron";
import type { AppEvent, RunwayBridge } from "@shared/contracts";

const invoke = <T>(channel: string, ...args: unknown[]): Promise<T> =>
    ipcRenderer.invoke("switchyard:fundraising", channel, ...args) as Promise<T>;

const bridge: RunwayBridge = {
    bootstrap: () => invoke("app.bootstrap"),
    rescanAgents: () => invoke("agents.rescan"),
    completeOnboarding: (agentId) => invoke("app.completeOnboarding", agentId),
    openLoginTerminal: (agentId) => invoke("agents.openLoginTerminal", agentId),
    openInstallLink: (agentId) => invoke("agents.openInstallLink", agentId),
    createSession: (request) => invoke("sessions.create", request),
    getSession: (sessionId) => invoke("sessions.get", sessionId),
    sendMessage: (request) => invoke("sessions.send", request),
    abortSession: (sessionId) => invoke("sessions.abort", sessionId),
    answerQuestion: (request) => invoke("sessions.answerQuestion", request),
    domainSnapshot: () => invoke("domain.snapshot"),
    updateProfile: (patch) => invoke("domain.updateProfile", patch),
    updateRaise: (patch) => invoke("domain.updateRaise", patch),
    upsertMetric: (metric) => invoke("domain.upsertMetric", metric),
    deleteMetric: (name) => invoke("domain.deleteMetric", name),
    decideApproval: (request) => invoke("approvals.decide", request),
    listAudit: () => invoke("audit.list"),
    settings: {
        setDefaultAgent: (agentId) => invoke("settings.setDefaultAgent", agentId),
        update: (patch) => invoke("settings.update", patch),
        status: () => invoke("settings.status"),
        exportAudit: (format) => invoke("settings.exportAudit", format),
        exportBackup: (passphrase) => invoke("settings.exportBackup", passphrase),
        revealData: () => invoke("settings.revealData"),
    },
    browserState: () => invoke("browser.state"),
    setBrowserBounds: (bounds) => invoke("browser.setBounds", bounds),
    browserTakeOver: () => invoke("browser.takeOver"),
    browserHandBack: () => invoke("browser.handBack"),
    browserSelectTab: (tabId) => invoke("browser.selectTab", tabId),
    browserCloseTab: (tabId) => invoke("browser.closeTab", tabId),
    graph: {
        snapshot: () => invoke("graph.snapshot"),
        importTargets: (text) => invoke("graph.importTargets",text),
        importContacts: (request) => invoke("graph.importContacts", request),
    },
    pipeline: {
        snapshot: () => invoke("pipeline.snapshot"),
        add: (input) => invoke("pipeline.add", input),
        move: (input) => invoke("pipeline.move", input),
        update: (input) => invoke("pipeline.update", input),
        log: (input) => invoke("pipeline.log", input),
        saveDraft: (input) => invoke("outreach.save", input),
        requestSend: (input) => invoke("outreach.requestSend", input),
        markSent: (draftId) => invoke("outreach.markSent", draftId),
    },
    dataroom: {
        snapshot: () => invoke("dataroom.snapshot"),
        upload: (input) => invoke("dataroom.upload", input),
        replace: (input) => invoke("dataroom.replace", input),
        rename: (input) => invoke("dataroom.rename", input),
        move: (input) => invoke("dataroom.move", input),
        remove: (id) => invoke("dataroom.remove", id),
        preview: (id) => invoke("dataroom.preview", id),
        saveCopy: (id) => invoke("dataroom.saveCopy", id),
        fileDeckExport: (name) => invoke("dataroom.fileDeckExport", name),
        requestShare: (input) => invoke("dataroom.requestShare", input),
    },
    applications: {
        snapshot: () => invoke("applications.snapshot"),
        setAnswer: (input) => invoke("applications.setAnswer", input),
        setOutcome: (input) => invoke("applications.setOutcome", input),
        remove: (id) => invoke("applications.remove", id),
    },
    deckList: () => invoke("deck.list"),
    deckCreate: (input) => invoke("deck.create", input),
    deckDelete: (deckId) => invoke("deck.delete", deckId),
    deckState: (deckId) => invoke("deck.state", deckId),
    deckAction: (deckId, action) => invoke("deck.action", deckId, action),
    deckVersion: (deckId, version) => invoke("deck.version", deckId, version),
    uploadDeckAsset: (input) => invoke("deck.uploadAsset", input),
    deckExport: (deckId, format) => invoke("deck.export", deckId, format),
    deckExports: () => invoke("deck.exports"),
    revealExport: (name) => invoke("deck.revealExport", name),
    openExport: (name) => invoke("deck.openExport", name),
    shares: () => invoke("share.list"),
    requestShare: (input) => invoke("share.request", input),
    narrowShare: (input) => invoke("share.narrow", input),
    revokeShare: (shareId) => invoke("share.revoke", shareId),
    copyShareLink: (shareId) => invoke("share.copyLink", shareId),
    subscribe(listener) {
        const receive = (_event: Electron.IpcRendererEvent, value: AppEvent) => listener(value);
        ipcRenderer.on("switchyard:fundraising:event", receive);
        return () => ipcRenderer.removeListener("switchyard:fundraising:event", receive);
    },
};

if (process.argv.includes("--switchyard-print")) {
    contextBridge.exposeInMainWorld("runway", {
        deckVersion: () => ipcRenderer.invoke("switchyard:print-deck"),
    });
} else {
    contextBridge.exposeInMainWorld("runway", bridge);
    let enabled=true;
    ipcRenderer.on("raise:cursors",(_e,on:boolean)=>{
        enabled=on;
        window.dispatchEvent(new CustomEvent("yard-cursors",{detail:on}));
    });
    contextBridge.exposeInMainWorld("yard",{
        knowledge:()=>invoke("raise:knowledge"),
        roster:()=>invoke("raise:staff"),
        ask:(question:unknown)=>invoke("raise:ask",question),
        enabled:()=>enabled,
        listen:(cb:(event:unknown)=>void)=>{
            const receive=(_e:unknown,event:unknown)=>cb(event);
            ipcRenderer.on("switchyard:raise:activity",receive);
            return ()=>ipcRenderer.removeListener("switchyard:raise:activity",receive);
        }
    });
}
