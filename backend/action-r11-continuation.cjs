'use strict';
// Preserve the exact previous continuation policy for its historical prefix.
const fs=require('./evidence-fs.cjs'),path=require('./evidence-path.cjs'),legacy=require('./action-r11-continuation-v1.cjs');
const current=require('./action-r11-continuation-engine.cjs')({oldBatch:path.resolve(__dirname,'../reports/agent_step05b3-r11-revision/final-product-20261117'),policy:{id:'b3-r11-eye-schedule-continuation-2',start:159,scope_start:35,previous_global:175,global:175,max_new:16,scope_max:51,stop:175,per_round:3,case_limits:{S1:23,S2:16,S3:13,S4:16}}});
const select=file=>JSON.parse(fs.readFileSync(file,'utf8')).schema===legacy.POLICY.id?legacy:current;
module.exports={...current,legacy,approval:(file,options)=>select(file).approval(file,options),history:(b,prefix)=>current.history(b,prefix)||legacy.history(b,prefix),frozen:dir=>{const f=JSON.parse(fs.readFileSync(path.join(dir,'frozen.json'),'utf8'));return(f.policy.id===legacy.POLICY.id?legacy:current).frozen(dir);}};
