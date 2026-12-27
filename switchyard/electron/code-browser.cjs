// A user-operated view. No company browser profile, agent driver or shell
// preload is attached to the page. One open view belongs to one panel.
const { randomUUID } = require("node:crypto");
const { session, WebContentsView } = require("electron");
const { assets, restrictToSite, disableConnections } = require("./code-web-check.cjs");

function allowed(url) {
  const p = URL.parse(url);
  return p && (p.protocol === "https:" || p.protocol === "http:") && !p.username && !p.password;
}

function address(input) {
  const raw = typeof input === "string" ? input.trim() : "";
  if (!raw || raw.length > 8192 || /[\x00-\x1f\\]/.test(raw)) throw Error("Enter a web address.");
  const local = /^(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(?=[:/?#]|$)/i.test(raw);
  const url = local ? "http://" + raw : /^(?:[\w-]+\.)+[\w-]+(?=[:/?#]|$)/.test(raw) ? "https://" + raw : raw;
  if (!allowed(url) || new URL(url).hostname==="preview.invalid") throw Error("Use an HTTP or HTTPS address without embedded credentials.");
  return new URL(url).href;
}

// Native child views sit above the entire renderer. Only allow the right
// side of the workspace, below its toolbar, clipped to the window.
function frame(win, bounds) {
  if (!bounds || ![bounds.x,bounds.y,bounds.width,bounds.height].every(Number.isFinite)) return;
  const zoom = win.webContents.getZoomFactor();
  const {width:w,height:h} = win.getContentBounds();
  const x = Math.round(bounds.x*zoom), y = Math.round(bounds.y*zoom);
  const width = Math.min(w-x,Math.round(bounds.width*zoom));
  const height = Math.min(h-y,Math.round(bounds.height*zoom));
  if (x < w*0.15 || y < 56*zoom || width < 60 || height < 40 || x+width < w-60*zoom) return;
  return {x,y,width,height};
}

function browserTab(win,ctx,projectId,id,entry) {
  const instance=randomUUID();
  const controller = new AbortController();
  const profile = session.fromPartition("code-browser-"+randomUUID(),{cache:false});
  if (!entry) {
    profile.setPermissionCheckHandler(()=>false);
    profile.setPermissionRequestHandler((_wc,_permission,reply)=>reply(false));
    profile.setDevicePermissionHandler(()=>false);
    profile.on("will-download",event=>event.preventDefault());
    profile.webRequest.onBeforeRequest((data,reply)=>{
      const top = data.resourceType === "mainFrame";
      reply({cancel:top ? !allowed(data.url) : !/^(?:https?|wss?|data|blob):/i.test(data.url)});
    });
  }
  const view = new WebContentsView({webPreferences:{
    session:profile, sandbox:true, contextIsolation:true, webSecurity:true, webviewTag:false,
    nodeIntegration:false, nodeIntegrationInWorker:false, nodeIntegrationInSubFrames:false,
    navigateOnDragDrop:false, allowRunningInsecureContent:false, disableDialogs:true,
    spellcheck:false, autoplayPolicy:"user-gesture-required",
  }});
  const wc = view.webContents;
  const history = wc.navigationHistory;
  let attached=false, closed=false, url="", error="";
  function live() {
    return !closed && !win.isDestroyed() && !win.webContents.isDestroyed() && !wc.isDestroyed();
  }
  function hide() {
    if (!attached || win.isDestroyed()) return;
    attached=false;
    if (!wc.isDestroyed()) {
      if (wc.isFocused()) win.webContents.focus();
      wc.setAudioMuted(true);
    }
    view.setVisible(false);
    win.contentView.removeChildView(view);
  }
  function send(shortcut) {
    if (!live()) return;
    win.webContents.send("switchyard:code:browser",{
      id, projectId, instance, entry, url, error, shortcut, loading:!error && wc.isLoadingMainFrame(),
      back:history.canGoBack(), forward:history.canGoForward(),
    });
  }
  function failed(message) {
    error=message;
    hide();
    send();
  }
  wc.setAudioMuted(true);
  wc.setWindowOpenHandler(()=>({action:"deny"}));
  wc.on("will-attach-webview",event=>event.preventDefault());
  wc.on("will-prevent-unload",event=>event.preventDefault());
  for (const type of ["will-frame-navigate","will-navigate","will-redirect"]) {
    wc.on(type,event=>{
      if (entry || (!allowed(event.url) && (event.isMainFrame || event.url!=="about:blank"))) event.preventDefault();
    });
  }
  wc.on("did-start-navigation",event=>{
    if (!event.isMainFrame || !allowed(event.url)) return;
    error="";
    url=event.url;
    send();
  });
  for (const event of ["did-navigate","did-navigate-in-page","did-stop-loading"]) {
    wc.on(event,()=>{
      if (!live()) return;
      if (!entry && !error && allowed(wc.getURL())) url=wc.getURL();
      send();
    });
  }
  wc.on("did-fail-load",(_event,code,_details,_url,main)=>{
    if (main && code!==-3) failed(code===-102 ? "Connection refused. Check that your server is running." : "The page could not be loaded.");
  });
  wc.on("render-process-gone",()=>failed("The page stopped responding. Reload to try again."));
  // Preserve tool shortcuts while the embedded page has keyboard focus.
  wc.on("before-input-event",(event,input)=>{
    if (!attached || input.type!=="keyDown" || input.alt || input.isAutoRepeat || !(process.platform==="darwin" ? input.meta : input.control)) return;
    const key=input.key.toLowerCase();
    if (key==="r") {
      event.preventDefault();
      if (input.shift) wc.reloadIgnoringCache(); else wc.reload();
      return;
    }
    const shortcut=input.shift ? ({d:"changes",b:"browser",f:"files"})[key]
      : ({j:"terminal",";":"chat",l:"address","[":"back","]":"forward"})[key];
    if (typeof shortcut!=="string") return;
    event.preventDefault();
    if (shortcut==="back" || shortcut==="forward") {
      if (shortcut==="back" && history.canGoBack()) history.goBack();
      if (shortcut==="forward" && history.canGoForward()) history.goForward();
    } else {
      win.webContents.focus();
      send(shortcut);
    }
  });

  let capturing=false;
  async function snapshot(width){
    if(!entry||!live()||!wc.debugger.isAttached()||wc.isLoading()||capturing||![390,768,1440].includes(width))
      throw Error("Wait for the local page to finish loading.");
    capturing=true;
    const height=width===390?844:width===768?1024:900;
    let timer;
    const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("Preview timed out. Reload the page to try again.")),8000);});
    const send=(name,args)=>Promise.race([wc.debugger.sendCommand(name,args),timeout]);
    try{
      await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});
      const {frameTree}=await send("Page.getFrameTree");
      const {executionContextId}=await send("Page.createIsolatedWorld",{frameId:frameTree.frame.id,worldName:"sy-preview"});
      const {result}=await send("Runtime.evaluate",{contextId:executionContextId,returnByValue:true,
        expression:`Array.from(document.querySelectorAll("a,button,input,textarea,img,h1,h2,h3,p,nav,main,header,footer,section,article,label,select,div,span")).slice(0,3000).map(el=>{
          const {x,y,width,height}=el.getBoundingClientRect();
          return {x,y,width,height,tag:el.localName};
        }).filter(r=>r.width>0&&r.height>0&&r.x<innerWidth&&r.y<innerHeight&&r.y+r.height>0&&r.x+r.width>0)`});
      const {data}=await send("Page.captureScreenshot",{format:"png",clip:{x:0,y:0,width,height,scale:1}});
      if(!live())throw Error("Preview closed.");
      return {width,height,image:"data:image/png;base64,"+data,boxes:result.value||[]};
    }finally{
      try{if(live())await send("Emulation.clearDeviceMetricsOverride").catch(()=>{});}
      finally{clearTimeout(timer);capturing=false;}
    }
  }
  function go(next) {
    url=next;
    error="";
    wc.loadURL(next).catch(e=>{
      if (live() && e.code!=="ERR_ABORTED" && next===url && !error) failed("The page could not be loaded.");
    });
    send();
  }
  return {
    win,ctx,projectId,id,live,entry,
    async openLocal(cwd) {
      try {
        const site=await assets(cwd,entry,controller.signal);
        if (!live()) return;
        restrictToSite(profile,site,new Set(),()=>{
          if (live()) failed("The project page is missing or unavailable.");
        });
        wc.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
        await wc.loadURL("about:blank");
        if (!live()) return;
        wc.debugger.attach("1.3");
        await wc.debugger.sendCommand("Page.enable");
        await disableConnections((method,params)=>wc.debugger.sendCommand(method,params));
        if (live()) go(site.url);
      } catch {
        if (live()) failed("Choose an HTML file inside the open project.");
      }
    },
    invoke(action,bounds,next) {
      switch (action) {
        case "snapshot": return snapshot(bounds?.width);
        case "navigate": go(next); break;
        case "hide": hide(); break;
        case "show": {
          const rect=frame(win,bounds);
          if (!rect || error) { hide(); break; }
          view.setBounds(rect);
          if (!attached) {
            win.contentView.addChildView(view);
            view.setVisible(true);
            wc.setAudioMuted(false);
            attached=true;
          }
          break;
        }
        case "back": if (history.canGoBack()) history.goBack(); break;
        case "forward": if (history.canGoForward()) history.goForward(); break;
        case "reload": if (error) go(url); else wc.reload(); break;
        case "stop": wc.stop(); break;
        default: throw Error("Unknown browser action.");
      }
    },
    close() {
      if (closed) return;
      closed=true;
      hide();
      controller.abort();
      if (!wc.isDestroyed()) wc.close({waitForBeforeUnload:false});
      if (entry) {
        profile.webRequest.onBeforeRequest((_d,reply)=>reply({cancel:true}));
        if (profile.protocol.isProtocolHandled("https")) profile.protocol.unhandle("https");
      }
      void profile.clearData().catch(()=>{});
    },
  };
}

exports.create = () => {
  let tab;
  function close(ctx,projectId) {
    if (!tab || (ctx && tab.ctx!==ctx) || (projectId && tab.projectId!==projectId)) return;
    tab.close();
    tab=undefined;
  }
  function invoke(win,ctx,{projectId,id,action,url,bounds,path},project) {
    if (!projectId || typeof id!=="string" || !/^[a-f0-9-]{36}$/.test(id)) throw Error("Invalid browser panel.");
    if (action==="local") {
      if (!project || project.id!==projectId || typeof path!=="string" || !/\.html?$/i.test(path) || path.length>2048)
        throw Error("Choose an HTML file in this project.");
      close();
      tab=browserTab(win,ctx,projectId,id,path);
      return tab.openLocal(project.path);
    }
    const next = action==="navigate" ? address(url) : undefined;
    if (tab?.id!==id || tab.win!==win || tab.ctx!==ctx || tab.projectId!==projectId || !tab.live() || (next && tab.entry)) {
      if (action!=="navigate") return;
      close();
      tab=browserTab(win,ctx,projectId,id);
    }
    if (action==="close") close(ctx,projectId);
    else return tab.invoke(action,bounds,next);
  }
  return {close,invoke};
};
