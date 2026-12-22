'use strict';
// Host design choices only. Runtime ownership, semantic and output guards stay strict.
const R=require('./requirement-contract.cjs'),Catalog=require('./parts-catalog.cjs'),Bounds=require('./source-bounds.cjs');
const atoms=['head_yaw','head_pitch','head_roll','head_lift','left_arm','right_arm'],overlap=(a,b)=>Catalog.parts[a].some(id=>Catalog.parts[b].includes(id));
function movement(source,part){return Bounds.bounds({source_id:source,source_range:{mode:'full'}},part).filter(b=>b.provided&&b.source_max-b.source_min>1e-8).map(b=>b.id);}
function issues(contract,source,part){const moving=movement(source,part),locked=R.channels(contract);return [...R.forbiddenIssues(contract.constraints,source,part,moving),...(Catalog.parts[part].some(id=>locked.includes(id))?[{kind:'locked_channels',part}]:[])];}
function information(contract){return{part_channels:Catalog.parts,ownership:'A track owns every channel of its part for the whole stage, including waiting/holding. start_s does not release ownership. Use disjoint atomic parts or separate sequential stages; never bypass CHANNEL_CONFLICT.',source_constraints:Catalog.catalog.map(s=>({source_id:s.id,eligible_parts:s.provided_parts.filter(p=>!issues(contract,s.id,p).length),restrictions:s.provided_parts.flatMap(p=>issues(contract,s.id,p).map(x=>({part:p,...x})))}))};}
function narrow(plan,contract){
 const copy=structuredClone(plan),changes=[];
 if(!contract.autonomy.delegated)return{plan:copy,changes};
 for(const[si,s]of copy.stages.entries()){
  const unlocked=t=>!/(?:幅度参考|调幅基准|amplitude_reference|mapping_neutral|configured_standby|source_start)/.test(contract.original_input)&&!contract.constraints.some(c=>c.kind==='required_motion'||['numeric','timing'].includes(c.kind)&&(c.stage===null||c.stage===si)&&(!c.parts.length||c.parts.some(p=>overlap(p,t.part))));
  const free=t=>t.source_id&&['head','arms'].includes(t.part)&&unlocked(t);
  const reserved=new Set(s.tracks.filter(t=>!free(t)).flatMap(t=>Catalog.parts[t.part]||[]));
  const tracks=[];
  for(const[ti,t]of s.tracks.entries()){
   const known=Catalog.catalog.find(x=>x.id===t.source_id);
   if(!free(t)||!known||!Catalog.parts[t.part]){tracks.push(t);continue;}
   const conflict=s.tracks.some((o,j)=>j!==ti&&Catalog.parts[o.part]&&overlap(t.part,o.part)),prohibited=issues(contract,t.source_id,t.part);
   if(!conflict&&!prohibited.length){tracks.push(t);for(const id of Catalog.parts[t.part])reserved.add(id);continue;}
   const selected=atoms.filter(p=>Catalog.parts[p].every(id=>Catalog.parts[t.part].includes(id))&&known.provided_parts.includes(p)&&movement(t.source_id,p).length&&!issues(contract,t.source_id,p).length&&!Catalog.parts[p].some(id=>reserved.has(id)));
   if(!selected.length)throw Object.assign(Error('该自由组合轨道无法在保留轨道和原始限制下拆成合法部位；需要模型重新设计，未删除轨道。'),{code:'DESIGN_SPACE_CONSTRAINT',details:{stage:si+1,track:ti+1,source_id:t.source_id,part:t.part,conflict,prohibited}});
   for(const part of selected){tracks.push({...t,part});for(const id of Catalog.parts[part])reserved.add(id);}
   changes.push({kind:'part_selection',field:`stages.${si}.tracks.${ti}.part`,stage:si+1,source_id:t.source_id,part:t.part,before:t.part,after:selected,reason:'用户委托设计且未锁定此轨道的素材或参数；依据运行时通道归属和原始禁止要求，限定系统选择的组合部位。没有新增素材、修改开始偏移或删除整条轨道。',original_channels:Catalog.parts[t.part],selected_channels:selected.flatMap(p=>Catalog.parts[p]),source_kind:'system_design'});
  }
  for(const[ti,t]of tracks.entries())if(t.source_id&&t.part==='head_lift'&&t.amplitude_reference===undefined&&unlocked(t)){
   t.amplitude_reference='configured_standby';changes.push({kind:'amplitude_reference',field:`stages.${si}.tracks.${ti}.action.amplitude_reference`,stage:si+1,part:t.part,source_id:t.source_id,before:'mapping_neutral',after:'configured_standby',reason:'自由设计的升降缩放以已配置待机高度为参考，避免缩幅同时降低整条高度基线；不改素材、倍率或输入限位，仍做完整联动检查。',source_kind:'system_design'});
  }
  if(tracks.length>8)throw Object.assign(Error('合法拆分超过每阶段8轨，需重新设计'),{code:'DESIGN_SPACE_CONSTRAINT'});s.tracks=tracks;
 }
 return{plan:copy,changes};
}
module.exports={information,narrow,movement,issues};
