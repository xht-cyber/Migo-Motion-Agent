'use strict';
const fs=require('fs'),path=require('path');
async function restore({dialog,win,service,locationFile}){
 if(service?.getBusy())throw Error('请先等待任务结束再恢复数据');
 const backup=await dialog.showOpenDialog(win,{title:'选择Migo完整数据备份',properties:['openFile'],
  filters:[{name:'Migo备份',extensions:['json']}]});
 if(backup.canceled)return{cancelled:true};
 const folder=await dialog.showOpenDialog(win,{title:'选择空数据目录，或选回本次备份的恢复目录',properties:['openDirectory','createDirectory']});
 if(folder.canceled)return{cancelled:true};
 const target=path.resolve(folder.filePaths[0]),bundle=JSON.parse(fs.readFileSync(backup.filePaths[0]));
 if(!fs.lstatSync(target).isDirectory())throw Error('请选择普通文件夹，已有数据不会被覆盖');
 require('./migration-transaction.cjs').recover(target);
 const migration=require('./data-migration.cjs');
 const receipt=fs.readdirSync(target).length?migration.committedImport(target,bundle):require('./data-governance.cjs').importData(target,bundle);
 if(!receipt)throw Error('请选择空文件夹。选回已有恢复目录时，文件必须与本次备份一致。');
 const {atomic}=require('./job-records.cjs');
 atomic(path.join(target,'trial-examples-installed.json'),{restored_backup:receipt.id});
 atomic(locationFile,{schema:'migo-data-location-1',directory:target});
 return{success:true,receipt,message:'完整恢复已通过。关闭并重新打开软件后将使用恢复目录，原数据保留。'};
}
module.exports={restore};
