// Render a static web build in disposable, offline Chromium documents.
// No project process, HTTP listener or app preload. Optional form samples
// run separately from the untouched screenshot pages.
const {sampleForm,formChecks}=require('./code-form-check.cjs');
const { WebContentsView, session } = require('electron');
const { randomUUID } = require('node:crypto');
const { constants, promises: fs } = require('node:fs');
const path = require('node:path');

const origin = 'https://preview.invalid';
const mime = new Map(Object.entries({
  html:'text/html', htm:'text/html', css:'text/css', js:'text/javascript', mjs:'text/javascript',
  png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif', svg:'image/svg+xml',
  ico:'image/x-icon', avif:'image/avif', webp:'image/webp', woff:'font/woff', woff2:'font/woff2',
  otf:'font/otf', ttf:'font/ttf', json:'application/json',
}));
const policy = [
  "sandbox allow-scripts allow-same-origin", "default-src 'none'", "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'", "connect-src 'self'", "img-src 'self' data:", "font-src 'self' data:",
  "form-action 'none'", "frame-ancestors 'none'", "base-uri 'none'", "worker-src 'none'",
].join('; ');

// Restrict script and resource requests to the web root, including dist/ or
// another output directory. Revalidate every path and the final open handle.
async function assets(cwd, entry, signal) {
  const { blocked } = await import('../core/agent/tools.mjs');
  const valid = file => typeof file === 'string' && file.length <= 2048 && !path.isAbsolute(file)
    && file.split('/').every(part => !part.startsWith('.') && !blocked(part));
  if (typeof cwd!=='string' || !path.isAbsolute(cwd) || path.parse(cwd).root === cwd || await fs.realpath(cwd) !== cwd ||
      !valid(entry) || !/\.html?$/i.test(entry)) throw Error('Choose an HTML file inside the approved project.');
  const base = entry.slice(0,entry.lastIndexOf('/')+1);
  const page = entry.slice(base.length);
  const identity = await fs.lstat(cwd,{bigint:true});
  let remaining = 32 * 1024 * 1024, requests = 0;
  async function read(file) {
    signal.throwIfAborted();
    const type = mime.get(path.extname(file).slice(1).toLowerCase());
    if (!type || !valid(file) || (type === 'text/html' && file !== page) || ++requests > 256)
      throw Error('Unavailable site asset.');
    const root = await fs.lstat(cwd,{bigint:true});
    if (!root.isDirectory() || root.dev !== identity.dev || root.ino !== identity.ino) throw Error('Project moved.');
    let target = cwd, info;
    for (const part of (base+file).split('/')) {
      target = path.join(target,part);
      info = await fs.lstat(target,{bigint:true});
      if (!info.isDirectory() && !info.isFile()) throw Error('Cannot preview links or devices.');
    }
    if (!info.isFile() || info.nlink !== 1n || info.size > 8n*1024n*1024n || (remaining -= Number(info.size)) < 0)
      throw Error('Site asset unavailable or too large.');
    const f = await fs.open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const opened = await f.stat({bigint:true});
      if (opened.ino !== info.ino || opened.dev !== info.dev || opened.nlink !== 1n || await fs.realpath(target) !== target)
        throw Error('Project changed during the check.');
      const data = Buffer.alloc(Number(info.size));
      const {bytesRead} = await f.read(data,0,data.length,0);
      if (bytesRead !== data.length) throw Error('Incomplete asset.');
      signal.throwIfAborted();
      return new Response(data,{headers:{
        'content-type': type, 'content-security-policy':policy, 'cache-control':'no-store',
        'x-content-type-options':'nosniff', 'x-dns-prefetch-control':'off', 'referrer-policy':'no-referrer',
      }});
    } finally { await f.close(); }
  }
  return {read, url:origin+'/'+encodeURIComponent(page)};
}

// Runs in an isolated world. A preview's scripts cannot replace our DOM
// methods or return arbitrary objects into the desktop process.
function inspect(deepBuild) {
  const issues = [];
  let composition="",headline;
  const clean = s => (s || '').replace(/\s+/g,' ').trim().slice(0,65);
  const label = e => clean(e.getAttribute('aria-label') || e.innerText || e.id) || e.localName;
  const visible = e => e.getClientRects().length && e.checkVisibility({checkVisibilityCSS:true});
  const root = document.documentElement;
  const width = root.clientWidth;
  const nodes = query => {
    const list=document.querySelectorAll(query), selected=[];
    for(let i=0;i<Math.min(list.length,400);i++) selected.push(list[i]);
    return selected;
  };
  const buttons = nodes('button, [role="button"], a[href]');
  const controls = buttons.filter(visible);
  // Check inactive tabs without clicking or activating anything. A global
  // keyboard shortcut is not evidence of pointer or touch activation.
  const inactive = buttons.filter(e=>e.closest('[role="tabpanel"][hidden]'));
  if (!document.body?.innerText.trim() && !nodes('img,svg,canvas,video').some(visible))
    issues.push('No visible text or graphics');
  if (root.scrollWidth > width+2) {
    const offender = nodes('main,section,header,h1,h2,p,nav,a,button,img,pre,table,svg,canvas')
      .find(e=>visible(e) && e.getBoundingClientRect().right > width+2);
    issues.push('Horizontal overflow by '+(root.scrollWidth-width)+'px'+(offender && !deepBuild?' near '+label(offender):''));
  }
  if (!document.querySelector('meta[name=viewport]') && navigator.maxTouchPoints) issues.push('Missing mobile viewport meta tag');
  const broken = nodes('img').filter(e=>visible(e) && e.complete && !e.naturalWidth &&
    (!e.currentSrc || new URL(e.currentSrc).origin===location.origin));
  if (broken.length) issues.push(broken.length+' broken local image(s)');
  for (const e of [...controls,...inactive]) {
    if (issues.length >= 8) break;
    const href = e.getAttribute('href');
    if (href?.startsWith('#') && href.length>1) {
      let id;
      try { id=decodeURIComponent(href.slice(1)); } catch { id=href.slice(1); }
      if (!(deepBuild && /^#!?\//.test(href)) && !document.getElementById(id) && !document.getElementsByName(id).length)
        issues.push(deepBuild?'Missing anchor target':'Missing anchor target '+clean(href));
    }
    if (e.matches(':disabled,[aria-disabled=true],[popovertarget],[commandfor]') ||
        (e.form && ['reset','submit'].includes(e.type)) || (href && href!=='#') || e.closest('[onclick],a[href]:not([href="#"]):not([href=""])')) continue;
    let handled = false;
    for (let n=e;n;n=n.parentNode) if (globalThis.handlers.has(n)) { handled=true; break; }
    if (!handled && !globalThis.delegated) issues.push(deepBuild?'No activation handler detected for a visible or inactive control':'No activation handler detected for “'+label(e)+'”');
  }
  if (deepBuild) {
    // Only aggregate findings cross the isolated-world boundary. Never send
    // control text, field values, identifiers or page-provided style strings.
    const counts=new Map(), sizes=new Set(), families=new Set(), radii=new Set();
    const flag=message=>counts.set(message,(counts.get(message)||0)+1);
    const shown=e=>visible(e) && !e.closest('[inert],[aria-hidden=true]') &&
      e.checkVisibility({checkOpacity:true,contentVisibilityAuto:true});
    const hasText=e=>!!e?.textContent?.trim();
    const named=e=>e.getAttribute('aria-label')?.trim() || e.title?.trim() ||
      e.getAttribute('aria-labelledby')?.split(/\s+/).slice(0,12).some(id=>hasText(document.getElementById(id))) ||
      Array.prototype.some.call(e.labels||[],hasText) ||
      e.matches('input[type=submit],input[type=reset]') ||
      (e.matches('input[type=button]') && e.value?.trim()) ||
      (e.matches('input[type=image]') && e.alt?.trim()) ||
      (!e.matches('input,select,textarea') && (hasText(e) || e.querySelector('img[alt]:not([alt=""])')));
    // A horizontally scrollable board and an off-canvas menu aren't errors.
    function outside(e) {
      let a=e.parentElement;
      for(let i=0;a && i<16;i++,a=a.parentElement) {
        if (a!==document.body && a!==root && /auto|scroll/.test(getComputedStyle(a).overflowX)) return false;
      }
      return !a;
    }
    for (const e of nodes('button,a[href],input,select,textarea,[role=button],[role=link],[onclick]')) {
      if(!shown(e) || e.matches(':disabled,[aria-disabled=true]')) continue;
      const box=e.getBoundingClientRect();
      if(box.width<=2 || box.height<=2) continue;
      if(!named(e)) flag('controls without an apparent accessible name. Add a label.');
      if(e.tabIndex<0 && e.matches('[role=button],[role=link],[onclick]') &&
          !e.closest('[role=toolbar],[role=menu],[role=grid],[role=tablist],[tabindex="0"],button,a[href]'))
        flag('custom actions outside tab order. Check keyboard activation.');
      if(box.top>=innerHeight || box.bottom<0) continue;
      if(box.right<=0 || box.left>=width) {
        if(outside(e)) flag('controls beyond the horizontal viewport. Check reachability.');
        continue;
      }
      if(width<=820 && (box.height<24 || box.width<24) && e.matches('button,[role=button],a[href]') &&
         getComputedStyle(e).display!=='inline')
        flag('small touch targets with an edge below 24px. Check hit area and spacing.');
      // Probe only the geometry of controls within the viewport. Account
      // for icon children, scroll containers and open modal backdrops.
      if (box.top>=0 && box.bottom<=innerHeight && box.left>=0 && box.right<=width &&
          box.width>8 && box.height>8 && getComputedStyle(e).pointerEvents!=='none' &&
          !e.closest('[inert]') && !document.querySelector('dialog[open],[aria-modal=true],:popover-open') &&
          [0.5,0.2,0.8].every(x=>{
            const hit=document.elementFromPoint(box.left+box.width*x,box.top+box.height/2);
            return hit && !e.contains(hit) && !hit.contains(e) && !(hit.closest('label')?.control===e);
          })) flag('controls may be covered. Check sticky layers and pointer access.');
      if(e.matches('button,[role=button]')) radii.add(getComputedStyle(e).borderTopLeftRadius);
    }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      for(const animation of document.getAnimations().slice(0,120)) {
        const effect=animation.effect;
        if (animation.playState!=='running' || !effect?.target || !shown(effect.target)) continue;
        if (effect.getComputedTiming().activeDuration>1000 &&
            effect.getKeyframes().some(frame=>frame.transform || frame.translate || frame.scale || frame.rotate))
          flag('long motion effects under reduced motion. Verify they are essential or offer a static state.');
      }
    }
    const headings=nodes('h1,h2,h3,h4,h5,h6,[role=heading]').filter(shown);
    const levels=headings.map(e=>Number(e.getAttribute('aria-level') || e.localName[1]));
    if (!levels.includes(1) && (headings.length || controls.length>=3))
      issues.push('No visible level-one heading. Check the accessible page title.');
    if(levels.some((level,i)=>i && level>levels[i-1]+1)) issues.push('Heading hierarchy skips a level.');
    // Estimate contrast only for ordinary opaque text on a solid background.
    // Skip decorated, blended, translucent and image-backed combinations.
    function luminance(color) {
      const match=/^rgb\((\d+), (\d+), (\d+)\)$/.exec(color);
      if(!match) return;
      const [r,g,b]=match.slice(1).map(n=>n/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
      return .2126*r+.7152*g+.0722*b;
    }
    function contrast(e,s) {
      if(s.textShadow!=='none') return;
      const fg=luminance(s.color);
      if(fg===undefined) return;
      let bg;
      for(let i=0;e && i<14;i++,e=e.parentElement) {
        const style=getComputedStyle(e);
        if(style.opacity!=='1' || style.mixBlendMode!=='normal' || style.filter!=='none' || style.backdropFilter!=='none') return;
        if(bg!==undefined) continue;
        if(style.backgroundImage!=='none') return;
        if(style.backgroundColor!=='rgba(0, 0, 0, 0)') {
          bg=luminance(style.backgroundColor);
          if(bg===undefined) return;
        }
      }
      if (!e && bg!==undefined) return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05);
    }
    // A catalogue may be visually polished but require a scroll to reach
    // any item. Report the composition for review without copying page text.
    const choices=nodes('article,li,[role=listitem],tr,[role=row]').filter(e=>
      !e.closest('header,nav,footer,[role=navigation]') && shown(e) &&
      e.querySelector('button:not(:disabled),a[href],[role=button]'));
    if (choices.length>=4 && choices.every(e=>e.getBoundingClientRect().top>=innerHeight)) {
      composition='. All sampled collection items start below the viewport. If browsing is the primary task, show real choices sooner and move identity into the content';
    }
    // Inspect large CSS illustrations. Identical layouts can be the right
    // choice for a series, so describe the repetition without failing a page.
    // Ignore text, color, class names and asset URLs. Geometry stays local.
    if (width>=1000) {
      const motifs=new Map();
      for (const art of nodes('[role=img]').slice(0,24)) {
        if (!shown(art) || art.querySelector('img,video,canvas,svg,picture') ||
            getComputedStyle(art).backgroundImage!=='none') continue;
        const box=art.getBoundingClientRect();
        if (box.width<100 || box.height<100) continue;
        const shapes=[];
        for (const part of ['::before','::after']) {
          const style=getComputedStyle(art,part);
          if (style.content!=='""' || style.position!=='absolute' ||
              style.display==='none' || style.visibility!=='visible' || style.opacity==='0' ||
              style.backgroundImage!=='none') continue;
          const outline=style.backgroundColor==='rgba(0, 0, 0, 0)';
          if (outline && !(parseFloat(style.borderTopWidth)>=3 && style.borderTopColor!=='rgba(0, 0, 0, 0)')) continue;
          const rect=[style.width,style.height,style.left,style.top].map(parseFloat);
          if (!rect.every(Number.isFinite) || rect[0]*rect[1]<box.width*box.height*.06) continue;
          shapes.push([rect.map((v,i)=>Math.round(40*v/(i%2?box.height:box.width))),
            style.transform,style.borderRadius,style.clipPath,outline]);
        }
        if (shapes.length!==2) continue;
        const key=JSON.stringify(shapes);
        motifs.set(key,(motifs.get(key)||0)+1);
      }
      const repeats=[...motifs.values()].filter(n=>n>1).reduce((sum,n)=>sum+n,0);
      if (repeats>=4) composition+='. '+repeats+' large CSS illustrations share repeated pairs of shapes. If the brief calls for distinct artwork, compare it without captions. Vary the subject, silhouette and composition while keeping the series coherent';
    }
    // A row of metrics may be exactly right. Record it as a design question,
    // never a failed check. Suppress page content and geometry identifiers.
    if (width>=1000) {
      const rows=new Map();
      for(const e of controls) {
        if (!shown(e)) continue;
        const b=e.getBoundingClientRect();
        if (b.top<0 || b.top>innerHeight*.5 || b.right>width || b.left<0 ||
            b.height<64 || b.width<116 || b.height>220) continue;
        const value=e.innerText?.trim();
        if (!value || value.length>160 || !/(?:[$€£¥]\s*\d|\d\s*%|\d[.,]\d{3})/.test(value)) continue;
        const key=[Math.round(b.y/6),Math.round(b.height/6),Math.round(b.width/10)].join('/');
        const row=rows.get(key) || [];
        rows.set(key,row);
        if(row.every(previous=>b.right<=previous.left+1 || b.left>=previous.right-1))row.push(b);
        if (row.length>=3 && row.reduce((w,item)=>w+item.width,0)>width*.45) {
          composition+='. A row of similar numeric controls leads the viewport. Compare the summaries to the content below. Can users spot the most important exception and act directly? Check that each destination matches its label';
          break;
        }
      }
    }
    // Text ink can run into an adjacent column without overflowing the page.
    // Sample single-line text boxes on the same row, avoiding stacked layers,
    // decorative display type, truncation, optical overshoot and duplicate hits.
    const runs=[];
    function checkRow(e,style) {
      if (runs.length>=150 || style.textOverflow==='ellipsis' || style.transform!=='none' ||
          style.position==='absolute' || style.position==='fixed' || e.closest('svg,[contenteditable=true]')) return;
      const range=document.createRange();
      let scanned=0;
      for (let child=e.firstChild;child && scanned++<12 && runs.length<150;child=child.nextSibling) {
        if (child.nodeType!==3 || !hasText(child) || child.length>300) continue;
        range.selectNodeContents(child);
        const rects=range.getClientRects();
        if (rects.length!==1) continue;
        const [b]=rects;
        if (b.width<16 || b.height<10 || b.height>50 || b.top<0 || b.bottom>innerHeight ||
            b.left<0 || b.right>width || !e.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2))) continue;
        for (const {node,box:a} of runs) {
          const y=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top);
          const x=Math.min(a.right,b.right)-Math.max(a.left,b.left);
          const w=Math.min(a.width,b.width);
          if (y<.65*Math.max(a.height,b.height) || x<Math.max(3,w*.055) || x>w*.6 ||
              e.contains(node) || node.contains(e)) continue;
          // Explicit clipping can hide part of a measured text range.
          const hit=document.elementFromPoint(Math.max(a.left,b.left)+x/2,Math.max(a.top,b.top)+y/2);
          if (!e.contains(hit) && !node.contains(hit)) continue;
          flag('adjacent text may overlap on one line. Check narrow columns, labels and values.');
          break;
        }
        runs.push({node:e,box:b});
      }
    }
    for(const e of nodes('h1,h2,h3,h4,h5,h6,p,a,button,span,small,label,strong,li,td,th,div,time,em,b')) {
      if(!shown(e) || e.closest(':disabled,[aria-disabled=true]')) continue;
      const b=e.getBoundingClientRect();
      if(b.width<=2 || b.height<=2 || b.top>=innerHeight || b.bottom<=0 || b.left>=width || b.right<=0) continue;
      let direct=false, child=e.firstChild;
      for(let i=0;child && i<12;i++,child=child.nextSibling) {
        if(child.nodeType===3 && hasText(child)) {direct=true;break;}
      }
      if(!direct) continue;
      const s=getComputedStyle(e);
      checkRow(e,s);
      sizes.add(Math.round(parseFloat(s.fontSize)));
      families.add(s.fontFamily);
      if(e.clientWidth && e.clientHeight && s.textOverflow!=='ellipsis' && s.webkitLineClamp==='none' &&
          ((/hidden|clip/.test(s.overflowX) && e.scrollWidth>e.clientWidth+3) ||
           (/hidden|clip/.test(s.overflowY) && e.scrollHeight>e.clientHeight+3)))
        flag('text containers may clip content. Check wrapping and fixed heights.');
      const ratio=contrast(e,s);
      const large=parseFloat(s.fontSize)>=(Number(s.fontWeight)>=700?18.67:24);
      if(ratio!==undefined && ratio<(large?2.9:4.3)) flag('text samples with low estimated contrast. Verify foreground and background.');
    }
    // HTML overflow checks miss labels drawn inside charts and artwork.
    // Probe painted geometry only. No text, paths or pixel data leave this world.
    for (const text of nodes('svg text')) {
      const frame=text.ownerSVGElement;
      if (!frame || !visible(text) || !visible(frame) || !hasText(text) ||
          !['hidden','clip'].includes(getComputedStyle(frame).overflowX) ||
          text.closest('defs,symbol,clipPath,mask,pattern')) continue;
      const rect=text.getBoundingClientRect(),box=frame.getBoundingClientRect();
      if (box.width<48 || box.height<24 || rect.width<8 || rect.height<5 ||
          box.bottom<0 || box.top>=innerHeight || box.right<0 || box.left>=width) continue;
      // Small optical overshoots are common. Ignore wholly offstage labels.
      const x=Math.min(rect.right,box.right)-Math.max(rect.left,box.left);
      const y=Math.min(rect.bottom,box.bottom)-Math.max(rect.top,box.top);
      if (x>0 && y>0 && (rect.width-x>Math.max(4,rect.width*.06) || rect.height-y>Math.max(4,rect.height*.22)))
        flag('SVG text may be cut off. Check label bounds and scaling at this width.');
    }
    for (const image of nodes('img')) {
      if (!shown(image) || !image.complete || !image.naturalWidth ||
          image.srcset || image.closest('picture') || /\.svg(?:$|[?#])|^data:image\/svg/i.test(image.currentSrc)) continue;
      const b=image.getBoundingClientRect(),s=getComputedStyle(image);
      if (b.width<80 || b.height<60 || b.bottom<0 || b.top>=innerHeight ||
          b.left>=width || b.right<0 || s.imageRendering==='pixelated' || s.objectFit!=='fill') continue;
      const ratio=image.clientWidth*image.naturalHeight/(image.clientHeight*image.naturalWidth);
      if (Number.isFinite(ratio) && ratio>0 && (ratio<0.87 || ratio>1.15))
        flag('images may be stretched. Compare their natural aspect ratio and object-fit.');
    }
    if(sizes.size>12 || families.size>5 || radii.size>8)
      issues.push('Check visual consistency across '+sizes.size+' font sizes, '+families.size+' font stacks and '+radii.size+' button radii.');
    for(const [message,count] of counts) issues.push('Check '+message+' ('+count+' flagged)');
  }
  if (!deepBuild) {
    const h=document.querySelector('h1');
    if(h && visible(h)){
      const r=h.getBoundingClientRect();
      const pct=v=>Math.max(0,Math.min(100,Math.round(v*100)||0));
      headline=[pct(r.height/innerHeight),pct((r.x+r.width/2)/width)];
    }
    const inFrame=e=>{
      const r=e.getBoundingClientRect();
      return r.bottom>0 && r.right>0 && r.top<innerHeight && r.left<width;
    };
    composition+=', first viewport: '+controls.filter(inFrame).length+' controls, '+
      nodes('img,video,canvas,svg').filter(e=>visible(e) && inFrame(e) && e.getBoundingClientRect().width>=width*0.25).length+' large media elements'+
      (h && visible(h)?', H1 '+getComputedStyle(h).fontSize+' at y='+Math.round(h.getBoundingClientRect().top):'');
  }
  const heading = !deepBuild && clean(document.querySelector('h1')?.innerText);
  const external = nodes('img[src],script[src],link[href]').some(e=>(e.src||e.href||'').startsWith('http') &&
    !((e.src||e.href).startsWith(location.origin+'/')));
  return {
    issues, external, headline, summary:width+'×'+innerHeight+' viewport, '+root.scrollHeight+'px page, '+
      controls.length+' visible controls, '+nodes('section').length+' sections'+composition+(heading?', H1 “'+heading+'”':''),
  };
}

// Measure presentation opportunities only. A static canvas can also receive rAF.
async function canvasCadence() {
  const intervals=[];
  let previous,frame;
  function tick(time){
    if(previous!==undefined) intervals.push(time-previous);
    previous=time;
    frame=requestAnimationFrame(tick);
  }
  frame=requestAnimationFrame(tick);
  await new Promise(r=>setTimeout(r,350));
  cancelAnimationFrame(frame);
  const surface=Array.from(document.querySelectorAll('canvas')).find(c=>{
    const rect=c.getBoundingClientRect();
    return rect.width>=160 && rect.height>=90 && rect.top<innerHeight && rect.bottom>0;
  });
  if (!surface) return '';
  intervals.sort((a,b)=>a-b);
  return 'canvas '+surface.width+'×'+surface.height+', offline preview '+
    (intervals.length>=10?'rAF p95 '+intervals[Math.ceil(intervals.length*.95)-1].toFixed(1)+' ms over '+intervals.length+' intervals (gameplay unverified)':'cadence unavailable');
}

async function diagnose(cdp,deepBuild) {
  const {frameTree} = await cdp('Page.getFrameTree');
  const {executionContextId:contextId} = await cdp('Page.createIsolatedWorld',{
    frameId:frameTree.frame.id,worldName:'Switchyard review',
  });
  const evaluate = async (expression, returnByValue=false) => (await cdp('Runtime.evaluate',{
    contextId, expression, returnByValue, awaitPromise:true,
  })).result;
  await evaluate('globalThis.handlers=new WeakSet(); globalThis.delegated=false;');
  // Inspect actual event targets, including delegation, without clicking a
  // potentially destructive button. Bound listener probing on complex sites.
  for (const subject of ['window','document']) {
    const {objectId} = await evaluate(subject);
    const {listeners} = await cdp('DOMDebugger.getEventListeners',{objectId,depth:-1,pierce:true});
    const ids = new Set(listeners.filter(l=>/^(click|mouse(up|down)|pointer(up|down)|touch(end|start))$/.test(l.type))
      .map(l=>l.backendNodeId));
    if (!ids.size) continue;
    if (subject==='window' || ids.size>48) { await evaluate('globalThis.delegated=true'); break; }
    for (const backendNodeId of ids) {
      if (!backendNodeId) continue;
      const {object} = await cdp('DOM.resolveNode',{backendNodeId,executionContextId:contextId});
      await cdp('Runtime.callFunctionOn',{objectId:object.objectId,functionDeclaration:'function(){globalThis.handlers.add(this)}'});
    }
  }
  const result = await evaluate('('+inspect.toString()+')('+(deepBuild?'true':'false')+')',true);
  if (!result.value) throw Error('The preview could not be measured.');
  return result.value;
}

// Tab through only the already-rendered offline document, after capturing
// the resting frame. Never type user data, activate a control or use OS input.
// Events are scoped to this disposable target. Only numeric flags leave it.
async function inspectTabStops(cdp,signal) {
  const {frameTree}=await cdp('Page.getFrameTree');
  const {executionContextId:contextId}=await cdp('Page.createIsolatedWorld',{
    frameId:frameTree.frame.id,worldName:'Switchyard keyboard review',
  });
  const evaluate=async fn=>{
    const {result,exceptionDetails}=await cdp('Runtime.evaluate',{
      contextId,expression:'('+fn.toString()+')()',returnByValue:true,userGesture:false,
    });
    if (exceptionDetails || result?.value===undefined) throw Error('Keyboard sampling unavailable.');
    return result.value;
  };
  // Identity stays inside this world. A page may start on its last control,
  // where the first Tab legitimately moves focus out of the document.
  const startedOnControl=await evaluate(()=>{
    globalThis.targets=new Map();
    const e=document.activeElement;
    return !!e && e!==document.body && e!==document.documentElement;
  });
  const sample=()=>{
    const e=document.activeElement;
    if (!e || e===document.body || e===document.documentElement) return [0,0];
    const targets=globalThis.targets;
    if (!targets.has(e)) targets.set(e,targets.size+1);
    const id=targets.get(e);
    if (e.closest('[aria-hidden=true],[inert]') || !e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})) return [id,2];
    const r=e.getBoundingClientRect();
    if (r.right<=0 || r.bottom<=0 || r.left>=innerWidth || r.top>=innerHeight) return [id,3];
    if (r.width>4 && r.height>4 && r.left>=0 && r.top>=0 && r.right<=innerWidth && r.bottom<=innerHeight) {
      const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
      if (hit && !e.contains(hit) && !hit.contains(e) && hit.closest('label')?.control!==e) return [id,4];
    }
    return [id,1];
  };
  // Allow deliberate modal containment and composite widgets. Only suggest a
  // stall when there are at least two ordinary, enabled stops to move between.
  const alternatives=()=>{
    if (document.querySelector(':modal') || document.activeElement?.shadowRoot ||
        document.activeElement?.closest('dialog,[role=dialog],[role=alertdialog],[aria-modal=true]')) return false;
    const controls=document.querySelectorAll('a[href],button,input,select,textarea');
    let count=0;
    for (let i=0;i<Math.min(controls.length,200);i++) {
      const e=controls[i];
      if (e.tabIndex<0 || e.matches(':disabled,input[type=radio]') ||
          e.closest('[aria-disabled=true],[aria-hidden=true],[inert],[aria-modal=true]') ||
          !e.getClientRects().length || !e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})) continue;
      if (++count===2) return true;
    }
    return false;
  };
  const warnings=new Set();
  const tab={key:'Tab',code:'Tab',windowsVirtualKeyCode:9};
  let presses=0,distinct=0,previous=0,repeats=0;
  for(let i=0; i<8; i++) {
    signal.throwIfAborted();
    await cdp('Input.dispatchKeyEvent',{type:'rawKeyDown',...tab});
    await cdp('Input.dispatchKeyEvent',{type:'keyUp',...tab});
    presses++;
    const [id,flag]=await evaluate(sample);
    if (!id) break;
    distinct=Math.max(distinct,id);
    repeats=id===previous ? repeats+1 : 0;
    previous=id;
    if (flag===2) warnings.add('Tab reached a hidden element. Check focus order and hidden panels.');
    if (flag===3) warnings.add('Tab moved focus outside the viewport. Check scrolling and offscreen menus.');
    if (flag===4) warnings.add('A tab stop may be obscured. Check overlays and sticky layers.');
  }
  if (((!distinct && !startedOnControl) || repeats>=3) && await evaluate(alternatives)) {
    warnings.add(distinct ? 'Repeated Tab presses left focus on the same control. Check keyboard navigation.' :
      'Tab did not reach a control. Check keyboard navigation.');
  }
  return {warnings:[...warnings],summary:presses+' Tab '+(presses===1?'press':'presses')+', '+distinct+
    ' distinct focus '+(distinct===1?'target':'targets')};
}

// Both the automatic check and the interactive local tab use the same
// restricted session. Never reuse the session for an online browser.
function restrictToSite(ses,{read,url},issues,onMissing,deepBuild=false) {
  ses.enableNetworkEmulation({offline:true});
  ses.setPermissionCheckHandler(()=>false);
  ses.setPermissionRequestHandler((_wc,_permission,reply)=>reply(false));
  ses.setDevicePermissionHandler(()=>false);
  ses.on('will-download',e=>e.preventDefault());
  ses.webRequest.onBeforeRequest((d,cb)=>cb({cancel:d.method!=='GET' || !d.url.startsWith(origin+'/') ||
    (d.resourceType==='mainFrame' && d.url!==url)}));
  // A standard HTTPS origin supports relative URLs and module scripts without
  // registering a privileged scheme globally. No request is sent to a server.
  ses.protocol.handle('https',async request=>{
    let file;
    try {
      if (request.method!=='GET' || !request.url.startsWith(origin+'/')) throw Error();
      file = decodeURIComponent(new URL(request.url).pathname.slice(1));
      return await read(file);
    } catch {
      if (request.url===url) onMissing();
      if (file && file!=='favicon.ico' && issues.size<6)
        issues.add(deepBuild?'Unavailable local asset':'Unavailable local asset '+file.replace(/[\x00-\x1f]/g,'').slice(0,100));
      return new Response('',{status:404,headers:{'content-security-policy':policy}});
    }
  });
}

async function disableConnections(cdp) {
  // Shut off peer discovery and speculative connections in addition to CSP,
  // per-session offline mode and the request allowlist.
  await cdp('Page.addScriptToEvaluateOnNewDocument',{source:
    "for(const k of ['RTCPeerConnection','webkitRTCPeerConnection','WebTransport']) Object.defineProperty(window,k,{value:undefined})"
  });
}

async function render(cwd,entry,signal,width,height,deepBuild,capture=true,formIndex,designReview=false,artwork=false) {
  const {read,url} = await assets(cwd,entry,signal);
  signal.throwIfAborted();
  const ses = session.fromPartition('code-review-'+randomUUID(),{cache:false});
  const issues = new Set();
  let missingPage = false;
  restrictToSite(ses,{read,url},issues,()=>{missingPage=true;},deepBuild);
  const view = new WebContentsView({webPreferences:{
    // An unattached view can otherwise stall Chromium screenshot capture.
    offscreen:true, session:ses, sandbox:true, nodeIntegration:false, contextIsolation:true, webviewTag:false,
    backgroundThrottling:false, spellcheck:false, disableDialogs:true, autoplayPolicy:'user-gesture-required',
  }});
  const wc = view.webContents;
  const dispose = ()=>{ if (!wc.isDestroyed()) wc.close({waitForBeforeUnload:false}); };
  signal.addEventListener('abort',dispose,{once:true});
  try {
    view.setBounds({x:0,y:0,width,height});
    wc.setAudioMuted(true);
    wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    wc.setWindowOpenHandler(()=>({action:'deny'}));
    for (const ev of ['will-frame-navigate','will-navigate','will-redirect','will-attach-webview'])
      wc.on(ev,e=>{ e.preventDefault(); issues.add('Unexpected page navigation blocked'); });
    await wc.loadURL('about:blank');
    wc.debugger.attach('1.3');
    const cdp=(method,params)=>wc.debugger.sendCommand(method,params);
    wc.debugger.on('message',(_e,method,data)=>{
      if (method!=='Runtime.exceptionThrown' || issues.size>=8) return;
      const err = data.exceptionDetails;
      const kind = deepBuild?'exception':String(err.exception?.className || 'Exception').replace(/[^a-zA-Z]/g,'').slice(0,40);
      issues.add('Uncaught '+kind+' at line '+(err.lineNumber+1));
    });
    await cdp('Page.enable');
    await cdp('Runtime.enable');
    const phone = width<600;
    await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:phone});
    await cdp('Emulation.setScrollbarsHidden',{hidden:true});
    if (deepBuild && width===320) await cdp('Emulation.setEmulatedMedia',{
      features:[{name:'prefers-reduced-motion',value:'reduce'}],
    });
    if (phone) await cdp('Emulation.setTouchEmulationEnabled',{enabled:true});
    await disableConnections(cdp);
    // Inline redirects can reject the initial navigation promise even when
    // Chromium stays on the requested document. Never expose the redirect URL.
    const failure = await wc.loadURL(url).catch(error=>error.code || 'ERR_FAILED');
    signal.throwIfAborted();
    if (wc.getURL().split('#')[0]!==url || missingPage || (failure && failure!=='ERR_ABORTED'))
      throw Error('The web entry could not be loaded. Use an existing static HTML build.');
    if (failure) issues.add('Unexpected page navigation blocked');
    const cadence=await wc.executeJavaScriptInIsolatedWorld(999,[{code:`(async()=>{
      await Promise.race([document.fonts.ready,new Promise(r=>setTimeout(r,450))]);
      const timing=await (${canvasCadence.toString()})();
      for (const a of document.getAnimations().slice(0,300)) {
        if (a.effect?.getComputedTiming().endTime<2400) try{a.finish()}catch{}
      }
      // Chromium can suspend animation frames indefinitely for a background
      // view. Flush layout and allow a paint without depending on visibility.
      document.documentElement.getBoundingClientRect();
      await new Promise(r=>setTimeout(r,50));
      return timing;
    })()`}]);
    if(artwork){
      // Only a disposable offline page can supply pixels. Never take paths,
      // JavaScript or native commands from the renderer.
      const pictures=await wc.executeJavaScriptInIsolatedWorld(999,[{code:`(() => {
        const out=[];
        for(const c of document.querySelectorAll('canvas[data-sy-export]')){
          const name=c.getAttribute('data-sy-export');
          if(!/^sy-art-[1-4][.]png$/.test(name)||out.length>=4||c.width>4096||c.height>4096||c.width*c.height>4194304)throw Error('Invalid art canvas');
          const png=c.toDataURL('image/png');
          if(png.length>7000000)throw Error('Oversized art canvas');
          out.push([name,png]);
        }
        return out;
      })()`}]);
      return pictures.map(([name,png])=>[name,Buffer.from(png.slice('data:image/png;base64,'.length),'base64')]);
    }
    if (formIndex!==undefined) {
      signal.throwIfAborted();
      if (issues.size) throw Error('Cannot sample a broken page.');
      const action=await sampleForm(cdp,formIndex);
      signal.throwIfAborted();
      return {...action,exception:[...issues].some(issue=>issue.startsWith('Uncaught ')),
        blocked:issues.has('Unexpected page navigation blocked')};
    }
    const report = await diagnose(cdp,deepBuild);
    if(cadence) report.summary+=', '+cadence;
    signal.throwIfAborted();
    const keyboard=[];
    if (capture) {
      const {data} = await cdp('Page.captureScreenshot',{format:'png'});
      const screenshot = Buffer.from(data,'base64');
      if (!screenshot.length || screenshot.length>5*1024*1024) throw Error('Invalid web preview screenshot.');
      report.screenshot=screenshot;
      if(designReview && !deepBuild){
        try{
          const {cssContentSize}=await cdp('Page.getLayoutMetrics');
          const end=Math.floor(cssContentSize.height-height);
          if(end>height*.75 && end<1000000){
            const strips=[];
            for(const y of [Math.round(end/2),end]){
              signal.throwIfAborted();
              const {data}=await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y,width,height,scale:.5}});
              if(!data||data.length>3*1024*1024)break;
              strips.push(Buffer.from(data,'base64'));
            }
            if(strips.length===2)report.strips=strips;
          }
        }catch{signal.throwIfAborted()} // optional samples, preserve main capture
      }
      if (deepBuild && !phone) {
        try {
          const sample=await inspectTabStops(cdp,signal);
          report.summary+=', '+sample.summary;
          keyboard.push(...sample.warnings);
        } catch {
          signal.throwIfAborted();
          keyboard.push('Keyboard sampling unavailable. Check tab order manually.');
        }
      }
    }
    // A focus or key handler may have thrown after the resting screenshot.
    const combined=[...issues,...keyboard,...report.issues];
    return {...report,issues:deepBuild?[...new Set(combined)].slice(0,18):combined.slice(0,10)};
  } finally {
    signal.removeEventListener('abort',dispose);
    dispose();
    ses.protocol.unhandle('https');
    ses.webRequest.onBeforeRequest((_d,cb)=>cb({cancel:true}));
    void ses.clearData().catch(()=>{});
  }
}

// A failed optional sample must not hide the primary measurements.
async function checkForms(cwd,entry,signal,formsAllowed) {
  const cancel=new AbortController();
  const bounded=AbortSignal.any([signal,cancel.signal,AbortSignal.timeout(8000)]);
  const check=()=>{ if(!formsAllowed())cancel.abort(); };
  check();
  const watch=setInterval(check,50);
  const {promise,reject}=Promise.withResolvers();
  const stop=()=>reject(bounded.reason);
  bounded.addEventListener('abort',stop,{once:true});
  try {
    bounded.throwIfAborted();
    return await Promise.race([promise,formChecks(index=>{
      check();
      bounded.throwIfAborted();
      return render(cwd,entry,bounded,1280,800,true,false,index);
    },bounded)]);
  } catch {
    signal.throwIfAborted();
    return {warnings:[],summary:'Offline forms skipped or interrupted. Verify manually.'};
  } finally {
    clearInterval(watch);
    bounded.removeEventListener('abort',stop);
  }
}

async function checkWebsite({cwd,entry,signal,deepBuild=false,designReview=false,tryForms=false,formsAllowed=()=>true}) {
  const deep=deepBuild===true;
  const sample=deep && tryForms===true;
  const timeout = AbortSignal.timeout(sample ? 24000 : deep ? 15000 : 12000);
  const stop = signal ? AbortSignal.any([signal,timeout]) : timeout;
  stop.throwIfAborted();
  const work = async () => {
    const desktop = await render(cwd,entry,stop,1280,800,deep,true,undefined,designReview);
    const mobile = await render(cwd,entry,stop,390,844,deep,true,undefined,designReview);
    const tablet = deep && await render(cwd,entry,stop,820,1024,true,false);
    const narrow = deep && await render(cwd,entry,stop,320,640,true,false);
    const issues = [];
    if (deep) {
      // The runtime includes only the first few hints in its repair prompt.
      // Merge shared findings and surface failures unique to a breakpoint.
      const groups=new Map();
      for (const [label,report] of [['Desktop',desktop],['Tablet',tablet],['Mobile',mobile],['Narrow',narrow]]) {
        for (const issue of report.issues) {
          if (!groups.has(issue)) groups.set(issue,[]);
          groups.get(issue).push(label);
        }
      }
      const rank=([issue,views])=>/^(?:Uncaught |No visible text|Horizontal overflow|Unavailable local asset)/.test(issue)?0:views.length;
      for (const [issue,views] of [...groups].sort((a,b)=>rank(a)-rank(b))) {
        issues.push(views.join('/')+': '+issue);
      }
    } else {
      issues.push(...desktop.issues.map(s=>'Desktop: '+s), ...mobile.issues.map(s=>'Mobile: '+s));
    }
    const forms=sample && await checkForms(cwd,entry,stop,formsAllowed);
    if(forms)issues.unshift(...forms.warnings);
    let signature;
    if(!deep)try{
      const {measure}=require('./code-studio.cjs');
      signature=[measure(desktop),measure(mobile)];
    }catch{}
    return {
      summary: 'Offline Chromium. Desktop '+desktop.summary+'. Mobile '+mobile.summary+'.'+
        (tablet?' Tablet '+tablet.summary+'. Narrow (reduced motion) '+narrow.summary+'.':'')+
        (desktop.external || mobile.external || tablet?.external || narrow?.external ? ' Remote assets were blocked.' : '')+(forms?' '+forms.summary:''),
      issues,
      signature,strips:[desktop.strips,mobile.strips],screenshots:[desktop.screenshot,mobile.screenshot],
    };
  };
  const {promise, reject} = Promise.withResolvers();
  const cancel = ()=>reject(stop.reason);
  stop.addEventListener('abort',cancel,{once:true});
  try { return await Promise.race([work(),promise]); }
  finally { stop.removeEventListener('abort',cancel); }
}

async function bake(cwd,signal){
  const stop=AbortSignal.any([signal,AbortSignal.timeout(15000)]);
  return render(cwd,'sy-art.html',stop,1280,800,false,false,undefined,false,true);
}
module.exports = {bake,checkWebsite, assets, restrictToSite, disableConnections};
