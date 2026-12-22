/* Recording-scoped display correction. Never edits motion, mapping or analysis values. */
(function(root){
'use strict';
const data=typeof module!=='undefined'&&module.exports?require('./avatar-calibration-data.json'):JSON.parse(document.getElementById('avatar-calibration-data').textContent);
function stable(v){if(Array.isArray(v))return v.map(stable);if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])]));return v;}
function motionKey(m){if(!m||!Array.isArray(m.Curves))return'';return JSON.stringify(stable({...m,Curves:m.Curves.slice().sort((a,b)=>a.Id.localeCompare(b.Id,'en'))}));}
function configKey(c){return JSON.stringify(stable(c));}
const sourceKey=motionKey(data.sourceMotion),headKey=configKey(data.sourceConfig);
const segments=[];for(const row of data.samples){let s=segments.at(-1);if(!s||row[0]-s.at(-1)[0]>data.maxGapSeconds+1e-6){s=[];segments.push(s);}s.push(row);}
function profileFor(m,c){return motionKey(m)===sourceKey&&configKey(c)===headKey?data:null;}
const smooth=x=>{x=Math.max(0,Math.min(1,x));return x*x*x*(10+x*(-15+6*x));};
function estimate(profile,time,target){
 if(profile!==data||!Number.isFinite(time)||!Number.isFinite(target))return null;
 const run=segments.find(s=>s.length>=3&&time>=s[0][0]&&time<=s.at(-1)[0]);if(!run)return null;
 let i=1;while(i<run.length-1&&run[i][0]<time)i++;
 const a=run[i-1],b=run[i],f=(time-a[0])/(b[0]-a[0]),delta=a[1]+f*(b[1]-a[1]),weight=smooth((time-run[0][0])/data.edgeBlendSeconds)*smooth((run.at(-1)[0]-time)/data.edgeBlendSeconds);
 return{roll:Math.max(-35,Math.min(35,target+delta*weight)),weight,videoTime:time+data.inferredOffsetSeconds};
}
const api={profileFor,estimate,motionKey,configKey,profile:data};root.MigoAvatarCalibration=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
