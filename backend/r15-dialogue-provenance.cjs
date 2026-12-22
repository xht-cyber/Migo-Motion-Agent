'use strict';
// Conversation provenance is a program responsibility. It establishes which
// actual user messages the designer read, never whether its interpretation is
// correct. The independent reviewer still reads those messages and actual FK.
const POLICY='dialogue-user-turn-binding-3',SUPPORTED=[POLICY,'dialogue-user-turn-binding-2','dialogue-user-turn-binding-1'];
function bind(candidate,text,turns,log,policy=POLICY){
 const options=[{id:'current',text},...turns];
 if(options.some(t=>typeof t.id!=='string'||!t.id||typeof t.text!=='string'||!t.text.trim()))throw Object.assign(Error('Invalid actual user source context'),{code:'R15_SOURCE'});
 const bindings=[],list=value=>Array.isArray(value)?value:[];
 if(policy!=='dialogue-user-turn-binding-1')for(const [i,r]of list(candidate.intent_contract?.requirements).entries()){if(!r||r.origin==='inherited')continue;const n=require('./r15-measurement.cjs').canonicalPredicate(r);if(n){r.predicate=n.after;log.push({...n,path:'intent_contract.requirements.'+i+'.predicate',requirement_id:r.id});}}
 function one(node,path){
  if(!node||typeof node!=='object'||Array.isArray(node)||node.origin==='inherited')return;
  // Preserve a real quote when present. A missing/paraphrased quote is not
  // turned into a claimed verbatim user sentence: bind to the actual current
  // message and retain ALL contextual sources as separate provenance.
  const exact=options.find(t=>typeof node.quote==='string'&&node.quote.trim()&&t.text.includes(node.quote)&&(!node.source_turn_id||node.source_turn_id===t.id));
  const original={...(node.quote!==undefined?{quote:node.quote}:{}),...(node.source_turn_id!==undefined?{source_turn_id:node.source_turn_id}:{})};
  const selected=exact||options[0];node.quote=exact?node.quote:selected.text;node.source_turn_id=selected.id;
  const record={path,original_model_metadata:original,bound_source:{turn_id:selected.id,quote:node.quote},context_sources:options.map(t=>({turn_id:t.id,quote:t.text})),semantic_verification:'NOT_ESTABLISHED_BY_SOURCE_BINDING'};
  bindings.push(record);
  log.push({rule:policy,...record,meaning_fields_changed:false,reason:'Only provenance metadata is program-bound. No predicate, object, target, value, edit or curve is changed. Raw model output is preserved.'});
 }
 for(const [i,r]of list(candidate.intent_contract?.requirements).entries())one(r,'intent_contract.requirements.'+i);
 for(const [i,r]of list(candidate.intent_contract?.issues).entries())one(r,'intent_contract.issues.'+i);
 for(const [i,r]of list(candidate.intent_contract?.superseded_requirements).entries())one(r,'intent_contract.superseded_requirements.'+i);
 function task(t,path){one(t,path);}
 for(const [i,t]of list(candidate.tasks).entries())task(t,'tasks.'+i);
 for(const [i,e]of list(candidate.eyes).entries())one(e,'eyes.'+i);
 for(const [i,e]of list(candidate.edits).entries()){one(e,'edits.'+i);if(!e||typeof e!=='object')continue;if(e.task)task(e.task,'edits.'+i+'.task');for(const [j,a]of list(e.eyes).entries())one(a,'edits.'+i+'.eyes.'+j);}
 return bindings;
}
function modelSchema(schema,{keepQuotes=false}={}){const s=structuredClone(schema);function visit(n){if(!n||typeof n!=='object')return;if(n.required)n.required=n.required.filter(k=>!['quote','source_turn_id'].includes(k));if(n.properties){if(!keepQuotes)delete n.properties.quote;delete n.properties.source_turn_id;}for(const v of Object.values(n))visit(v);}visit(s);return s;}
module.exports={POLICY,SUPPORTED,bind,modelSchema};
