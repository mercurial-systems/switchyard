// Only release builds carry a feed in their signed package metadata.
// Squirrel verifies the signature and applies the download on normal quit.
exports.start=({app,updater,dialog,feed,platform=process.platform,arch=process.arch})=>{
  if(!app.isPackaged || platform!=='darwin' || !feed)return;
  let origin;
  try{origin=new URL(feed);}catch{return;}
  if(origin.protocol!=='https:'||origin.origin!==feed)return;
  let checking=false,downloaded=false,manual=false;
  const notify=message=>dialog.showMessageBox({type:'info',title:'Switchyard updates',message,buttons:['OK']}).catch(()=>{});
  function finish(message){
    checking=false;
    if(manual||downloaded)void notify(message);
    manual=false;
  }
  updater.on('error',()=>finish('Could not verify an update. Your current version will keep running.'));
  updater.on('update-not-available',()=>finish('Switchyard is up to date.'));
  updater.on('update-downloaded',()=>{
    downloaded=true;
    finish('Update ready. Save your work and quit Switchyard when convenient. The update will install on quit.');
  });
  function check(user=false){
    if(downloaded){if(user)void notify('The update will install when you quit Switchyard.');return;}
    manual ||= user;
    if(checking)return;
    checking=true;
    try{
      updater.setFeedURL({url:feed+'/darwin/'+arch+'/'+encodeURIComponent(app.getVersion())});
      updater.checkForUpdates();
    }catch{finish('Could not start the update check.');}
  }
  const first=setTimeout(check,30000);
  const periodic=setInterval(check,6*60*60*1000);
  app.once('before-quit',()=>{clearTimeout(first);clearInterval(periodic);});
  return ()=>check(true);
};
