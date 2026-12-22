'use strict';

const POLICY='r15-design-cycle-provenance-1';
const GUIDE='cycles in the task is your design parameter unless the user explicitly supplies a count. For an uncounted repeated movement, express the user goal as moves and put your proposed count only on the oscillate task. Preserve an expressly requested count in the requirements with a verbatim witness.';

// Only recognized time quantities are set aside. Leave other numbers,
// reference to prior counts and imprecise repetitions for the normal guard.
const duration=/(?:第\s*)?(?:\d+(?:\.\d+)?|[零〇一二两兩三四五六七八九十百千万半]+(?:点[零〇一二两兩三四五六七八九]+)?)\s*(?:秒钟|毫秒|秒|分钟|小时)/gu;
const possibleCount=/[\d零〇一二两兩三四五六七八九十百千万亿億壹贰叁肆伍陆柒捌玖拾半几幾数數]|次|遍|趟|轮|輪|回数|频率|频次|至少|至多|最多|最少|原样|原來|照旧|保持原|\b(?:once|twice|thrice|times?|reps?|cycles?)\b/iu;
const plainOscillation=/来回|來回|往返|反复|反覆/u;
const restricted=/不|别|別|禁|取消|停止|保持|只|仅|僅|少|同样|相同|仍然|原/u;

function keepDesignCounts(candidate,{text,context,normalization}){
 if(candidate.operation!=='create'||[text,...context.map(t=>t.text)].some(turn=>possibleCount.test(turn.normalize('NFKC').replace(duration,''))))return;
 for(const r of candidate.intent_contract.requirements){
  if(r.predicate!=='cycles'||r.origin!=='user_explicit'||r.unit!=='count'||!Number.isInteger(r.value)||r.value<1||r.value>12||
     r.parts.length!==1||r.tasks?.length!==1||!plainOscillation.test(r.quote)||restricted.test(r.quote))continue;
  const matching=(candidate.tasks||[]).filter(t=>t.name===r.tasks[0]);
  if(matching.length!==1)continue;
  const [task]=matching;
  if(task.part!==r.parts[0]||task.tool!=='oscillate'||task.cycles!==r.value)continue;
  const before={predicate:r.predicate,value:r.value,unit:r.unit,origin:r.origin};
  r.predicate='moves';delete r.value;delete r.unit;
  normalization.push({rule:POLICY,requirement_id:r.id,task:task.name,before,after:{predicate:r.predicate,origin:r.origin},
   retained_design:{cycles:task.cycles},quote:r.quote,
   reason:'The source calls for oscillation without a count. Preserve the movement obligation and keep the chosen count on the actual oscillate task.'});
 }
}

module.exports={POLICY,GUIDE,keepDesignCounts};
