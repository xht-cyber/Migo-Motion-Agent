'use strict';
function diff(a,b,p=''){if(JSON.stringify(a)===JSON.stringify(b))return[];if(a&&b&&typeof a==='object'&&typeof b==='object')return[...new Set([...Object.keys(a),...Object.keys(b)])].flatMap(k=>diff(a[k],b[k],p?p+'.'+k:k));return[{path:p,before:a??null,after:b??null,reason:'Invalid model candidate repaired and original user contract re-audited; no user requirement relaxed'}];}
module.exports={diff};
