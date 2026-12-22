'use strict';
// Windows may briefly hold freshly written ZIP/JSON files. Retry only local atomic rename,
// never transmission, never overwrite, and never change ACLs or move outside the chosen root.
const fs=require('fs'),path=require('path'),X=require('./execution-context.cjs');
async function publish(source,destination,{rename=fs.renameSync,delay=ms=>new Promise(r=>setTimeout(r,ms))}={}){source=path.resolve(source);destination=path.resolve(destination);if(path.dirname(source)===source||path.dirname(destination)===destination||fs.existsSync(destination))throw Object.assign(Error('产物发布目标无效或已存在'),{code:'ARTIFACT_PUBLISH_TARGET'});for(let n=0;n<21;n++){X.check();try{rename(source,destination);return;}catch(e){if(!['EPERM','EACCES','EBUSY'].includes(e.code)||n===20||fs.existsSync(destination))throw e;await delay(250);}}}
module.exports={publish};
