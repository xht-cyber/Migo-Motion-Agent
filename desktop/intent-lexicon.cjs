'use strict';
// Shared clause-level intent predicates. These route work; they never invent a plan.
const clauses=t=>String(t||'').split(/[，,。；;！？!?\n]|然后|并且/).map(x=>x.trim()).filter(Boolean);
const question=t=>/什么意思|是什么意思|如何|怎么|为什么|为何|如果|假如|是否|会怎样/.test(t);
const negative=t=>/不要|别|不用|无需|不必|不想|不能|不允许|禁止/.test(t);
function cancel(t){return !question(t)&&clauses(t).some(c=>!negative(c)&&/^(?:(?:那|好|好的|请|帮我|你)[\s]*)*(?:取消(?:这个|当前|刚才的)?(?:任务|动作|方案|修改)?|先不(?:做|改|生成|处理)(?:了)?|放弃(?:这个|当前)?(?:任务|动作|方案)?|别再(?:改|生成|处理)(?:了)?)[吧啊呀\s]*$/.test(c));}
function rewrite(t){return !question(t)&&!negative(t)&&/(?:规范化|润色|改写|重写|整理|修正|修复)/.test(t)&&/(?:上面|刚才|这段|那段|指令|语句|需求|方案|描述|版本|提交)/.test(t);}
// Negation scope ends at clause punctuation. A negated first clause cannot hide
// a later affirmative false claim, e.g. “不是格式问题，必须使用英文ID”.
function affirmativeClaim(t,pattern){return clauses(t).some(c=>{const at=c.search(pattern);if(at<0)return false;const prefix=c.slice(0,at).split(/但是|但|然而|而是|不过/).at(-1);return !/(?:不是|并非|不必|无需|不能|不可|没有|未曾|未|不应|不要|尚未|不代表|不表示|并不|不$)/.test(prefix);});}
module.exports={clauses,cancel,rewrite,negative,question,affirmativeClaim};
