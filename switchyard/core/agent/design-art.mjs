// Standalone browser-only helpers. No host API, fetch, package or shell.
// Expand only a new marker inside an assigned document in the candidate checkout.
import {workspaceTools} from './tools.mjs';

function artwork(){
  const seed=n=>()=>((n=(Math.imul(n,1664525)+1013904223)>>>0)/4294967296);
  function project(yaw,pitch,focal,cx,cy){
    const a=Math.cos(yaw),b=Math.sin(yaw),c=Math.cos(pitch),d=Math.sin(pitch);
    return (x,y,z)=>{
      const k=z*a-x*b,depth=y*d+k*c,s=focal/Math.max(1,focal+depth);
      return [cx+(x*a+z*b)*s,cy+(y*c-k*d)*s,depth];
    };
  }
  function texture(w,h,paint){
    const canvas=document.createElement('canvas');
    canvas.width=Math.min(2048,Math.max(1,w));canvas.height=Math.min(2048,Math.max(1,h));
    const ctx=canvas.getContext('2d');
    paint(ctx,canvas.width,canvas.height);
    return canvas;
  }
  function shader(canvas,fragment){
    const gl=canvas.getContext('webgl',{alpha:true,antialias:false});
    if(!gl)return null;
    const program=gl.createProgram();
    for(const [type,source] of [[gl.VERTEX_SHADER,'attribute vec2 xy;void main(){gl_Position=vec4(xy,0.,1.);}'],[gl.FRAGMENT_SHADER,fragment]]){
      const s=gl.createShader(type);
      gl.shaderSource(s,source);gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){gl.deleteShader(s);gl.deleteProgram(program);return null;}
      gl.attachShader(program,s);gl.deleteShader(s);
    }
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS)){gl.deleteProgram(program);return null;}
    gl.useProgram(program);
    const buffer=gl.createBuffer(),xy=gl.getAttribLocation(program,'xy');
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    gl.enableVertexAttribArray(xy);gl.vertexAttribPointer(xy,2,gl.FLOAT,false,0,0);
    const clock=gl.getUniformLocation(program,'time'),size=gl.getUniformLocation(program,'resolution');
    return seconds=>{
      gl.viewport(0,0,canvas.width,canvas.height);
      gl.uniform1f(clock,seconds);gl.uniform2f(size,canvas.width,canvas.height);
      gl.drawArrays(gl.TRIANGLES,0,3);
    };
  }
  window.SceneKit={seed,project,texture,shader};
}
const marker='<!--SY:ART-->';
export const artGuide='Optional isolated HTML graphics tools: put <!--SY:ART--> once before your own scripts. Before rendering the host replaces it with a standalone browser script exposing SceneKit.seed(integer) returning a seeded random function, SceneKit.project(yawRadians,pitchRadians,focalPixels,cx,cy) returning (x,y,z)=>[screenX,screenY,depth], SceneKit.texture(width,height,(ctx,w,h)=>{}) returning a generated canvas image, SceneKit.shader(canvas,WebGL1FragmentSource) returning draw(seconds) or null with uniforms float time and vec2 resolution. Always provide a static fallback. No marker in modules.';
export async function expandArt(dir,files,signal){
  const html=files.filter(f=>/\.html?$/i.test(f));
  if(!html.length)return;
  const ws=workspaceTools({roots:{role:dir},access:'workspace_write',signal,workerFiles:html});
  for(const path of html){
    const text=await ws.preview.text(path).catch(()=>null);
    if(!text?.includes(marker))continue;
    await ws.call('read_file',{path,root:'role'});
    await ws.call('edit_file',{path,root:'role',before:marker,after:'<script>('+artwork.toString()+')()</script>'});
  }
}
