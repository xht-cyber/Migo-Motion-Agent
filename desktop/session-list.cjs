'use strict';
const fs=require('node:fs/promises'),path=require('node:path');

function sessionList(directory){
 const cache=new Map();
 const summary=(c,id,stat)=>{
  if(c.id!==id||!Array.isArray(c.messages))throw Error('Invalid conversation');
  return {id,title:c.title,updated_at:c.updated_at||stat.mtime.toISOString(),
   count:c.messages.filter(message=>message.role==='user').length};
 };
 async function read(name){
  const id=name.slice(0,-5),file=path.join(directory,name);
  let stat;
  try{
   stat=await fs.stat(file);
   const stamp=[stat.size,stat.mtimeMs,stat.ctimeMs,stat.ino].join(':');
   if(cache.get(name)?.stamp===stamp)return cache.get(name).row;
   const row=summary(JSON.parse(await fs.readFile(file,'utf8')),id,stat);
   cache.set(name,{stamp,row});
   return row;
  }catch{
   cache.delete(name);
   if(!stat)return null;
   try{return summary(JSON.parse(await fs.readFile(file+'.bak','utf8')),id,stat);}
   catch{return {id,title:'会话记录损坏（请检查备份）',updated_at:stat.mtime.toISOString(),count:0,error:true};}
  }
 }
 return async function list(){
  const names=(await fs.readdir(directory)).filter(name=>/^[a-f0-9-]{36}\.json$/.test(name));
  if(cache.size){
   const present=new Set(names);
   for(const name of cache.keys())if(!present.has(name))cache.delete(name);
  }
  const rows=[];
  // Bound the number of large, cold conversation reads resident at once.
  for(let i=0;i<names.length;i+=4)
   rows.push(...await Promise.all(names.slice(i,i+4).map(read)));
  return rows.filter(Boolean).sort((a,b)=>b.updated_at.localeCompare(a.updated_at));
 };
}

module.exports={sessionList};
