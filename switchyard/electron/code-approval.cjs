// The chat renderer has no channel for approving its own requests. A fresh
// sandboxed child view owns each decision, including when a preview is open.
const {WebContentsView}=require("electron");
const {join}=require("node:path");
const queues=new WeakMap();

function present(win,queue) {
  const request=queue[0];
  if(!request) {queues.delete(win);return;}
  const view=new WebContentsView({webPreferences:{
    sandbox:true,contextIsolation:true,nodeIntegration:false,devTools:false,
    partition:"code-approval",preload:join(__dirname,"code-approval-preload.cjs")
  }});
  const wc=view.webContents;
  const resize=()=>{
    const {width,height}=win.getContentBounds();
    view.setBounds({x:0,y:0,width,height});
  };
  let loadTimeout;
  const finish=approve=>{
    if(queue[0]!==request)return;
    clearTimeout(loadTimeout);
    queue.shift();
    win.off("resize",resize);
    win.off("closed",cancel);
    if(!win.isDestroyed()){
      win.contentView.removeChildView(view);
      if(!win.webContents.isDestroyed()) win.webContents.focus();
    }
    if(!wc.isDestroyed())wc.close();
    request.resolve({response:approve===true?1:0});
    present(win,queue);
  };
  const cancel=()=>finish(false);
  request.cancel=cancel;
  request.view=view;
  win.once("closed",cancel);
  win.on("resize",resize);
  // A failed preload or hung child must not leave an invisible layer over Code.
  loadTimeout=setTimeout(cancel,15000);
  wc.ipc.once("approval:visible",event=>{
    if(event.sender===wc && event.senderFrame===wc.mainFrame) clearTimeout(loadTimeout);
  });
  wc.once("unresponsive",cancel);
  wc.once("render-process-gone",cancel);
  wc.once("destroyed",cancel);
  wc.on("will-navigate",e=>e.preventDefault());
  wc.setWindowOpenHandler(()=>({action:"deny"}));
  wc.ipc.once("approval:decision",(event,yes)=>{
    finish(yes===true && event.sender===wc && event.senderFrame===wc.mainFrame);
  });
  view.setBackgroundColor("#00000000");
  win.contentView.addChildView(view);
  resize();
  wc.loadFile(join(__dirname,"assets","code-approval.html")).then(()=>{
    if(queue[0]!==request)return;
    wc.send("approval:show",request.options);
    wc.focus();
  }).catch(cancel);
}

exports.show=(win,options)=>new Promise(resolve=>{
  if(win.isDestroyed())return resolve({response:0});
  const queue=queues.get(win)??[];
  queues.set(win,queue);
  queue.push({options,resolve});
  if(queue.length===1)present(win,queue);
});
exports.close=win=>{
  const queue=queues.get(win);
  if(!queue)return;
  for(const request of queue.splice(1))request.resolve({response:0});
  queue[0]?.cancel();
};
exports.raise=win=>{
  const view=queues.get(win)?.[0]?.view;
  if(view)win.contentView.addChildView(view);
};
