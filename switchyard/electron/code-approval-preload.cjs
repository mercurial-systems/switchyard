const {ipcRenderer}=require("electron");
ipcRenderer.once("approval:show",(_,options)=>{
  const el=id=>document.getElementById(id);
  const {topic,project,identity,detail,message,buttons}=options;
  document.body.dataset.topic=topic;
  // Source windows can still have the previous main process until relaunch.
  const legacyCook=topic==="Permissions" && /^(Enable|Run) Mega Cook with full access\?$/.test(message);
  if(options.megaCook || legacyCook){
    document.body.classList.add("mega-cook");
    const image=document.createElement("img");
    image.alt="";
    image.src="./mega-cook.png";
    image.width=716;
    image.height=403;
    document.querySelector(".art").replaceChildren(image);
  }
  el("title").textContent=legacyCook ? "You're Gonna Mega Cook? with full access?" : message;
  if(document.body.classList.contains("mega-cook")){
    const title=el("title");
    const split=title.textContent.indexOf("? ")+2;
    const subtitle=document.createElement("span");
    subtitle.textContent=title.textContent.slice(split);
    title.replaceChildren(title.textContent.slice(0,split),subtitle);
  }
  el("folder").textContent=project;
  el("identity").textContent=identity||"";
  el("identity").hidden=!identity;
  el("allow").textContent=buttons[1];
  for(const copy of detail.split("\n\n")){
    const p=document.createElement("p");
    for(const part of copy.split(/(bun\.lock)/)){
      if(part!=="bun.lock"){p.append(part);continue;}
      const code=document.createElement("code");
      code.textContent=part;
      p.append(code);
    }
    el("detail").append(p);
  }
  if(options.request){
    el("excerpt").hidden=false;
    el("request").textContent=options.request;
  }
  const modal=el("modal");
  const decide=value=>ipcRenderer.send("approval:decision",value);
  el("cancel").onclick=el("close").onclick=()=>decide(false);
  el("allow").onclick=e=>decide(e.isTrusted);
  modal.oncancel=e=>{e.preventDefault();decide(false);};
  modal.showModal();
  ipcRenderer.send("approval:visible");
  el("cancel").focus({preventScroll:true});
});
