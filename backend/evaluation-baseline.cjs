'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),root=path.resolve(__dirname,'..');
const ignored=new Set(['settings.local.json','results','node_modules','.server.json']);
function snapshot(base=root){
 const files={};
 function visit(dir){if(!fs.existsSync(dir))return;for(const e of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,'en'))){if(ignored.has(e.name))continue;const f=path.join(dir,e.name),name=path.relative(base,f).replace(/\\/g,'/');if(e.isDirectory())visit(f);else if(!name.startsWith('tests/')||/\.cjs$/.test(name)||['tests/STEP01_CASES.json','tests/STEP01_LIVE_CASES.json','tests/STEP02A_CASES.json','tests/STEP02B_CASES.json','tests/STEP03C_PRODUCT_CASES.json','tests/STEP04D_CASES.json'].includes(name))files[name]=sha(fs.readFileSync(f));}}
 for(const d of ['backend','desktop','public','tests','tools'])visit(path.join(base,d));
 for(const f of ['package.json','publish.cjs','package-p0.cjs','evaluation-policy.json'])if(fs.existsSync(path.join(base,f)))files[f]=sha(fs.readFileSync(path.join(base,f)));
 // Never hash/serialize the credential, workbook location, or raw local settings.
 let settings={};try{settings=JSON.parse(fs.readFileSync(process.env.MIGO_AGENT_SETTINGS_PATH||path.join(base,'backend/settings.local.json'),'utf8').replace(/^\uFEFF/,''));}catch{}
 const model={model:settings.model||'qwen-plus',provider:'configured-bailian',generation_parameters_source:'bound source files'};
 return{schema:1,files,model_config_sha256:sha(JSON.stringify(model)),sha256:sha(JSON.stringify({files,model}))};
}
function assertCurrent(report,base=root){const current=snapshot(base);if(!report?.pass||report.baseline_sha256!==current.sha256)throw Error('评估基线不匹配：代码、提示词、目录、模型设置或引擎已变化，旧报告不能放行');return current;}
function assertRelease(report,base=root){assertCurrent(report,base);const policy=JSON.parse(fs.readFileSync(path.join(base,'evaluation-policy.json')));const results=report.tests||[];for(const test of policy.required_tests)if(!results.some(t=>t.test===test&&t.pass&&t.exit_code===0))throw Error('缺少同批次必需测试：'+test);if(report.scope!==(policy.evaluation_scope||'P0 offline regression and UI'))throw Error('评估范围不匹配');return true;}
function runtimeSnapshot(base=root){const s=snapshot(base),files=Object.fromEntries(Object.entries(s.files).filter(([k])=>/^(backend|desktop|public|tools)\//.test(k)));const pkg=JSON.parse(fs.readFileSync(path.join(base,'package.json'),'utf8'));delete pkg.scripts;delete pkg.build;files['package.json']=sha(JSON.stringify(pkg));return sha(JSON.stringify({files,model:s.model_config_sha256}));}
function generatedSnapshot(base=root){const files={};function visit(dir){if(!fs.existsSync(dir))return;for(const e of fs.readdirSync(dir,{withFileTypes:true})){if(ignored.has(e.name))continue;const f=path.join(dir,e.name),name=path.relative(base,f).replace(/\\/g,'/');if(e.isDirectory())visit(f);else if(!/\.motion3\.json$/i.test(name)&&!name.startsWith('backend/runtime-v02/')&&!name.startsWith('backend/runtime/')&&!name.startsWith('backend/runtime-v03/assets/sources/')&&!/^backend\/runtime-v03\/assets\/(?:catalog|poses|dependencies)\.json$/.test(name)&&name!=='backend/runtime-v04/executor-dependencies.json')files[name]=sha(fs.readFileSync(f));}}for(const d of ['backend','desktop','public'])visit(path.join(base,d));files['package.json']=sha(fs.readFileSync(path.join(base,'package.json')));return{schema:'generated-runtime-1',files,sha256:sha(JSON.stringify(files)),optional_motion_library_excluded:true};}
module.exports={generatedSnapshot,snapshot,runtimeSnapshot,assertCurrent,assertRelease,sha};
