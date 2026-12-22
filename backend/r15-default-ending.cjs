'use strict';

const {BODY,EYE}=require('./r15-measurement.cjs');
const POLICY='configured-standby-default-1';
const GAZE_RETURN_RULE='configured-standby-gaze-tail-1';
const RETURN_SECONDS=.6;
const parts=[...BODY,...EYE];

function subjects(requirement){
 return requirement.parts.flatMap(part=>part==='arms'?['left_arm','right_arm']:part==='eyes'?['left_eye','right_eye']:[part])
  .filter(p=>parts.includes(p));
}

const terminal=(r,state)=>r?.predicate==='final_state'&&r.state===state&&
 Array.isArray(r.parts)&&(!r.scope||r.scope.kind==='all');

function requestedHolds(requirements,{inherit=false}={}){
 return new Set(requirements.filter(r=>terminal(r,'hold')&&
  (r.origin==='user_explicit'||inherit&&r.origin==='inherited')).flatMap(subjects));
}

function explicitHoldIds(plan,parent){
 const fromParent=parent?.explicit_terminal_hold_ids??parent?.r12Plan?.semantic_contract?.requirements
  .filter(r=>r.origin==='user_explicit'&&terminal(r,'hold')).map(r=>r.id)??[];
 return (plan.semantic_contract?.requirements||[]).filter(r=>terminal(r,'hold')&&
  (r.origin==='user_explicit'||r.origin==='inherited'&&fromParent.includes(r.id))).map(r=>r.id);
}

function effectiveHolds(plan){
 if(!Array.isArray(plan.terminal_hold_requirement_ids))return requestedHolds(plan.semantic_contract.requirements);
 return new Set(plan.semantic_contract.requirements.filter(r=>plan.terminal_hold_requirement_ids.includes(r.id)).flatMap(subjects));
}

function holdsEyeLane(plan,side,kind,event){
 const D=require('./r15-draft-interface.cjs'),Expression=require('./eye-expression.cjs');
 if(D.usesArrivalHolds(plan.draft_interface_policy)||plan.eyes.some(e=>Expression.isExpression(e.kind)))
  return Expression.keepsLane(plan,side,kind,event);
 return effectiveHolds(plan).has(side+'_eye');
}

function bindResult(plan,parent,fail){
 plan.terminal_hold_requirement_ids=explicitHoldIds(plan,parent);
 if(plan.operation!=='modify')return;
 const holds=effectiveHolds(plan),requirements=plan.semantic_contract.requirements;
 const conflicts=requirements.filter(r=>r.origin==='user_explicit'&&terminal(r,'standby')).flatMap(subjects).filter(part=>holds.has(part));
 if(conflicts.length)fail('DESIGN','本轮回位与仍有效的保持要求冲突',{
  parts:[...new Set(conflicts)],allowed_fix:'Replace the conflicting prior final state explicitly; keep the other inherited requirements.'});
 const before={end:plan.end,end_scope:plan.end_scope};
 const returning=BODY.filter(part=>!holds.has(part));
 plan.end=returning.length?'standby':'hold';
 plan.end_scope=returning.length&&returning.length<BODY.length?returning:null;
 if(before.end!==plan.end||JSON.stringify(before.end_scope)!==JSON.stringify(plan.end_scope))
  plan.normalization.push({rule:'configured-standby-edited-result-1',before,after:{end:plan.end,end_scope:plan.end_scope},
   explicit_hold_parts:[...holds]});
}

function bindCreate(candidate,log,fail){
 if(candidate.operation!=='create')return;
 const requirements=candidate.intent_contract?.requirements;
 if(!Array.isArray(requirements)||candidate.end!==undefined&&!['hold','standby'].includes(candidate.end)||
    candidate.end_scope!==undefined&&(!Array.isArray(candidate.end_scope)||
     candidate.end_scope.some(part=>part!=='arms'&&!BODY.includes(part))))return;
 const holds=requestedHolds(requirements);
 const conflicting=requirements.filter(r=>r.origin==='user_explicit'&&terminal(r,'standby'))
  .flatMap(subjects).filter(p=>holds.has(p));
 if(conflicting.length)fail('DESIGN','同一部位不能同时保持最终姿势并回到默认姿势',{
  parts:[...new Set(conflicting)],allowed_fix:'Resolve the conflicting terminal state against the actual user instruction.'
 });
 const before={end:candidate.end??null,end_scope:candidate.end_scope??null};
 const returning=BODY.filter(part=>!holds.has(part));
 candidate.end=returning.length?'standby':'hold';
 if(returning.length&&returning.length<BODY.length)candidate.end_scope=returning;
 else delete candidate.end_scope;
 const discarded=requirements.filter(r=>r.origin==='system_design'&&terminal(r,'hold')&&
  subjects(r).some(part=>!holds.has(part)));
 if(discarded.length)candidate.intent_contract.requirements=requirements.filter(r=>!discarded.includes(r));
 log.push({rule:POLICY,before,after:{end:candidate.end,end_scope:candidate.end_scope??null},
  explicit_hold_parts:[...holds],discarded_design_hold_ids:discarded.map(r=>r.id)});
}

function checkEndEdit(candidate,fail){
 if(candidate.operation!=='modify'||!candidate.edits?.some?.(edit=>edit?.kind==='set_end'&&edit.end==='hold'))return;
 if(!requestedHolds(candidate.intent_contract.requirements).size)
  fail('DESIGN','只有本轮明确要求保持最终姿势时才修改收尾为保持',{
   field:'edits.set_end.end',allowed_fix:'Keep the parent ending unless the user explicitly changes it. Bind a real final_state:hold request to the affected parts.'
  });
}

function forNewPlan(plan){
 return plan.operation==='create'&&require('./r15-draft-interface.cjs').usesDefaultEnding(plan.draft_interface_policy);
}

function checksResult(plan){
 return forNewPlan(plan)||plan.operation==='modify'&&require('./r15-draft-interface.cjs').usesEditedEnding(plan.draft_interface_policy);
}

const isGazeReturn=action=>action?.source?.kind==='runtime_policy'&&action.source.rule===GAZE_RETURN_RULE;

function needsLegacyGazeReturn(plan,parent){
 if(!parent?.eyeMotion)return false;
 const scoped=require('./r15-draft-interface.cjs').usesArrivalHolds(plan.draft_interface_policy);
 const held=effectiveHolds(plan);
 return parent.eyeMotion.Curves.some(c=>/[.]([xy])$/.test(c.Id)&&
  !(scoped?holdsEyeLane(plan,c.Id.split('.')[1],'gaze'):held.has(c.Id.split('.')[1]+'_eye'))&&
  Math.abs(c.Segments.at(-1))>1e-7);
}

function checkCurves(plan,body,eye,seconds,bodyPlan){
 const G=require('./runtime-v04/generated.cjs'),Cfg=require('./eye-config.cjs');
 const {M}=require('./runtime-v04/core.cjs');
 const hold=effectiveHolds(plan);
 const expressionCurves=eye.some(model=>model.id.endsWith('.smile'));
 const scoped=require('./r15-draft-interface.cjs').usesArrivalHolds(plan.draft_interface_policy);
 const targets=[...BODY.filter(part=>!hold.has(part)).flatMap(part=>G.parts[part].map(id=>[id,G.standby[id],body])),
  ...Object.keys(expressionCurves?Cfg.expression.channels:Cfg.logical.channels)
   .filter(id=>{
    const [,side,axis]=id.split('.');
    const kind=axis==='open'?'eyelid':axis==='smile'?'smile':'gaze';
    return scoped?!holdsEyeLane(plan,side,kind):expressionCurves?
     !require('./eye-expression.cjs').keepsLane(plan,side,kind):!hold.has(side+'_eye');
   }).map(id=>[id,Cfg.expression.channels[id].default,eye])];
 const channels=targets.map(([id,expected,models])=>{
  const curve=models.find(model=>model.id===id);
  const final=curve?M.evaluate(curve,seconds,-1):null;
  return {id,expected,final,pass:!!final&&Math.abs(final[0]-expected)<1e-6&&
   require('./runtime-v04/dasheng-nod-curve.cjs').atRest(bodyPlan,id,seconds,final,1e-6)};
 });
 const protectedParts=Array.isArray(plan.terminal_hold_requirement_ids)&&channels.filter(c=>!c.pass&&
  (c.id.startsWith('logic.')?plan.semantic_contract.edit_scope.eyes==='preserve':
   plan.eye_only||plan.semantic_contract.edit_scope.body==='preserve')).map(c=>c.id);
 const conflict=protectedParts?.length>0;
 return {requirement_id:'runtime.configured_standby_end',predicate:'final_state',
  status:channels.every(channel=>channel.pass)?'satisfied':'violated',
  actual:{endpoint_s:seconds,explicit_hold_parts:[...hold],channels,...(conflict?{protected_non_neutral_channels:protectedParts}:{} )},
  message:conflict?'父版本的受保护部位仍停在非默认姿势。需要明确允许这些部位收尾回位，或明确保持末态。':
   '动作结束时，未明确要求保持的部位应回到配置的默认姿势。'};
}

module.exports={POLICY,GAZE_RETURN_RULE,RETURN_SECONDS,bindCreate,checkEndEdit,requestedHolds,explicitHoldIds,effectiveHolds,holdsEyeLane,bindResult,forNewPlan,checksResult,isGazeReturn,needsLegacyGazeReturn,checkCurves};
