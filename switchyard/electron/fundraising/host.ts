import type { AgentId, AgentStatus, ModelOption } from "@shared/contracts";
import { session, type IpcMain, type IpcMainInvokeEvent, type WebContents } from "electron";

// Each startup gets a private handler table. The trusted Switchyard shell
// dispatches to the active one only after validating the sender and company.
export let scope = "";
type Handler = Parameters<IpcMain["handle"]>[1];
const handlers = new Map<string, Handler>();
export const hostIpc = {
    handle(channel: string, handler: Handler) {
        if (handlers.has(channel)) throw Error("Duplicate fundraising handler: " + channel);
        handlers.set(channel, handler);
    },
    invoke(event: IpcMainInvokeEvent, channel: string, ...args: unknown[]) {
        const handler = handlers.get(channel);
        if (!handler) throw Error("Unknown fundraising request.");
        return handler(event, ...args);
    },
};
export function setScope(id: string) {
    if (scope && scope !== id) throw Error("Fundraising workspace mismatch.");
    scope = id;
    handlers.clear();
}

export function printBridge(contents: WebContents, deckId: string, version: number) {
    // An export can read exactly the requested deck version, even if the
    // founder switches companies while a PDF is rendering.
    contents.ipc.handle("switchyard:print-deck", (event) => {
        if (event.senderFrame !== contents.mainFrame) throw Error("Print frame required.");
        return hostIpc.invoke(event, "deck.version", deckId, version);
    });
}
export const workspaceSession = () => session.fromPartition("raise-" + scope);

export let savedContext: (()=>Promise<unknown>) | undefined;
export function useProfile(read:()=>Promise<unknown>){savedContext=read;}
export interface PermissionPrompt {
    title: string;
    options: Array<{ id: string; label: string }>;
}

export interface RaiseRuntime {
    models(): Promise<ModelOption[]>;
    agents(): Promise<AgentStatus[]>;
    run(request: {
        agentId: AgentId;
        providerId: string;
        modelId: string;
        prompt: string;
        cwd: string;
        mcp: { url: string; token: string };
        signal: AbortSignal;
        onText(chunk: string): void;
        onTool(tool: { id: string; title: string; status: string; kind: string }): void;
        ask(prompt: PermissionPrompt): Promise<string>;
    }): Promise<string>;
}

export interface TeamHost {
    runtime: RaiseRuntime;
    knowledge:{
        brief(question?:string):Promise<{name:string;overview:string;sector:string;stage:string;products:string[];fees:string[];repositories:string[]}>;
        search(query:string):Promise<unknown>;
        source(repo:string,query:string):Promise<unknown>;
    };
    role(id:string):string;
    roster(): Array<{id:string;name:string;title:string}>;
    activity(id:string,tab:string,done?:boolean):void;
}
export let team: TeamHost | undefined;
export function setTeam(next:TeamHost){ team=next; }
