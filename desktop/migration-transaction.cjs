'use strict';

const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const Evidence=require('../backend/evidence-fs.cjs'),Records=require('./job-records.cjs');
const indexNames=['migration-index.json','migration-index.json.sha256'];
const directoryPattern=/^\.migration-transaction-([a-f0-9-]{36})$/;
const cleanupPattern=/^\.migration-cleanup-[a-f0-9-]{36}$/;
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const fingerprint=f=>fs.existsSync(f)?hash(fs.readFileSync(f)):null;
const receiptPath=(dir,id)=>path.join(dir,'migration-backups',id,'receipt.json');
const relative=(dir,file)=>path.relative(dir,file).replace(/\\/g,'/');
function parentPaths(file){
 const names=file.split('/');
 return names.slice(0,-1).map((_,i)=>names.slice(0,i+1).join('/'));
}

function cleanup(dir,stage){
 const trash=path.join(dir,'.migration-cleanup-'+crypto.randomUUID());
 fs.renameSync(stage,trash);
 try{fs.rmSync(trash,{recursive:true});}catch{}
}

function replace(stage,dest,bytes){
 const tmp=path.join(stage,'index-'+crypto.randomUUID()+'.tmp'),fd=fs.openSync(tmp,'wx');
 try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 fs.renameSync(tmp,dest);
}

function stageJournal(dir,stage,archive,entries){
 const id=directoryPattern.exec(path.basename(stage))[1],indices=indexNames.map(name=>{
  const dest=Evidence.safe(dir,name),before=fs.existsSync(dest)?fs.readFileSync(dest):null;
  return {name,old_sha256:before?hash(before):null,old_base64:before?.toString('base64')??null,
   new_sha256:fingerprint(path.join(stage,name))};
 });
 const files=entries.map(e=>({relative:e.relative,sha256:e.sha256}));
 const parents=[...new Set([...files.flatMap(e=>parentPaths(e.relative)),...parentPaths(relative(dir,receiptPath(dir,id)))])];
 const created_directories=parents.filter(p=>!fs.existsSync(Evidence.safe(dir,p)));
 const journal={schema:'migo-migration-transaction-1',id,archive_sha256:archive,files,indices,created_directories};
 Records.atomic(path.join(stage,'transaction.json'),journal);
 return journal;
}

function publish(dir,stage,journal,verified){
 for(const e of journal.files){
  const dest=Evidence.safe(dir,e.relative);
  if(fs.existsSync(dest))throw Error('恢复期间出现同名数据，已有数据不会覆盖');
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.renameSync(Evidence.safe(stage,e.relative),dest);
 }
 for(const name of indexNames)replace(stage,Evidence.safe(dir,name),fs.readFileSync(path.join(stage,name)));
 const receipt={schema:'migo-data-import-2',id:journal.id,files:journal.files.length,verified,
  archive_sha256:journal.archive_sha256,credentials_migrated:false,canonical_modified:false};
 const file=Evidence.safe(dir,relative(dir,receiptPath(dir,journal.id)));
 fs.mkdirSync(path.dirname(file),{recursive:true});replace(stage,file,JSON.stringify(receipt,null,2));
 return receipt;
}

function recoverStage(dir,stage){
 const id=directoryPattern.exec(path.basename(stage))?.[1];
 if(!id||path.dirname(stage)!==dir||!fs.lstatSync(stage).isDirectory())throw Error('恢复事务目录无效');
 const journalFile=path.join(stage,'transaction.json');
 if(!fs.existsSync(journalFile)){cleanup(dir,stage);return 'DISCARDED_UNAPPLIED';}
 if(!fs.lstatSync(journalFile).isFile())throw Error('恢复事务清单无效');
 const j=JSON.parse(fs.readFileSync(journalFile)),valid=require('./data-migration.cjs').valid;
 if(j.schema!=='migo-migration-transaction-1'||j.id!==id||!Array.isArray(j.files)||j.files.length>20000||
    !Array.isArray(j.indices)||j.indices.length!==indexNames.length||j.indices.some((e,i)=>e.name!==indexNames[i])||
    !j.files.every(e=>valid(e.relative)&&/^[a-f0-9]{64}$/.test(e.sha256)))throw Error('恢复事务清单无效');
 const parents=new Set([...j.files.flatMap(e=>parentPaths(e.relative)),...parentPaths(relative(dir,receiptPath(dir,id)))]);
 if(!Array.isArray(j.created_directories)||!j.created_directories.every(p=>parents.has(p)))throw Error('恢复事务目录记录无效');
 const receipt=Evidence.safe(dir,relative(dir,receiptPath(dir,id)));
 if(fs.existsSync(receipt)){
  const r=JSON.parse(fs.readFileSync(receipt));
  if(r.schema!=='migo-data-import-2'||r.id!==id||r.archive_sha256!==j.archive_sha256||r.files!==j.files.length)
   throw Error('备份恢复提交凭证不一致');
  try{cleanup(dir,stage);}catch{}
  return 'COMMIT_PRESERVED';
 }
 // Validate ownership before rolling back any files or the previous index.
 const moved=[];
 for(const e of j.files){
  const source=Evidence.safe(stage,e.relative),dest=Evidence.safe(dir,e.relative);
  if(fs.existsSync(source))continue;
  if(fingerprint(dest)!==e.sha256)throw Error('恢复中的目标文件已变化，原有数据保留');
  moved.push({source,dest});
 }
 for(const e of j.indices){
  const dest=Evidence.safe(dir,e.name),actual=fingerprint(dest),old=e.old_base64===null?null:Buffer.from(e.old_base64,'base64');
  if((old?hash(old):null)!==e.old_sha256||![e.old_sha256,e.new_sha256].includes(actual))
   throw Error('恢复中的索引已变化，原有数据保留');
 }
 for(const {source,dest}of moved)fs.renameSync(dest,source);
 for(const e of j.indices){
  const dest=Evidence.safe(dir,e.name);
  if(fingerprint(dest)===e.old_sha256)continue;
  if(e.old_base64===null)fs.unlinkSync(dest);
  else replace(stage,dest,Buffer.from(e.old_base64,'base64'));
 }
 for(const p of [...j.created_directories].sort((a,b)=>b.length-a.length)){
  try{fs.rmdirSync(Evidence.safe(dir,p));}catch(e){if(!['ENOENT','ENOTEMPTY','EEXIST'].includes(e.code))throw e;}
 }
 cleanup(dir,stage);return 'ROLLED_BACK';
}

function recover(dir){
 dir=path.resolve(dir);
 if(!fs.existsSync(dir))return [];
 const entries=fs.readdirSync(dir,{withFileTypes:true});
 for(const e of entries)if(e.isDirectory()&&cleanupPattern.test(e.name)){
  try{fs.rmSync(path.join(dir,e.name),{recursive:true});}catch{}
 }
 return entries.filter(e=>directoryPattern.test(e.name)).map(e=>recoverStage(dir,path.join(dir,e.name)));
}

module.exports={stageJournal,publish,recoverStage,recover};
