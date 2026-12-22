'use strict';

const rule='bailian-measured-creative-stage-1';

function stageFor(plan,name,event){
 if(!name||plan.operation!=='create')return null;
 return plan.normalization?.find(row=>row.rule===rule&&row.anchor.task===name&&row.anchor.event===event)??null;
}

function resolve(stage,readEnd){
 const ends=stage.members.map(name=>readEnd(name,'motion_end'));
 const localEnds=(stage.action_hold_members||[]).map(name=>readEnd(name,'hold_end'));
 return ends.concat(localEnds).every(Number.isFinite)?Math.max(Math.max(...ends)+stage.hold_s,...localEnds):null;
}

module.exports={rule,stageFor,resolve};
