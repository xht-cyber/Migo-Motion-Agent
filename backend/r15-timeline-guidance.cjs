'use strict';

const DESIGN=[
 '每个部位同一时刻只占一条轨道。持续摆动跨过另一部位的加入点时，通常只写一个从开始到继续结束的 oscillate，另一部位并行加入。不要分别为“先摆”和“继续摆”创建重叠的两条 oscillate。',
 '例如先摆到第2秒时另一部位加入，此后继续1秒，原轨道的主体到第3秒结束。可用一个覆盖全段的任务及精确的 continues_after 区间，也可以用 {tool:"continue",continues:原任务名,start:{after:加入任务名,event:"motion_start"},duration_s:1} 延长原轨道。',
 '统一回待机用 end:"standby" 由编译器统一生成回位。归一化关节 0 不等于待机，不要编造另外两条回位任务。腰侧等几何目标使用 tool:"region" 和真实 region 名称。sequence 用 points 字段，不能嵌套 tasks。',
 '用 starts_at 检查精确加入时刻；用 continues_after 验证原部位在触发前已动且触发后连续运动；用 return_together 和 final_state 验证共同回位和待机。用户指定运动终点不是整组时长。实际锁定的时间不可缩短。'
].join('\n');

function collisionRepair(details){
 const {part,first_task,second_task,overlap_s}=details||{};
 if(!first_task||!second_task)return null;
 const sameOscillation=first_task.tool==='oscillate'&&second_task.tool==='oscillate';
 return {kind:'motion_channel_conflict',part,overlap_s,previous:first_task,next:second_task,
  correction:sameOscillation?
   'If both entries intend one continuous swing, replace the two conflicting entries with one oscillate across the required motion window, or a continue referencing the original with the real join trigger. Confirm the user timing and choose feasible unlocked cycles and amplitude. If the original request actually requires two motions, schedule them serially without moving locked events.':
   'Make the two true tasks non-overlapping. Keep every user time lock and event relationship. If the second is a continuation of the first, express it with the continue tool.',
  ...(sameOscillation?{observed_conflicting_extent_s:[first_task.interval_s[0],Math.max(first_task.motion_end_s,second_task.motion_end_s)],
   extent_is_diagnostic_not_new_timing_requirement:true}:{}),
  preserve:'If requested together, use the compiler standby return and verify the actual return event and final pose. Do not remove a required movement or change an explicit user time.'};
}

module.exports={DESIGN,collisionRepair};
