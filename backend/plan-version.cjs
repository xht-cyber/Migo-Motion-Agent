'use strict';
const crypto=require('crypto'),fs=require('fs'),path=require('path');
const clone=x=>structuredClone(x),hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
function content(s){const v=clone(s);for(const k of ['id','name','intent'])delete v[k];return v;}
function create({requested,effective,parent=null,check=null,repair=null,requirements=null,provenance=null,changes=null}){
 if(parent)verify(parent);
 const payload={version:1,parent_version_id:parent?.version_id||null,requested_spec:clone(requested),effective_spec:clone(effective),requested_sha256:hash(content(requested)),effective_sha256:hash(content(effective)),changes:changes===null?require('./revision.cjs').diff(content(requested),content(effective)):clone(changes),check:check?clone(check):null,repair:repair?clone(repair):null};
 if(requirements){require('./requirement-contract.cjs').verify(requirements);payload.requirements=clone(requirements);payload.parameter_provenance=clone(provenance||[]);}
 return{...payload,version_id:hash(payload),ancestors:parent?[...(parent.ancestors||[]),{...parent,ancestors:undefined}]:[]};
}
function verifyPayload(v){
 const {version_id,ancestors,...payload}=v||{};
 if(!v||version_id!==hash(payload)||v.requested_sha256!==hash(content(v.requested_spec))||v.effective_sha256!==hash(content(v.effective_spec)))throw Object.assign(Error('方案版本或有效参数已变化，请重新核对'),{code:'PLAN_VERSION_HASH'});
 return v;
}
function verify(v){verifyPayload(v);const ancestors=v.ancestors;let prior=null;for(const a of ancestors||[]){const {ancestors:ignored,...saved}=a;verifyPayload({...saved,ancestors:[]});if(a.parent_version_id!==prior)throw Error('方案历史链不连续');prior=a.version_id;}
 if(v.parent_version_id!==prior)throw Error('方案父版本不一致');return v;
}
function effective(v){verify(v);return clone(v.effective_spec);}
function save(dir,v){verify(v);const name='plan-version.json',file=path.join(dir,name);fs.writeFileSync(file,JSON.stringify(v,null,2)+'\n');return name;}
module.exports={create,verify,effective,save,hash,content};
