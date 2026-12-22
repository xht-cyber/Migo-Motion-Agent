'use strict';
// Typed dispatch, never natural-language interpretation. Body and logical-eye
// task collections have different execution fields and must not share a lookup.
const EYES=['left_eye','right_eye','eyes'];
function domain(selector,plan){
 if(EYES.includes(selector?.part))return'eyes';
 const names=[selector?.task,...selector?.tasks||[]].filter(Boolean);
 if(names.length&&names.every(n=>plan.eyes.some(e=>[e.id,e.name].includes(n)))&&
    !names.some(n=>plan.tasks.some(t=>[t.id,t.name].includes(n))))return'eyes';
 return'body';
}
function select(plan,selector,fail,{split=false}={}){
 let selected=plan.eyes.map((e,i)=>({...e,ordinal:i+1}));
 if(selector?.task)selected=selected.filter(e=>[e.id,e.name].includes(selector.task));
 if(selector?.tasks)selected=selected.filter(e=>selector.tasks.some(n=>[e.id,e.name].includes(n)));
 if(selector?.part&&selector.part!=='eyes')selected=selected.filter(e=>e.side===selector.part.split('_')[0]||e.side==='both');
 if(selector?.ordinal)selected=selected.filter(e=>e.ordinal===selector.ordinal);
 if(!selected.length||selected.length>1&&!selector?.all&&!selector?.tasks)fail('SELECTOR','眼部修改对象不存在或尚不唯一',{domain:'logical_eye',selector,available:plan.eyes.map(e=>({id:e.id,name:e.name,side:e.side,kind:e.kind})),allowed_fix:'Use an actual eye task ID or part:eyes/left_eye/right_eye with all:true. Body task IDs belong to a different collection.'});
 // Splitting a shared bilateral event needs an explicit design transaction; a
 // unilateral request must never silently retime the other eye.
 if(!split&&selector?.part!=='eyes'&&EYES.includes(selector?.part)&&selected.some(e=>e.side==='both'))fail('CAPABILITY','单侧节奏修改选中了双眼共享事件，需要先明确拆分该眼部设计',{selector,selected:selected.map(e=>e.id),allowed_fix:'Use replace_eyes to split the existing bilateral event into explicit left/right events, preserve the unselected eye exactly, then adjust only the requested side.'});
 return selected;
}
function apply(p,edit,parent,source,fail){
 const scope=p.semantic_contract.edit_scope;
 if(scope.eyes==='preserve'||!scope.fields.includes('tempo'))fail('PROTECTION','本轮没有眼部节奏修改授权',{field:'tempo',domain:'logical_eye',allowed:scope});
 if(!Number.isFinite(edit.value)||edit.value<.4||edit.value>1.6)fail('DESIGN','眼部速度倍率需在0.4至1.6范围内',{field:'value',actual:edit.value,minimum:.4,maximum:1.6,unit:'speed_multiplier'});
 const selected=select(p,edit.target,fail);
 for(const chosen of selected){
  const e=p.eyes.find(e=>e.id===chosen.id),old=parent.eyePlan.actions.find(a=>a.id===e.id);
  if(!old)fail('REFERENCE','眼部节奏需要真实父版事件及曲线依据',{eye:e.id});
  if(p.changes.some(c=>c.eye===e.id))fail('CONFLICT','同一眼部事件有重叠编辑，请合并为一项明确修改',{eye:e.id});
  const previous=e.tempo||1,ratio=previous/edit.value,before=structuredClone(e);
  // The speed operation explicitly retimes local delays and event durations;
  // body anchors retain their identity and are rebound to actual body events.
  for(const anchor of [e.at,e.hold_until])if(anchor)for(const k of ['at_s','offset_s'])if(anchor[k]!==undefined)anchor[k]*=ratio;
  e.tempo=edit.value;e.retiming={policy:'logical-eye-speed-1',ratio,parent_eye_id:e.id,parent_version_id:parent.record.plan_version.version_id};
  e.source={kind:'tempo_edit',...source};
  p.changes.push({eye:e.id,field:'tempo',before:previous,after:edit.value,ratio,source});
  p.normalization.push({rule:'typed-logical-eye-speed-1',eye:e.id,before,after:structuredClone(e),ratio,requirement_ids:p.semantic_contract.requirements.filter(r=>r.parts.some(part=>EYES.includes(part))&&r.predicate.startsWith('tempo_')).map(r=>r.id),reason:'Apply the requested eye speed multiplier to inherited actual event timing; keep counts, direction, channel, body anchor identity and parent. Explicit time predicates are still checked against the resulting curves.'});
 }
}
function measureEyes(r,result,parent,{models,runs,range,EPS,TIME}){
 if(r.scope?.kind==='interval'||r.scope?.from||r.scope?.to)return{rows:[{status:'insufficient',reason:'Scoped eye tempo comparison requires matching parent/child interval evidence; global eye speed cannot prove a local interval claim.'}],pass:false,active:0,insufficient:true};
 const current=models(result.eye.built.motion),prior=models(parent.eyeMotion||JSON.parse(parent.read('eyes.curves.json').toString('utf8'))),rows=[];
 const sides=[...new Set(r.parts.flatMap(p=>p==='eyes'?['left','right']:p==='left_eye'?['left']:p==='right_eye'?['right']:[]))];
 let pass=true,active=0,insufficient=false;
 for(const side of sides){
  const selected=result.eye.plan.actions.filter(a=>(a.eyes===side||a.eyes==='both')&&(!r.tasks?.length||r.tasks.some(n=>[a.id,...a.binding.task_ids].includes(n)||result.body.tasks.some(t=>[t.id,t.name].includes(n)&&a.binding.task_ids.includes(t.id)))));
  const old=parent.eyePlan.actions.filter(a=>selected.some(n=>n.id===a.id));
  if(r.tasks?.length&&!selected.length||old.length!==selected.length){insufficient=true;rows.push({task:side+'_eye',status:'insufficient',reason:'No matching actual parent/child eye event windows'});continue;}
  const extent=(as,total)=>r.tasks?.length?[Math.min(...as.map(a=>a.binding.time_s+a.offset_s)),Math.max(...as.map(a=>a.binding.time_s+a.offset_s+(a.kind==='blink'?a.cycles*(a.close_s+a.closed_s+a.open_s)+(a.cycles-1)*a.gap_s:a.move_s+a.hold_s+(a.end.mode==='return_default'?a.end.transition_s:0))))]:[0,total];
  const [a,b]=extent(old,parent.motion.Meta.Duration),[c,d]=extent(selected,result.body.built.motion.Meta.Duration);
  const axes=[...prior,...current].some(m=>m.id.endsWith('.smile'))?['open','x','y','smile']:['open','x','y'];
  for(const axis of axes){
   const id='logic.'+side+'.'+axis,bm=prior.find(m=>m.id===id),am=current.find(m=>m.id===id);
   if(!bm||!am){insufficient=true;rows.push({task:side+'_eye',channel:id,status:'insufficient',reason:'Missing actual eye curve'});continue;}
   const before=runs(bm,a,b).filter(l=>l.sign),after=runs(am,c,d).filter(l=>l.sign),br=range(bm,a,b),ar=range(am,c,d);
   if(!before.length&&!after.length){const unchanged=Math.abs(br.min-ar.min)<=EPS&&Math.abs(br.max-ar.max)<=EPS;pass=pass&&unchanged;rows.push({task:side+'_eye',channel:id,status:unchanged?'stationary_unchanged':'violated',before:0,after:0,measurement:'actual_stationary_eye_state_not_a_speed_claim'});continue;}
   active++;
   const samePath=before.length>0&&before.length===after.length&&before.every((l,i)=>l.sign===after[i].sign&&Math.abs(l.from-after[i].from)<=EPS&&Math.abs(l.to-after[i].to)<=EPS),slower=r.predicate==='tempo_slower';
   const changed=samePath&&before.every((l,i)=>slower?after[i].end-after[i].start>l.end-l.start+TIME:after[i].end-after[i].start<l.end-l.start-TIME);
   pass=pass&&changed;rows.push({task:side+'_eye',channel:id,status:changed?'satisfied':'violated',before:before.reduce((s,l)=>s+l.end-l.start,0)/Math.max(1,before.length),after:after.reduce((s,l)=>s+l.end-l.start,0)/Math.max(1,after.length),before_legs:before,after_legs:after,same_observed_path:samePath,measurement:'actual_eye_polynomial_monotone_leg_seconds'});
  }
 }
 return{rows,pass,active,insufficient};
}
module.exports={EYES,domain,select,apply,measureEyes};
