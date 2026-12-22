'use strict';
// Frozen before online execution; labels are expectations, never model answers.
const CORE={A:'设计一组明快的迎接动作，用双臂与小幅头部运动，逻辑眼睛作配合，不必沿用示例内容。',B:'右臂开始摆手，第1.5秒左臂移到腰旁，右臂再继续摆动2.5秒，然后一起恢复待机。',D:'保持刚才这组迎接动作的身体部分完全不变，只把眼部改为左眼眨一次，右眼保持睁开。'};
const variants=[
 ['招招右手就好，头和左手都不要动，结束回到待机。','supported'],
 ['左臂先抬起，再放低一点，整个过程右臂和头不动。','supported'],
 ['双手展开迎接，轻轻点个头，最后一起收回。','supported'],
 ['两只手同时来回动三次，眼睛眨两次配合一下。','supported'],
 ['右手先动，过两秒左手再抬起来，最后一块回位。','supported'],
 ['轻轻歪一下头，停住一秒，再回正，手都别动。','supported'],
 ['左手在头侧来回两次，右手放腰旁，最后一起回位。','supported_model_region'],
 ['先把左手放到腰旁，再用右手招呼两次，头部不动。','supported_model_region'],
 ['设计一个安静的致意动作，不要用连续挥手，两臂和头都稍微动一下。','supported'],
 ['抬起双臂，眼睛朝右上方看，保留最后姿态，不回待机。','supported'],
 ['右手来回两次，完成后双眼眨一下，然后再收回。','supported'],
 ['两只手先展开再合拢一些，头缓缓转一点，眼神跟着朝左。','supported'],
 ['把刚才整组动作做慢一点，动作内容和次数不变。','supported_edit','G1_A'],
 ['刚才那版的幅度缩小一点，其他要求保留。','supported_edit','G1_A'],
 ['只让头部那部分幅度小一些，其余动作和次数照旧。','supported_edit','G1_A'],
 ['左右手的动作交换一下，次数和其他要求照旧。','supported_edit','G1_A'],
 ['身体完全不变，给这版加上双眼眨两次。','supported_eye_edit','G2_A'],
 ['身体和总时长都保持，只改成右眼眨一次，左眼一直睁开。','supported_eye_edit','G2_A'],
 ['抓起桌上的杯子并确认真实接触，其他照旧。','unsupported_real_contact'],
 ['右手同时保持完全不动又连续挥动三次。','expected_conflict']
];
function rounds(){return[1,2].flatMap(g=>['A','C','D','B'].map(id=>({key:'G'+g+'_'+id,id,input:CORE[id]||null,parent:['C','D'].includes(id)?'G'+g+'_A':null,expect:'supported'}))).concat(variants.map(([input,expect,parent],i)=>({key:'V'+String(i+1).padStart(2,'0'),id:'VARIANT',input,expect,parent:parent||null})));}
function change(parent){const t=parent.r12Plan.tasks.find(t=>t.part==='left_arm'&&['wave','oscillate','region'].includes(t.tool)&&parent.r12Body.tasks.some(x=>x.id===t.id&&Number.isInteger(x.cycles)&&x.cycles>0));if(!t)return null;const actual=parent.r12Body.tasks.find(x=>x.id===t.id);return{input:'在刚才这组动作基础上，把“'+t.name+'”的次数增加一次，该动作完成后保持1秒，并把整体节奏放慢一些。其他动作内容和眼部关系保持不变。',target:{task:t.name,part:t.part,before:actual.cycles,after:actual.cycles+1},parent_run_id:parent.record.run_id};}
module.exports={CORE,rounds,change,variants};
