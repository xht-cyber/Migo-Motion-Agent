'use strict';

(function (root) {
 const parts={left_arm:'左臂',right_arm:'右臂',arms:'双臂',head:'头部',left_eye:'左眼',right_eye:'右眼',eyes:'眼部'};
 const seconds=n=>String(Number(n.toFixed(3)));
 const interval=v=>Array.isArray(v)&&v.length===2&&v.every(Number.isFinite)?v.map(seconds).join('–')+' 秒':null;
 const validPart=part=>Object.hasOwn(parts,part)?parts[part]:'同一部位';

 function describe(fact){
  const code=fact?.code||'', detail=fact?.actual_check;
  if(code==='R12_TOOL_CONFLICT'){
   const first=interval(detail?.first_task?.interval_s),second=interval(detail?.second_task?.interval_s),overlap=interval(detail?.overlap_s);
   if(first&&second&&overlap){
    const part=validPart(detail.part);
    if(detail.first_task.tool==='hold'&&detail.second_task.tool!=='hold'){
     return '动作排程卡在'+part+'。停留安排在 '+first+'，下一段运动却排在 '+second+'，两段在 '+overlap+' 重叠。若按顺序执行，下一段应在停留结束后开始。';
    }
    return '动作排程卡在'+part+'。两段动作分别安排在 '+first+'和 '+second+'，在 '+overlap+' 重叠。';
   }
  }
  if(code==='R15_FORMAT'){
   const diagnostic=Array.isArray(detail?.diagnostics)&&detail.diagnostics.find(d=>typeof d.path==='string'&&/\.pose\.[\w]+$/.test(d.path)&&d.expected_type==='number'&&d.received_type==='string');
   if(diagnostic)return '动作设计把方向或姿态名称填进了'+validPart(diagnostic.part)+'的关节数值。程序还没有得到能编译的姿态参数。';
   return '动作设计的参数没有通过检查，本轮停在草稿整理阶段。';
  }
  if(code==='R15_PARENT')return '动作设计使用了依赖上一版的操作，但本轮没有找到可用于这项操作的成功版本。';
  if(code==='R15_INTERPRETATION'&&detail?.prior?.predicate==='cycles_delta')
   return '程序沿用了上一轮草稿中的相对次数，与这次要做的往返次数冲突。';
  if(code==='R15_INTERPRETATION'&&detail?.diagnostics?.some(d=>d.predicate==='cycles'||d.predicate==='cycles_delta'))
   return '草稿把动作次数理解错了。明确指定的次数、增加的次数和最低次数需要分别处理。';
  if(code==='R15_UNIT'||code==='R15_REFERENCE'||code==='R15_MEASUREMENT'){
   const diagnostics=Array.isArray(detail?.diagnostics)?detail.diagnostics:[];
   const messages=[...new Set(diagnostics.map(d=>d?.message).filter(text=>typeof text==='string'&&/^\p{Script=Han}/u.test(text)))].slice(0,2);
   if(messages.includes('续摆缺少唯一实际触发事件或结束事件。')){
    return '动作草稿卡在续摆的时间绑定。程序没能确认哪一个实际事件触发右臂或左臂继续摆动，或哪一个事件结束续摆。';
   }
   if(messages.length)return '动作草稿没有通过检查。'+messages.map(text=>text.trim().slice(0,160).replace(/[。！?？]*$/u,'')+'。').join('');
   return '动作草稿没有正确绑定时间、单位或要检查的动作部位，程序无法完成对应检查。';
  }
  if(code==='R15_EVIDENCE'){
   const checks=Array.isArray(detail?.checks)?detail.checks:[];
   const failed=checks.filter(c=>c&&c.status!=='satisfied'&&typeof c.predicate==='string');
   const unsupported=failed.find(c=>c.predicate==='arrival_target'&&c.actual?.capability_gap);
   if(unsupported)return unsupported.message;
   const labels={arrival_target:'到位方位',direction:'方向',movement_direction:'方向',moves:'运动',cycles:'次数',blink_count:'眨眼次数',hold:'保持时间',starts_at:'开始时间',return_together:'同步回位',stationary:'静止要求',open:'睁眼状态',final_state:'结束姿势'};
   const missing=[...new Set(failed.map(c=>Object.hasOwn(labels,c.predicate)?labels[c.predicate]:null).filter(Boolean))].join('、');
   return missing?'程序检查实际曲线时，没能确认'+missing+'符合要求。':'程序检查了实际曲线，但动作与要求仍有差异或证据不足。';
  }
  if(code==='R15_REVIEW_COVERAGE'&&detail?.diagnostics?.some(d=>['requires_judgment_and_relevant_evidence','requires_relevant_curve_evidence','requires_independent_judgment','requires_directions_from_original_request'].includes(d.reason))){
   return '动作曲线已经生成，独立审核仍缺少能对应这段曲线的证据引用或方向确认。这项信息由程序和审核处理。';
  }
  if(/^R15_REVIEW(?:_|$)/.test(code))return '候选已经过本地曲线检查，卡在核对原话和实际动作的阶段。';
  if(code==='JOB_TIMEOUT'||code==='TIMED_OUT')return '这次制作达到了总时限，后续处理已停止。';
  if(code==='JOB_INTERRUPTED')return '后台任务中断，制作未完成。';
  if(/(?:MODEL_.*(?:CONNECTION|HTTP|TIMEOUT|AUTH|NETWORK)|NETWORK|DNS)/.test(code))return '这次停在模型连接或服务请求阶段。连接恢复后可以继续。';
  if(fact?.repair_state?.identical_failure_repeated)return '系统尝试了内部修复，但后续草稿仍返回同一个问题。';
  return null;
 }

 if(typeof module==='object'&&module.exports)module.exports=describe;
 else root.MigoFailureSummary=describe;
})(globalThis);
