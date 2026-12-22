'use strict';
// Product capabilities and verification scope come from the executable, not
// guesses about the robot's mechanisms or controls that are absent from the UI.
function answer(text,{generated=false}={}){
 const result=(topic,body)=>{const registry=generated?{sha256:require('../backend/plan-version.cjs').hash(require('../backend/r15-capabilities.cjs'))}:require('../backend/capability-registry.cjs').build();return{capability_sha256:registry.sha256,topic,provider:'当前程序能力说明',text:body,followups:[]};};
 if(/(?:另一个|其他|别的|跨)(?:聊天|对话|会话|窗口)/.test(text)&&/记得|记住|记忆|知道|读取|找到|访问/.test(text))return result('会话记忆范围','当前只使用这一个聊天的保存记录，不会自动读取其他聊天里的动作。你可以在左侧“最近对话”打开原来的聊天继续，或把所需的动作描述复制到当前聊天。\n\n同一聊天的历史可以保存和重新定位，但每次发送给模型的内容有长度限制；找不到明确对象时会询问，不会声称记住所有历史。');
 if(/真机|实机|机器人/.test(text)&&/通过|PASS|检查|试算|验证/.test(text)&&/保证|一定|肯定|代表|是否|能否|不会|不卡/.test(text))return result('离线检查与真机表现','不能仅凭离线检查通过，就保证真机完全不卡顿。PASS或PASS_WITH_WARNINGS说明当前方案通过了本次软件检查；后者仍含需要查看的检查提示。\n\n程序预览展示的是目标运动，并未读取真机的实际执行状态。具体表现还需真机试播核对；没有对应录像或执行数据时，不能确定卡顿原因，也不能声称已经完成硬件验证。');
 const C=require("../backend/capability-description.cjs");
 if(/能做什么|能干什么|能力范围|有哪些功能|支持什么/.test(text))return result("当前能力",C.summary);
 if(/(?:能|可以|支持|是否|怎么|如何).{0,15}(?:生成新动作|新姿态|新轨迹)|能生成新动作/.test(text))return result("新动作生成",C.sections.generation);
 if(/眨眼|眼睛|眼部|说话|声音|语音|播放音频/.test(text)&&/能|可以|支持|为什么|是否/.test(text))return result("眼部与声音",C.sections.eyes);
 if(/疑惑|开心|风格|情绪/.test(text)&&/能|可以|支持|是否/.test(text))return result("受控风格",C.sections.style);
 if(/连续改|多次改|改了几次|旧要求|旧参数|最新要求/.test(text)&&/怎么|如何|避免|会不会|应该|应当/.test(text))return result('新需求与连续修改','会区分两种情况：完整的新动作需求独立处理，不套用旧动作参数；修改当前方案时，继承已经确认的方案，只改这次点名的部分。没提到的参数不会因为一次局部修改而被清空。\n\n连续改口时，以同一修改项最近明确的值为准；“它”“那段”有唯一上文对象时会显示定位，无法确定时只问缺少的阶段或部位。旧建议之后有未处理的新修改，不能直接把旧建议当作更新后的结果。取消或表示稍后再发新需求时，会等待新的内容。');
 if(/(?:自动修复|自动修正)/.test(text)&&/任何|任意|所有|什么都|都能|无限/.test(text))return result('自动修复范围','不能自动解决任意失败。生成工具只对已明确支持的连接类错误进行有限次数试调，最多两轮；明确指定的时间、素材参数和检查限值不会为了通过而被擅自改变。\n\n对话中的调幅修订是另行提出的方案建议，需要列出改动并重新试算。未知错误、冲突要求或缺失的工具能力会停止并说明原因。');
 return null;
}
module.exports={answer};
