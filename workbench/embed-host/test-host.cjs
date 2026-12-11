// Render check host: a plain Electron main that hosts dist-embed the way the Switchyard
// will (EMBED.md): privileged `workbench://` scheme, its own partition, webSecurity on, the
// reference preload, `/v0/*` forwarded to an engine socket with the bearer token added here.
// usage: electron test-host.cjs --user-data-dir=<scratch> <serve.json> <outDir>
const { app, BrowserWindow, ipcMain, protocol, session } = require("electron");
const { readFileSync, writeFileSync, appendFileSync, mkdirSync } = require("node:fs");
const { extname, join, normalize } = require("node:path");
const http = require("node:http");
const { Readable } = require("node:stream");

const args = process.argv.filter((arg) => !arg.startsWith("--"));
const servePath = args.at(-2);
const outDir = args.at(-1);
const engine = JSON.parse(readFileSync(servePath, "utf8"));
// WORKBENCH_ROOT: another copy of the bundle (the look check photographs the previous build this way).
const root = process.env.WORKBENCH_ROOT ?? join(__dirname, "..", "packages", "workbench-embed", "dist-embed");
mkdirSync(outDir, { recursive: true });
const log = (line) => appendFileSync(join(outDir, "host.log"), `${new Date().toISOString()} ${line}\n`);

protocol.registerSchemesAsPrivileged([
    {
        scheme: "workbench",
        privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
    },
]);

const TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".wasm": "application/wasm",
    ".json": "application/json",
};

/** `/v0/*` → the engine's Unix socket, streaming both ways, with the real token. */
async function engineForward(request, url) {
    const headers = Object.fromEntries(request.headers.entries());
    delete headers.authorization; // whatever the renderer sent is replaced, never forwarded
    headers.authorization = `Bearer ${engine.token}`;
    headers.host = "localhost";
    const body = ["GET", "HEAD"].includes(request.method)
        ? undefined
        : Buffer.from(await request.arrayBuffer());
    return await new Promise((resolve) => {
        const upstream = http.request(
            { socketPath: engine.socketPath, path: url.pathname + url.search, method: request.method, headers },
            (response) => {
                log(`engine ${request.method} ${url.pathname} ${response.statusCode} ${response.headers["content-type"] ?? ""}`);
                const out = new Headers();
                for (const [name, value] of Object.entries(response.headers))
                    if (value !== undefined) out.set(name, Array.isArray(value) ? value.join(", ") : value);
                resolve(
                    new Response(
                        response.statusCode === 204 || response.statusCode === 304 ? null : Readable.toWeb(response),
                        { status: response.statusCode ?? 502, headers: out },
                    ),
                );
            },
        );
        upstream.on("error", (error) =>
            resolve(Response.json({ error: `The Harness engine is not reachable: ${error.message}` }, { status: 502 })),
        );
        upstream.end(body);
    });
}

async function handle(request) {
    const url = new URL(request.url);
    if (url.host !== "app") return new Response(null, { status: 404 });
    if (url.pathname.startsWith("/v0/")) return await engineForward(request, url);
    if (url.pathname.startsWith("/host/"))
        return Response.json({ error: "This host offers no such service." }, { status: 404 });
    const relative = normalize(decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname));
    if (relative.includes("..")) return new Response(null, { status: 400 });
    try {
        const bytes = readFileSync(join(root, relative));
        return new Response(bytes, {
            headers: { "content-type": TYPES[extname(relative)] ?? "application/octet-stream" },
        });
    } catch {
        return new Response(null, { status: 404 });
    }
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

app.whenReady().then(async () => {
    const ses = session.fromPartition("persist:workbench-test");
    ses.protocol.handle("workbench", handle);
    ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    ipcMain.on("harness:openAgent", (_event, agentId) => log(`openAgent ${agentId}`));
    ipcMain.on("harness:notify", (_event, notice) => log(`notify ${JSON.stringify(notice)}`));
    const win = new BrowserWindow({
        width: 1440,
        height: 900,
        show: false,
        backgroundColor: "#05070a",
        webPreferences: {
            partition: "persist:workbench-test",
            preload: join(__dirname, "preload.cjs"),
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
            webSecurity: true,
            backgroundThrottling: false,
        },
    });
    win.webContents.setWindowOpenHandler(({ url }) => {
        log(`window.open refused (a host sends https to the system browser): ${url}`);
        return { action: "deny" };
    });
    win.webContents.on("will-navigate", (event, url) => {
        if (!url.startsWith("workbench://app/")) {
            event.preventDefault();
            log(`navigation refused: ${url}`);
        }
    });
    win.webContents.on("console-message", (event) =>
        log(`console ${event.level}: ${event.message}`),
    );
    ses.webRequest.onBeforeRequest((details, callback) => {
        // Every request the page makes, so the check can show it never leaves workbench://.
        if (!details.url.startsWith("workbench://app/")) log(`request outside the app: ${details.url}`);
        callback({});
    });
    const shot = async (name) => {
        const image = await win.webContents.capturePage();
        writeFileSync(join(outDir, `${name}.png`), image.toPNG());
        log(`captured ${name}`);
    };
    const eval_ = (code) => win.webContents.executeJavaScript(code, true);
    if (process.env.WORKBENCH_LOOK)
        return await look(win, eval_, process.env.WORKBENCH_LOOK).catch((error) => {
            log(`look failed: ${error.stack}`);
            app.exit(1);
        });
    await win.loadURL("workbench://app/index.html#/sessions");
    await delay(6000);
    await shot("1-all-sessions");
    // The first session (the finished one) opened from the sidebar by address.
    await eval_(`location.hash = "#/session/${engine.sessions[0]}"`);
    await delay(4000);
    await shot("2-session-transcript");
    await eval_(`location.hash = "#/session/${engine.sessions[1]}"`);
    await delay(4000);
    await shot("3-session-question");
    // The question card at short and narrow sizes (the Agent profile panel). The live status line must
    // sit below the whole card: below the last option and below the Submit footer.
    const overlap = () => eval_(`(() => {
        const status = document.querySelector('[data-workbench-ui="agent-working-status"][data-active]');
        const card = document.querySelector('[data-workbench-ui="verity-harness-user-input"]');
        if (!status || !card) return { found: false };
        const s = status.getBoundingClientRect(), c = card.getBoundingClientRect();
        return { found: true, statusTop: Math.round(s.top), cardBottom: Math.round(c.bottom), clear: s.top >= c.bottom - 1 };
    })()`);
    for (const [w, h] of [[1440, 900], [900, 420], [640, 360]]) {
        win.setContentSize(w, h);
        await delay(1500);
        log(`question card at ${w}x${h}: ${JSON.stringify(await overlap())}`);
        await shot(`3s-session-question-${w}x${h}`);
    }
    // The composer's model, effort and access controls fit at the Switchyard panel sizes (the Harness space
    // down to the Agent profile panel): no label is clipped (its text is as wide as its box) and the full wording
    // is the tooltip.
    await eval_(`location.hash = "#/session/${engine.sessions[0]}"`);
    await delay(3000);
    const fit = () => eval_(`(() => {
        const rows = [...document.querySelectorAll('.verity-composer-model-control__summary, [data-workbench-ui="verity-harness-control-value"]')]
            .filter((element) => element.getClientRects().length > 0)
            .map((element) => ({ text: element.textContent, fits: element.scrollWidth <= element.clientWidth + 1, scroll: element.scrollWidth, box: element.clientWidth,
                title: element.closest("button")?.getAttribute("title") ?? null }));
        return { found: rows.length, fits: rows.length > 0 && rows.every((row) => row.fits), rows };
    })()`);
    for (const [w, h] of [[1440, 900], [900, 420], [640, 360]]) {
        win.setContentSize(w, h);
        await delay(1500);
        log(`composer controls at ${w}x${h}: ${JSON.stringify(await fit())}`);
        await shot(`5-composer-${w}x${h}`);
    }
    await eval_(`location.hash = "#/session/${engine.sessions[1]}"`);
    await delay(2000);
    win.setContentSize(1440, 900);
    await delay(1000);
    // Answer the question in the page: the POST goes out through the scheme, the engine resumes
    // the run, and the reply can only arrive over the open event stream.
    await eval_(`(() => {
        const option = [...document.querySelectorAll("label, [role=checkbox], [role=radio]")]
            .find((element) => element.textContent?.includes("600 s"));
        option?.click();
        return Boolean(option);
    })()`).then((found) => log(`answer option found: ${found}`));
    await delay(500);
    await eval_(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Submit")?.click()`);
    await delay(4000);
    await shot("3b-session-answered");
    // The focus bar's "Agent profile" button reaches the host through the preload.
    await eval_(`[...document.querySelectorAll("button")].find((b) => b.textContent.includes("Agent profile"))?.click()`);
    await eval_(`location.hash = "#/settings"`);
    await delay(3000);
    await shot("4-settings");
    await eval_(`console.warn("render-check console probe")`);
    const summary = await eval_(`({
        bridge: typeof window.verityHarnessHost,
        nodeRequire: typeof require,
        origin: location.origin,
        token: document.documentElement.outerHTML.includes(${JSON.stringify(engine.token)}),
    })`);
    log(`renderer summary ${JSON.stringify(summary)}`);
    app.quit();
});

// Look check: the four views the Harness look is judged on, at Switchyard's two common sizes, named
// `<prefix>-<view>-<w>x<h>.png`. WORKBENCH_LOOK=<prefix> picks this instead of the stage-2 sequence.
async function look(win, eval_, prefix) {
    const shot = async (name) => {
        const image = await win.webContents.capturePage();
        writeFileSync(join(outDir, `${prefix}-${name}.png`), image.toPNG());
        log(`captured ${prefix}-${name}`);
    };
    const clickText = (selector, text) => eval_(`(() => {
        const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent?.includes(${JSON.stringify(text)}));
        el?.scrollIntoView({ block: "center" }); el?.click(); return Boolean(el);
    })()`);
    const scenes = () => eval_(`(() => {
        const running = document.getAnimations().filter((a) => a.playState === "running");
        return { running: running.length, scenes: [...document.querySelectorAll('[data-workbench-ui="empty-state-media"][data-animation]')].map((e) =>
            ({ name: e.dataset.animation, animation: getComputedStyle(e).animationName })) };
    })()`);
    await win.loadURL("workbench://app/index.html#/sessions");
    await delay(6000);
    const cdp = win.webContents.debugger;
    cdp.attach();
    const motion = (value) => cdp.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value }] });
    // The home screen (no session open yet), then the same screen remounted with reduced motion on: the scene
    // must hold a still frame and never play.
    for (const [w, h] of [[1440, 900], [900, 600]]) {
        win.setContentSize(w, h);
        await delay(2000);
        await shot(`home-${w}x${h}`);
    }
    log(`motion no-preference: ${JSON.stringify(await scenes())}`);
    await motion("reduce");
    await eval_(`location.hash = "#/settings"`);
    await delay(1500);
    await eval_(`location.hash = "#/sessions"`);
    await delay(4500);
    log(`motion reduce: ${JSON.stringify(await scenes())}`);
    await motion("no-preference");
    cdp.detach();
    // Open the folder: its sessions are the tabs over the open one.
    log(`folder opened: ${await clickText("button, [role=button], [role=treeitem], a", "workspace")}`);
    await delay(2500);
    for (const [w, h] of [[1440, 900], [900, 600]]) {
        win.setContentSize(w, h);
        await eval_(`location.hash = "#/sessions"`);
        await delay(2500);
        await shot(`sessions-${w}x${h}`);
        await eval_(`location.hash = "#/session/${engine.sessions[0]}"`);
        await delay(3000);
        // Open the edit so its diff shows, as a reader would.
        log(`diff opened: ${await clickText("button, [role=button], summary", "README.md")}`);
        await delay(1500);
        await shot(`chat-${w}x${h}`);
        await eval_(`location.hash = "#/session/${engine.sessions[1]}"`);
        await delay(3000);
        await shot(`approval-${w}x${h}`);
        // The usage panel is the composer's /usage.
        await eval_(`location.hash = "#/session/${engine.sessions[0]}"`);
        await delay(2500);
        await eval_(`(() => { const c = document.querySelector('[contenteditable=true], textarea'); c?.focus(); return Boolean(c); })()`);
        win.webContents.insertText("/usage");
        await delay(400);
        win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
        win.webContents.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
        await delay(2000);
        await shot(`usage-${w}x${h}`);
    }
    const dump = await eval_(`[...document.querySelectorAll("button, [role=button], [role=tab]")].filter((e) => e.getClientRects().length)
        .map((e) => (e.getAttribute("aria-label") || e.textContent || "").trim().slice(0, 40)).filter(Boolean).slice(0, 80)`);
    log(`controls ${JSON.stringify(dump)}`);
    app.quit();
}
