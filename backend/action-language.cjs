'use strict';
// Routing vocabulary only. Semantic facts are still proposed and independently checked in RequestIR.
const wave=/挥(?:挥)?手|挥摆|摆手|摆动/g,waist=/腰旁|腰边/g;
function creation(text){return !/为什么|怎么|如何|能否|能不能|可以.*吗|改成|改为|修改|照旧|不变|少做|多做|[？?]/.test(text)&&/(?:左|右)(?:手|臂)|双臂|双手|头部/.test(text)&&/摆手|摆动|移到腰旁|移到腰边/.test(text);}
module.exports={version:'orchestration-routing-vocabulary-1',wave,waist,creation};
