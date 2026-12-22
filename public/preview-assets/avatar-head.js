/* Closed hood/screen topology. Eyes are a screen texture, never floating meshes. */
(function(root){
'use strict';
const PI=Math.PI,clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),add=(a,b)=>a.map((x,i)=>x+b[i]),sub=(a,b)=>a.map((x,i)=>x-b[i]),mul=(a,k)=>a.map(x=>x*k),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],unit=a=>mul(a,1/Math.max(1e-12,Math.hypot(...a)));
const SCREEN={rx:.147,top:.106,bottom:.083,textureBounds:[-.164,.164,-.101,.122]},OUTER={rx:.177,top:.147,bottom:.144};
function contour(a,bounds){const c=Math.cos(a),s=Math.sin(a),n=s>=0?2.05:3.05,ry=s>=0?bounds.top:bounds.bottom,r=(Math.abs(c/bounds.rx)**n+Math.abs(s/ry)**n)**(-1/n);return[r*c,r*s];}
function screenRadius(x,y){const n=y>=0?2.05:3.05,ry=y>=0?SCREEN.top:SCREEN.bottom;return(Math.abs(x/SCREEN.rx)**n+Math.abs(y/ry)**n)**(1/n);}
function frontRoundness(y){return 1-.22*(y/.147)**2;}
function screenDepth(x,y){const r=screenRadius(x,y);return(.105+.010*(1-r*r))*frontRoundness(y);}
function compact(all,faces,fur=[]){const used=[...new Set(faces.flat())],map=new Map(used.map((id,i)=>[id,i]));return{vertices:used.map(id=>all.vertices[id]),normals:used.map(id=>all.normals[id]),faces:faces.map(f=>f.map(id=>map.get(id))),fur};}
function build(){const vertices=[],faces=[],screenFaces=[],shellFaces=[],rings=[],N=80,screenRings=12,rimRings=10,backRings=12;
 vertices.push([0,0,screenDepth(0,0)]);
 function ring(point,screen=false){const ids=Array.from({length:N},(_,i)=>{vertices.push(point(i*2*PI/N));return vertices.length-1;}),previous=rings.at(-1);if(previous){for(let i=0;i<N;i++){const j=(i+1)%N;const a=[previous[i],ids[i],previous[j]],b=[previous[j],ids[i],ids[j]];faces.push(a,b);(screen?screenFaces:shellFaces).push(a,b);}}else for(let i=0;i<N;i++){const f=[0,ids[i],ids[(i+1)%N]];faces.push(f);screenFaces.push(f);}rings.push(ids);}
 for(let j=1;j<=screenRings;j++){const r=j/screenRings;ring(a=>{const p=mul(contour(a,SCREEN),r);return[...p,screenDepth(...p)];},true);}
 // The last screen ring is also the first hood ring. There is no intersecting rim sheet.
 for(let j=1;j<=rimRings;j++){const t=j/rimRings;ring(a=>{const inner=contour(a,SCREEN),outer=contour(a,OUTER),y=inner[1]+t*(outer[1]-inner[1]);return[inner[0]+t*(outer[0]-inner[0]),y,(.105*Math.cos(t*PI/2)+.025*Math.sin(t*PI))*frontRoundness(y)];});}
 for(let j=1;j<backRings;j++){const t=j/backRings*PI/2;ring(a=>[...mul(contour(a,OUTER),Math.cos(t)),-.128*Math.sin(t)]);}
 const pole=vertices.push([0,0,-.128])-1,last=rings.at(-1);for(let i=0;i<N;i++){const f=[last[i],pole,last[(i+1)%N]];faces.push(f);shellFaces.push(f);}
 // Accumulate geometric normals on the same welded manifold, including the seam.
 const normals=vertices.map(()=>[0,0,0]);for(const f of faces){const n=cross(sub(vertices[f[1]],vertices[f[0]]),sub(vertices[f[2]],vertices[f[0]]));for(const id of f)normals[id]=add(normals[id],n);}
 for(let i=0;i<normals.length;i++)normals[i]=unit(normals[i]);
 const all={vertices,normals,faces},fur=[];let seed=7411;const rnd=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
 // Sample only hood triangles; no hair can cross onto the black screen.
 const areas=shellFaces.map(f=>Math.hypot(...cross(sub(vertices[f[1]],vertices[f[0]]),sub(vertices[f[2]],vertices[f[0]])))/2),cdf=[];let area=0;for(const a of areas)cdf.push(area+=a);
 for(let i=0;i<2200;i++){const target=rnd()*area;let lo=0,hi=cdf.length-1;while(lo<hi){const mid=(lo+hi)>>1;if(cdf[mid]<target)lo=mid+1;else hi=mid;}const f=shellFaces[lo],u=Math.sqrt(rnd()),v=rnd(),weights=[1-u,u*(1-v),u*v],point=[0,1,2].map(k=>f.reduce((sum,id,j)=>sum+vertices[id][k]*weights[j],0)),normal=unit([0,1,2].map(k=>f.reduce((sum,id,j)=>sum+normals[id][k]*weights[j],0))),tangent=unit(cross(normal,Math.abs(normal[1])>.9?[1,0,0]:[0,1,0])),len=.0006+rnd()*.0011;fur.push({a:add(point,mul(normal,.00015)),b:add(add(point,mul(normal,len)),mul(tangent,(rnd()-.5)*.0012)),normal,tone:rnd()});}
 const screen=compact(all,screenFaces);screen.surface='screen';return{mesh:all,screen,shell:compact(all,shellFaces,fur),screenBoundary:rings[screenRings-1],outerBoundary:rings[screenRings+rimRings-1],eyesMode:'screen-texture'};
}
const geometry=build();
function values(eyes={}){return{openL:clamp(eyes.present?eyes.openL:1,0,2),openR:clamp(eyes.present?eyes.openR:1,0,2),smileL:clamp(eyes.present?eyes.smileL:0,0,1),smileR:clamp(eyes.present?eyes.smileR:0,0,1),gazeX:clamp(eyes.gazeX||0,-1,1),gazeY:clamp(eyes.gazeY||0,-1,1)};}
function paint(ctx,eyes){const e=values(eyes),w=ctx.canvas.width,h=ctx.canvas.height,[x0,x1,y0,y1]=SCREEN.textureBounds,sx=w/(x1-x0),sy=h/(y1-y0),X=x=>(x-x0)*sx,Y=y=>(y1-y)*sy;
 ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,w,h);const glass=ctx.createRadialGradient(w*.43,h*.10,0,w*.48,h*.48,w*.7);glass.addColorStop(0,'#363a3d');glass.addColorStop(.55,'#24292d');glass.addColorStop(1,'#14191d');ctx.fillStyle=glass;ctx.fillRect(0,0,w,h);
 // Screen/button graphics are painted into this surface, with no geometric depth.
 const nx=X(0),ny=Y(.013),nr=.018*sx,button=ctx.createRadialGradient(nx-nr*.25,ny-nr*.35,0,nx,ny,nr);button.addColorStop(0,'#30363b');button.addColorStop(.7,'#22292e');button.addColorStop(1,'#10171b');ctx.fillStyle=button;ctx.beginPath();ctx.ellipse(nx,ny,nr,nr*sy/sx,0,0,2*PI);ctx.fill();ctx.strokeStyle='#11171c';ctx.lineWidth=1.5;ctx.stroke();
 for(const[i,x]of[-.074,.074].entries()){const open=i?e.openR:e.openL,smile=i?e.smileR:e.smileL,cx=X(x),cy=Y(.025),rx=.030*sx,ry=.037*sy;
  ctx.save();ctx.translate(cx,cy);ctx.rotate(i?.065:-.065);
  if(open<.07||smile>.8){ctx.strokeStyle='#efc6e3';ctx.lineWidth=3.2;ctx.lineCap='round';ctx.beginPath();ctx.moveTo(-rx*.85,1);ctx.quadraticCurveTo(0,smile>.8?-ry*.60:ry*.18,rx*.85,1);ctx.stroke();ctx.restore();continue;}
  const oy=(open<=1?open:1+.15*(open-1))*(1-.65*smile),height=ry*oy;
  const socket=ctx.createRadialGradient(-rx*.15,-height*.1,rx*.4,0,0,rx*1.22);socket.addColorStop(0,'#1b2028');socket.addColorStop(.8,'#11161d');socket.addColorStop(1,'#34383f');ctx.fillStyle=socket;ctx.beginPath();ctx.ellipse(0,0,rx*1.12,height*1.08,0,0,2*PI);ctx.fill();
  ctx.save();ctx.beginPath();ctx.ellipse(0,0,rx,height,0,0,2*PI);ctx.clip();const rim=ctx.createLinearGradient(-rx,-height,rx,height);rim.addColorStop(0,'#f1bfdc');rim.addColorStop(.4,'#f9cce5');rim.addColorStop(.7,'#b6c9d1');rim.addColorStop(1,'#e6adcf');ctx.fillStyle=rim;ctx.fillRect(-rx,-height,2*rx,2*height);
  ctx.translate(e.gazeX*rx*.18,-e.gazeY*height*.16);const iris=ctx.createRadialGradient(0,height*.18,rx*.28,0,0,rx*.90);iris.addColorStop(0,'#091a20');iris.addColorStop(.5,'#294f53');iris.addColorStop(.72,'#4b947b');iris.addColorStop(.88,'#9fc98b');iris.addColorStop(1,'#203842');ctx.fillStyle=iris;ctx.beginPath();ctx.ellipse(0,0,rx*.83,height*.9,0,0,2*PI);ctx.fill();
  for(let j=0;j<100;j++){const a=j/100*2*PI,r0=.63+.09*Math.sin(j*17.31);ctx.strokeStyle=j%4===0?'#bfce9b99':j%3===0?'#376e5daa':'#72b58e88';ctx.lineWidth=.6;ctx.beginPath();ctx.moveTo(Math.cos(a)*rx*r0,Math.sin(a)*height*r0);ctx.lineTo(Math.cos(a)*rx*.79,Math.sin(a)*height*.87);ctx.stroke();}
  const pupil=ctx.createRadialGradient(0,-height*.12,0,0,-height*.1,rx*.64);pupil.addColorStop(0,'#070e14');pupil.addColorStop(.8,'#09131b');pupil.addColorStop(1,'#182a36');ctx.fillStyle=pupil;ctx.beginPath();ctx.ellipse(0,-height*.10,rx*.59,height*.64,0,0,2*PI);ctx.fill();
  ctx.fillStyle='#fff7ff';ctx.beginPath();ctx.ellipse(-rx*.27,-height*.43,rx*.22,height*.19,-.25,0,2*PI);ctx.fill();ctx.fillStyle='#edcfe3';ctx.beginPath();ctx.ellipse(rx*.24,-height*.18,rx*.095,height*.10,0,0,2*PI);ctx.fill();ctx.restore();
  ctx.strokeStyle='#d8b5d1aa';ctx.lineWidth=1.6;ctx.beginPath();ctx.ellipse(0,0,rx*1.02,height*1.01,0,PI,2*PI);ctx.stroke();ctx.restore();
 }
 ctx.restore();
}
let textureCanvas=null,textureKey='';
function texture(eyes,create){const e=values(eyes),key=JSON.stringify(Object.values(e).map(x=>Math.round(x*1000)/1000));if(!textureCanvas){const factory=create||(typeof document!=='undefined'?()=>document.createElement('canvas'):null);if(!factory)return null;textureCanvas=factory();textureCanvas.width=768;textureCanvas.height=512;}
 if(key!==textureKey){paint(textureCanvas.getContext('2d'),eyes);textureKey=key;}return{canvas:textureCanvas,key};}
function uv(point){const[x0,x1,y0,y1]=SCREEN.textureBounds;return[(point[0]-x0)/(x1-x0),(y1-point[1])/(y1-y0)];}
const api={SCREEN,OUTER,geometry,screenRadius,screenDepth,paint,texture,uv};root.MigoHead=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
