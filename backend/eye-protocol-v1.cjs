'use strict';
const D=require('./body-protocol.cjs');
const obj=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false}),en=a=>({type:'string',enum:a}),num=(min,max)=>({type:'number',minimum:min,maximum:max}),str={type:'string',maxLength:200};
const action=obj({id:str,kind:en(['blink','gaze_to','gaze_hold']),stage_ordinal:{type:'integer',minimum:1,maximum:64},event:en(['start','body_start','arrival','end','final_return_start']),eyes:en(['both','left','right']),cycles:{type:'integer',minimum:1,maximum:20},direction:en(['right_up','left_up','right','left','up','down','center']),offset_s:num(-120,120),tempo:num(.2,5),close_s:num(.03,10),closed_s:num(0,10),open_s:num(.03,10),gap_s:num(0,10),move_s:num(0,10),hold_s:num(0,120),end:en(['hold_last','return_default']),return_s:num(.03,10)},['kind','stage_ordinal','event','eyes']);
const operation=obj({kind:en(['set_cycles','scale_tempo','set_direction','set_end']),action_id:str,value:{oneOf:[num(.1,20),str]}},['kind','action_id','value']);
const schema={oneOf:[obj({kind:en(['create']),actions:{type:'array',minItems:1,maxItems:16,items:action}}),obj({kind:en(['modify']),operations:{type:'array',minItems:1,maxItems:16,items:operation}})]};
const policy={version:'eye-plan-1',maximum_actions:16,maximum_cycles:20,maximum_duration_s:120,maximum_curves:6,maximum_segments:4096,maximum_bytes:500000,range_tolerance:1e-7,time_tolerance_s:.001,continuity:'C2 for generated rest-to-rest transitions; source curves retain their stated continuity',formal_output:'Requires explicit confirmed target configuration and separate adapter; no implicit ParamEye conversion'};
function validate(p){D.shape(p,schema);return p;}
module.exports={schema,policy,validate};
