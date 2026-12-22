'use strict';
const fs=require('fs'),V=require('./plan-version.cjs');
const IDS=['logic.left.open','logic.right.open','logic.left.x','logic.left.y','logic.right.x','logic.right.y'];
const logical={schema:'eye-configuration-1',id:'logical-eye-demo-1',kind:'logical_demo',version:1,model_identity:null,target_player_validated:false,description:'逻辑眼部示意；未映射真实屏幕左右或正式模型参数',coordinates:'Logical robot-own left/right; x positive means logical right, y positive means logical up. Not a physical screen mapping.',channels:Object.fromEntries(IDS.map(id=>[id,{id,default:id.endsWith('.open')?1:0,min:id.endsWith('.open')?0:-1,max:1,unit:id.endsWith('.open')?'logical_openness':'logical_direction',side:id.split('.')[1]}])),preview_adapter:'logical-to-existing-Maya-display-1; display only',evidence:'Software-defined logical coordinates and defaults; never inferred from source envelopes'};
const expression={...logical,id:'logical-eye-expression-1',version:2,
 channels:{...logical.channels,...Object.fromEntries(['left','right'].map(side=>{
  const id='logic.'+side+'.smile';
  return [id,{id,min:0,max:1,default:0,unit:'logical_smile_intensity',side}];
 }))}};
function fail(message,details){throw Object.assign(Error(message),{code:'EYE_CONFIGURATION',details});}
function validate(c){if(!c||!['logical_demo','formal_target'].includes(c.kind)||!c.id||!c.channels)fail('缺少眼部配置');if(c.kind==='formal_target'){
 if(!c.model_identity?.sha256||!c.model_identity.version||!c.mapping_evidence?.file||!c.mapping_evidence.sha256||!c.mapping_evidence.confirmed_by)fail('正式目标配置缺少模型身份、正式参数表或确认映射依据');
 const B=require('./evaluation-baseline.cjs');if(B.sha(fs.readFileSync(c.mapping_evidence.file))!==c.mapping_evidence.sha256)fail('正式映射依据身份不符');if(!c.model_identity.file||B.sha(fs.readFileSync(c.model_identity.file))!==c.model_identity.sha256)fail('正式模型身份不符');
 }
 for(const [id,p]of Object.entries(c.channels)){if(p.id!==id||![p.min,p.max,p.default].every(Number.isFinite)||p.min>p.max||p.default<p.min||p.default>p.max||!p.unit)fail('眼部参数范围或默认值缺失',{id});if(c.kind==='formal_target'&&(!p.control_object||!p.direction_evidence||!p.side||p.confirmed!==true))fail('正式参数缺少控制对象、方向或左右确认',{id});}
 return c;
}
function identity(c=logical){validate(c);return{id:c.id,kind:c.kind,sha256:V.hash(c)};}
module.exports={IDS,logical,expression,validate,identity,fail};
