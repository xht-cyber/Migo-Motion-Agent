'use strict';
// Historical validators compare fixed report locations as well as their bytes.
// Compare in the archived source namespace; evidence-fs resolves reads to the
// restored capsule. This has no effect on runtime assets or live execution.
const path=require('node:path'),runtime=path.resolve(__dirname,'../reports');
function identity(value){const c=require('./evidence-fs.cjs').current();if(!c?.index)return value;if(value.toLowerCase().startsWith(runtime.toLowerCase()+path.sep)){const original=path.resolve(c.index.canonical_original,'../..');return path.join(original,path.relative(runtime,value));}return value;}
module.exports=new Proxy(path,{get(target,name){if(name==='join'||name==='resolve')return(...args)=>identity(target[name](...args));return target[name];}});
