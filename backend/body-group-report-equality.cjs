'use strict';
// Compare recomputed diagnostic FK samples across Node/Electron V8 versions.
// This is NOT a geometry/constraint tolerance: both audits independently pass.
// Serialized motion, identity, counts, time intervals and verdicts stay exact.
const policy={version:'fk-report-equality-1',relative_machine_epsilon_factor:8,allowed_path:'paths.<index>.points.(left_hand|right_hand).<axis>'};
function equal(a,b,path=''){
 if(a===b)return true;
 if(typeof a==='number'&&typeof b==='number')return /^paths\.\d+\.points\.(left_hand|right_hand)\.[012]$/.test(path)&&Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=policy.relative_machine_epsilon_factor*Number.EPSILON*Math.max(1,Math.abs(a),Math.abs(b));
 if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
 const keys=Object.keys(a);return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&equal(a[k],b[k],path?path+'.'+k:k));
}
module.exports={equal,policy};
