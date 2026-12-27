// Optional, disposable offline exercises. No content from the page crosses
// the inspector boundary except an index into this fixed, public vocabulary.
const records = [
  'record','item','project','task','note','ticket','contact','company','customer','client',
  'lead','deal','opportunity','event','product','entry','list','card','article','category',
  'document','folder','page','book','workout','recipe','habit','expense','issue','job',
];

// Stringified into Chromium's isolated world. Use untrusted synthetic events,
// never a native user gesture. A fresh, network-disabled page handles one path.
async function exercise(types,index) {
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const visible=el=>el.getClientRects().length>0 && !el.closest('[inert],[aria-hidden=true]') &&
    el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
  const enabled=(el,includeDisabled=false)=>(includeDisabled || !el.matches(':disabled,[aria-disabled=true]')) &&
    !el.matches('[formaction],[formtarget],[popovertarget],[commandfor]') &&
    !el.closest('a,form[action],form[target]') && visible(el);
  const label=el=>(el.getAttribute('aria-label') || el.innerText || '').trim().toLowerCase()
    .replace(/^[+＋]\s*/,'').replace(/\s+/g,' ').replace(/(?:\.{3}|…)$/,'');
  const consistent=b=>!b.getAttribute('aria-label') || !b.innerText.trim() ||
    b.innerText.toLowerCase().replace(/^[+＋]\s*/,'').trim()===label(b);
  const buttons=scope=>Array.from(scope.querySelectorAll('button')).slice(0,220).filter(consistent);
  const plural=t=>t.endsWith('y')?t.slice(0,-1)+'ies':t+'s';
  const nav=buttons(document).filter(b=>enabled(b) && !b.form && b.closest('nav,[role=navigation],aside'))
    .map(b=>({b,type:types.findIndex(t=>plural(t)===label(b))})).filter(x=>x.type>=0).slice(0,4);
  const result={paths:nav.length,record:-1,opened:false,submitted:false,remained:false,
    noForm:false,unfocused:false,unlabelled:false,invalid:false,disabled:false};
  const path=nav[index-1];
  if(index>0) {
    if(!path)return result;
    result.record=path.type;
    path.b.click();
    await wait(160);
  }
  const address=location.href;
  const scope='dialog[open],[role=dialog],form';
  const original=new Set(Array.from(document.querySelectorAll(scope)).filter(visible));
  const opener=buttons(document).find(b=>{
    if(!enabled(b) || b.form || b.closest(scope))return false;
    const match=/^(?:new|add|create) ([a-z]+)$/.exec(label(b));
    if(!match)return false;
    const type=types.indexOf(match[1]);
    if(type<0 || (path && path.type!==type))return false;
    result.record=type;
    return true;
  });
  if(!opener)return result;
  opener.click();
  await wait(175);
  const opened=()=>Array.from(document.querySelectorAll(scope)).find(el=>!original.has(el) && visible(el));
  let root=opened();
  if(!root || !root.querySelector('input,select,textarea')){
    // Leave room for a lazy dialog, then sample the mounted controls.
    await wait(175);
    root=opened();
  }
  if(!root){
    result.noForm=address===location.href;
    return result;
  }
  result.opened=true;
  const controls=()=>Array.from(root.querySelectorAll('input,select,textarea'));
  const references=el=>(el.getAttribute('aria-labelledby') || '').split(/\s+/).slice(0,12)
    .filter(Boolean).map(id=>document.getElementById(id)?.textContent || '').join(' ').trim();
  const labels=el=>Array.from(el.labels||[]).map(node=>{
    // Option text alone does not give a select its accessible name.
    if(!node.contains(el))return node.textContent;
    const text=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);
    let value='';
    while(text.nextNode()){
      if(!text.currentNode.parentElement.closest('select,textarea'))value+=text.currentNode.data;
    }
    return value;
  }).join(' ').trim();
  result.unfocused=root.matches('dialog,[role=dialog]') && !root.contains(document.activeElement);
  result.unlabelled=controls().some(el=>visible(el) && !el.matches(':disabled') &&
    !el.getAttribute('aria-label')?.trim() && !el.title.trim() && !references(el) && !labels(el));
  const unsafe=/password|secret|token|pin\b|auth|credit|debit|payment|bank|account|card.number|security.code|cvv|cvc|social.security|one.time|\botp\b|passcode|signature|passport|routing|wallet|birth|\bdob\b|expir|billing|permission|privilege/i;
  const operation=/delete|remove|admin|grant|invit|send|publish|share|transfer|subscribe|purchase|charge|consent|opt.in|notify|notification|https?:/i;
  const screened=()=>location.href===address && root.isConnected && visible(root) &&
    !root.closest('form[action],form[target]') && !root.querySelector('form[action],form[target],iframe,object,embed,[contenteditable=true]') &&
    controls().every(el=>/^(text|email|number|textarea|select-one|date)$/.test(el.type) &&
      !operation.test([el.name,el.id,el.placeholder,el.title,el.getAttribute('aria-label'),labels(el),references(el)].join(' ')) &&
      !el.hasAttribute('form') && (!el.form || el.form===root || root.contains(el.form)) &&
      !unsafe.test([el.name,el.id,el.placeholder,el.autocomplete,el.title,el.getAttribute('aria-label'),
        el.labels?.[0]?.innerText,labels(el),references(el)].join(' ')));
  const save=(includeDisabled=false)=>buttons(root).find(b=>{
    if (!enabled(b,includeDisabled) || b.hasAttribute('form') ||
        (b.form && b.form!==root && !root.contains(b.form)) || b.type==='reset')return false;
    const match=/^(?:save|add|create)(?: ([a-z]+))?$/.exec(label(b));
    return match && (!match[1] || match[1]===types[result.record]);
  });
  if(!screened() || !save(true))return result;
  const editable=el=>visible(el) && !el.matches(':disabled,[aria-disabled=true]') && !el.readOnly;
  const fields=controls().filter(e=>editable(e) && (!['select-one','date'].includes(e.type) || (e.required && !e.value)));
  if(!fields.length || fields.length>8 || fields.some(e=>e.value && e.type!=='number'))return result;
  const dateValue=el=>{
    const today=new Date();
    const pad=n=>String(n).padStart(2,'0');
    const local=today.getFullYear()+'-'+pad(today.getMonth()+1)+'-'+pad(today.getDate());
    if(/^\d{4}-\d{2}-\d{2}$/.test(el.min) && local<el.min)return el.min;
    if(/^\d{4}-\d{2}-\d{2}$/.test(el.max) && local>el.max)return el.max;
    return local;
  };
  for (const el of fields) {
    if(!screened() || !root.contains(el) || !editable(el) || !save(true))return result;
    let value=el.type==='email'?'sample@example.invalid':el.type==='number'?'37':
      el.type==='date'?dateValue(el):'Example '+types[result.record];
    if(el.type==='select-one'){
      // Only fill a required placeholder. Never change a selection or opt in
      // to a destructive, privileged or outward-facing operation.
      if(el.value || !el.required)continue;
      if(el.options.length>80)return result;
      const options=Array.from(el.options);
      const option=options.find(opt=>{
        const text=opt.label+' '+opt.value;
        return opt.value.trim() && opt.label.trim() && !opt.matches(':disabled,[aria-disabled=true]') &&
          !opt.closest('[hidden]') && !unsafe.test(text) &&
          !options.some(other=>other!==opt && other.value===opt.value) &&
          !operation.test(text);
      });
      if(!option)return result;
      value=option.value;
    }
    const proto=el.type==='select-one'?HTMLSelectElement.prototype:
      el.localName==='textarea'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);
    el.dispatchEvent(new Event('input',{bubbles:true}));
    if(!screened() || !root.contains(el) || !editable(el))return result;
    el.dispatchEvent(new Event('change',{bubbles:true}));
  }
  await wait(90);
  if(!screened())return result;
  if(root.querySelector(':invalid,[aria-invalid=true]')){
    result.invalid=true;
    return result;
  }
  const action=save();
  if(!action){
    result.disabled=!!save(true);
    return result;
  }
  result.submitted=true;
  if(action.form && action.type==='submit') {
    // HTML form navigation stays disabled even for local destinations.
    // Exercise the submit handler directly without submitting to any URL.
    const evt=new SubmitEvent('submit',{bubbles:true,cancelable:true,submitter:action});
    evt.preventDefault();
    action.form.dispatchEvent(evt);
  } else action.click();
  await wait(230);
  result.remained=root.isConnected && visible(root);
  result.invalid=result.remained && Array.from(root.querySelectorAll(':invalid,[aria-invalid=true]')).some(visible);
  return result;
}

async function sampleForm(cdp,index) {
  const {frameTree}=await cdp('Page.getFrameTree');
  const {executionContextId:contextId}=await cdp('Page.createIsolatedWorld',{
    frameId:frameTree.frame.id,worldName:'Switchyard offline form sample',
  });
  const {result,exceptionDetails}=await cdp('Runtime.evaluate',{
    contextId,expression:'('+exercise.toString()+')('+JSON.stringify(records)+','+index+')',
    returnByValue:true,awaitPromise:true,userGesture:false,
  });
  const row=result?.value;
  if(exceptionDetails || !row || !Number.isInteger(row.paths) || row.paths<0 || row.paths>4 ||
    !Number.isInteger(row.record) || row.record< -1 || row.record>=records.length)throw Error('Form check unavailable.');
  return {paths:row.paths,label:records[row.record] || 'record',opened:row.opened===true,
    noForm:row.noForm===true,unfocused:row.unfocused===true,unlabelled:row.unlabelled===true,
    invalid:row.invalid===true,disabled:row.disabled===true,
    submitted:row.submitted===true,remained:row.remained===true};
}

async function formChecks(run,signal) {
  const warnings=[];
  let paths=0,opened=0,submitted=0;
  for(let index=0;index<=paths;index++){
    signal.throwIfAborted();
    try {
      const sample=await run(index);
      if(index===0) paths=sample.paths;
      if(sample.opened)opened++;
      if(sample.submitted)submitted++;
      const warn=message=>warnings.push('Offline form · '+sample.label+' · '+message);
      if(sample.exception)warn('exception during creation. Reproduce the action and verify state after save.');
      else if(sample.blocked)warn('navigation blocked. Verify locally.');
      else if(sample.noForm)warn('no new form or dialog detected. Check the create action and form semantics.');
      else if(sample.invalid)warn('validation flagged synthetic input. Verify required fields and error messages.');
      else if(sample.disabled)warn('save stayed disabled after synthetic input. Verify the enablement conditions.');
      else if(sample.remained)warn('still open after synthetic submission. Check validation, errors and persistence.');
      if(sample.unfocused)warn('focus stayed outside the new dialog. Move focus into the dialog when it opens.');
      if(sample.unlabelled)warn('fields without an apparent accessible label. Associate labels with the new controls.');
    } catch {
      signal.throwIfAborted();
      warnings.push('Offline form check unavailable. Verify creation manually.');
      break;
    }
  }
  return {warnings:[...new Set(warnings)],summary:'Offline forms · '+submitted+' submitted synthetically, '+opened+' opened. Persistence unverified.'};
}
module.exports={sampleForm,formChecks};
