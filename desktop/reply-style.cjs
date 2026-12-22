'use strict';
const X=require('../backend/execution-context.cjs');
const prefs=()=>({detail:'normal',avoid_repeat:true,...(X.current().allowPreferences?X.current().preferences:{})});
function normalized(t){return String(t).replace(/不规范|口语|随意/g,'粗糙').replace(/能够|可不可以|能不能/g,'可以').replace(/[^\p{L}\p{N}]/gu,'');}
function similarity(a,b){a=normalized(a);b=normalized(b);if(a===b)return 1;const grams=s=>new Set(Array.from({length:Math.max(0,s.length-1)},(_,i)=>s.slice(i,i+2))),x=grams(a),y=grams(b),common=[...x].filter(v=>y.has(v)).length;return 2*common/Math.max(1,x.size+y.size);}
function repeats(text,messages){return prefs().avoid_repeat&&messages.filter(m=>m.role==='assistant'&&m.answer?.text).slice(-3).some(m=>similarity(text,m.answer.text)>.86);}
function instructions(){return '用户表达偏好：'+JSON.stringify(prefs())+'。brief应简短直接；detailed提供步骤、理由和必要例子。先回答当前新增问题，不仅替换旧答同义词；不要保证每次回答一定不同。';}
module.exports={prefs,similarity,repeats,instructions};
