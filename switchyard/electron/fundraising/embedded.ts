import { mkdir } from "node:fs/promises";
import type { AppEvent } from "@shared/contracts";
import { FundraisingService } from "./app";
import { readTemplateAsset } from "./deck/presenton";
import { hostIpc, setScope, workspaceSession, setTeam, type TeamHost } from "./host";

/** Only the Switchyard main process loads this feature, once per startup. */
export async function createRaise(id: string, userData: string, team: TeamHost, send: (event: AppEvent) => void) {
    await mkdir(userData, { recursive: true, mode: 0o700 });
    setScope(id);
    setTeam(team);
    const service = new FundraisingService({ userData, send });
    try {
        await service.start();
        // Templates are bundled public art. The shell resolves uploaded assets
        // via its active company. A print job stays bound to its original store.
        const profile = workspaceSession();
        profile.setPermissionRequestHandler((_sender, _permission, cb) => cb(false));
        profile.setPermissionCheckHandler(() => false);
        profile.protocol.handle("presenton", readTemplateAsset);
        profile.protocol.handle("runway-asset", request => service.readAsset(request.url));
    } catch (error) {
        await service.stop();
        throw error;
    }
    return { service, readTemplateAsset, invoke: hostIpc.invoke };
}
