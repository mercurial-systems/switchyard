import { useEffect, useRef } from "react";
import * as T from "three";

// One small, transparent viewport. The report stays native text even without WebGL.
export function ReportFigure({kind,seed,play}:{kind:"orbit"|"layers"|"core";seed:number;play:number}){
  const ref=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const canvas=ref.current!;
    const gl=canvas.getContext("webgl2",{alpha:true,antialias:true,powerPreference:"low-power"});
    if(!gl) {
      canvas.dataset.ready="fallback";
      return;
    }
    const renderer=new T.WebGLRenderer({canvas,context:gl,alpha:true,antialias:true});
    renderer.setSize(720,600,false);
    const scene=new T.Scene(), camera=new T.OrthographicCamera(-2.16,2.16,1.8,-1.8,.1,20);
    camera.position.z=7;
    const root=new T.Group(), spindle=new T.Group();
    scene.add(root);
    root.add(spindle);
    const warm=kind==="orbit";
    const metal=new T.MeshStandardMaterial({color:warm?0xeabb70:0x99c3d2,metalness:.52,roughness:.34});
    const dark=new T.MeshStandardMaterial({color:warm?0x50311d:0x172d42,roughness:.51,metalness:.25});
    const fine=new T.MeshBasicMaterial({color:warm?0xffdb95:0xa8e8ff});
    const key=new T.DirectionalLight(0xfff2dc,4.2);
    key.position.set(-4,5,2);
    const rim=new T.DirectionalLight(warm?0xffac49:0x7dbeff,6);
    rim.position.set(3,1,-3);
    scene.add(key,rim,new T.HemisphereLight(0xdcedff,0x36281d,1.15));
    function mesh(parent:T.Object3D,geometry:T.BufferGeometry,material:T.Material){
      const obj=new T.Mesh(geometry,material);
      parent.add(obj);
      return obj;
    }
    const ring=(r:number,width:number)=>new T.TorusGeometry(r,width,8,128);
    const plates:T.Mesh[]=[];
    if(warm){
      mesh(spindle,new T.SphereGeometry(.82,64,48),dark);
      const cage=new T.WireframeGeometry(new T.SphereGeometry(.823,24,12));
      spindle.add(new T.LineSegments(cage,new T.LineBasicMaterial({color:0xffcc78,transparent:true,opacity:.25})));
      mesh(root,ring(1.47,.023),metal);
      mesh(root,ring(1.53,.005),fine);
      mesh(root,ring(1.25,.035),metal).rotation.x=1.16;
      mesh(spindle,ring(1.06,.019),metal).rotation.y=1.15;
      mesh(root,new T.CylinderGeometry(.015,.015,3.28,12),metal);
      const ticks=new T.InstancedMesh(new T.BoxGeometry(.012,.064,.018),metal,96);
      const dummy=new T.Object3D();
      for(let i=0;i<96;i++){
        const a=i*Math.PI/48;
        dummy.position.set(-Math.sin(a)*1.41,Math.cos(a)*1.41,0);
        dummy.rotation.z=a;
        dummy.scale.y=i%8===0?2:1;
        dummy.updateMatrix();
        ticks.setMatrixAt(i,dummy.matrix);
      }
      root.add(ticks);
      mesh(spindle,new T.SphereGeometry(.095,32,20),fine).position.set(1.22,.26,0);
    } else {
      const count=4+seed%3;
      for(let i=0;i<count;i++){
        const shape=kind==="layers"?new T.BoxGeometry(1.95,.085,1.48):new T.CylinderGeometry(1.08,1.08,.13,8);
        const plate=mesh(spindle,shape,i===count-2?metal:dark);
        plate.add(new T.LineSegments(new T.EdgesGeometry(shape),new T.LineBasicMaterial({color:0xb6e6ff,transparent:true,opacity:.64})));
        plates.push(plate);
      }
      if(kind==="core") mesh(root,ring(1.48,.013),metal).rotation.x=1.25;
    }
    let frame=0,elapsed=0,previous=0,visible=false;
    const reduce=matchMedia("(prefers-reduced-motion: reduce)");
    const duration=4600;
    function draw(now:number){
      frame=0;
      if(!visible || document.hidden) return;
      if(previous) elapsed+=Math.min(80,now-previous);
      previous=now;
      const t=reduce.matches?1:Math.min(1,elapsed/duration);
      const ease=1-Math.pow(1-t,3);
      root.rotation.set(warm ? .29 : .47,warm?-.45:0,warm?-.48:-.13);
      spindle.rotation.y=.52+(seed%19)*.018-(1-ease)*1.65;
      plates.forEach((p,i)=>p.position.y=(i-(plates.length-1)/2)*(.12+ease*.26));
      root.position.y=-.22*(1-ease);
      renderer.render(scene,camera);
      canvas.dataset.ready="true";
      if(t<1) frame=requestAnimationFrame(draw);
    }
    function sync(){
      cancelAnimationFrame(frame);
      previous=0;
      if(visible && !document.hidden) frame=requestAnimationFrame(draw);
    }
    const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync();});
    observer.observe(canvas);
    document.addEventListener("visibilitychange",sync);
    reduce.addEventListener("change",sync);
    return ()=>{
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener("visibilitychange",sync);
      reduce.removeEventListener("change",sync);
      scene.traverse(o=>{
        if(o instanceof T.Mesh || o instanceof T.LineSegments){
          o.geometry.dispose();
          o.material.dispose();
        }
        if(o instanceof T.InstancedMesh) o.dispose();
      });
      renderer.dispose();
    };
  },[kind,seed,play]);
  return <>
    <canvas ref={ref} aria-hidden="true"/>
    <svg viewBox="0 0 240 200" fill="none" stroke="currentColor" aria-hidden="true">
      {kind==="orbit"?<g transform="rotate(28 120 100)">
        <circle cx="120" cy="100" r="81" strokeDasharray="1 4" strokeWidth="4"/>
        <circle cx="120" cy="100" r="86"/>
        <circle cx="120" cy="100" r="48" fill="currentColor" fillOpacity=".12"/>
        <ellipse cx="120" cy="100" rx="20" ry="48"/>
        <ellipse cx="120" cy="100" rx="73" ry="15"/>
        <circle cx="193" cy="100" r="4" fill="currentColor"/>
      </g>: [4,3,2,1,0].map(i=>
        <path key={i} transform={`translate(0 ${i*19})`} d="M48 58 120 25 192 58 120 91Z" fill="currentColor" fillOpacity={i===1?".24":".04"}/>)}
    </svg>
  </>;
}
