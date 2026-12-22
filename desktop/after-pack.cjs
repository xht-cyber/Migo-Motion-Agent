'use strict';
const path=require('path'),fs=require('fs'),os=require('os'),{execFileSync}=require('child_process'),pkg=require('../package.json');
module.exports=async context=>{
 if(context.electronPlatformName!=='win32')return;
 const tool=process.env.MIGO_RCEDIT||path.resolve(__dirname,'../../../Migo_第一周/outputs/Migo动作曲线查看器_桌面源码/node_modules/electron-winstaller/vendor/rcedit.exe');
 if(!fs.existsSync(tool))throw Error('Set MIGO_RCEDIT to a local rcedit.exe before packaging.');
 // The cached rcedit uses legacy path handling; stage its inputs in an ASCII
 // temporary directory, then copy the edited executable back to the build.
 const stage=fs.mkdtempSync(path.join(os.tmpdir(),'migo-agent-pe-')),target=path.join(context.appOutDir,pkg.productName+'.exe');
 fs.copyFileSync(tool,path.join(stage,'rcedit.exe'));fs.copyFileSync(target,path.join(stage,'app.exe'));fs.copyFileSync(path.join(__dirname,'icon.ico'),path.join(stage,'icon.ico'));
 execFileSync(path.join(stage,'rcedit.exe'),['app.exe','--set-icon','icon.ico','--set-file-version',pkg.version,'--set-product-version',pkg.version,'--set-version-string','ProductName',pkg.productName,'--set-version-string','FileDescription',pkg.productName],{windowsHide:true,cwd:stage});
 fs.copyFileSync(path.join(stage,'app.exe'),target);
 if(path.dirname(stage)===path.resolve(os.tmpdir())&&path.basename(stage).startsWith('migo-agent-pe-'))fs.rmSync(stage,{recursive:true});
};
