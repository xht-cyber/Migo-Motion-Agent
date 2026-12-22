'use strict';
// One internal vocabulary for observable subjects. Raw curve coordinates and FK
// metres are deliberately different spaces; a scalar channel is never called y.
const Events=require('./r15-events.cjs'),Expression=require('./eye-expression.cjs');
const ArmElevation=require('./r15-arm-elevation.cjs');
const Arrival=require('./r15-arrival-target.cjs');
const VERSION='r15-measurement-2';
const JOINT_AXES={left_arm:{upper:'Param46',lower:'Param50'},right_arm:{upper:'Param23',lower:'Param26'},head:{yaw:'ParamAngleX',pitch:'ParamAngleY',roll:'ParamAngleZ',lift:'ParamAngleZ2'}};
const BODY=Object.keys(JOINT_AXES),EYE=['left_eye','right_eye','eyes'];
const entry=(subjects,spaces,parameters,unit,measure)=>({subjects,spaces,parameters,unit,measure});
const DEFINITIONS={
 moves:entry([...BODY,...EYE],['joint_scalar','hand_fk','logical_eye'],['axis','direction','scope'],'channel_input_or_metres','nonzero_polynomial_or_FK_witness_per_subject'),
 stationary:entry([...BODY,...EYE],['joint_scalar','hand_fk','logical_eye'],['axis','scope'],'channel_input_or_metres','polynomial_range_or_static_FK_dependencies'),
 direction:entry(BODY,['joint_scalar','hand_fk'],['axis','direction','scope'],'channel_input_or_metres','endpoint_displacement'),
 target:entry(BODY,['joint_scalar'],['axis','value','scope'],'normalized','normalized_joint_endpoint'),
 arrival_target:entry(Arrival.SUBJECTS,['bound_arrival'],['endpoint','tasks','other_tasks'],'per_subject_coordinate','robot_frame_target_at_actual_arrival'),
 arm_elevation:entry(ArmElevation.ARMS,['hand_fk'],['direction','tasks','other_tasks'],'degrees','shoulder_to_hand_elevation_at_arrival'),
 cycles:entry(BODY,['joint_scalar'],['value','scope','tasks'],'count','complete_roundtrips_in_compiler_subject_window'),
 cycles_delta:entry(BODY,['joint_scalar'],['value','tasks'],'count','parent_and_child_complete_roundtrips'),
 hold:entry([...BODY,...EYE],['joint_scalar','logical_eye'],['value','scope'],'seconds','static_polynomial_interval'),
 starts_at:entry([...BODY,...EYE],['joint_scalar','logical_eye'],['value','scope'],'seconds','first_nonconstant_polynomial_interval'),
 starts_at_event:entry(BODY,['timeline'],['scope','tasks'],'seconds','actual_first_motion_relative_to_canonical_event'),
 ends_at:entry([...BODY,...EYE],['joint_scalar','logical_eye'],['value','scope'],'seconds','last_nonconstant_polynomial_interval'),
 moving_duration:entry([...BODY,...EYE],['joint_scalar','logical_eye'],['value','scope'],'seconds','nonconstant_interval_union'),
 total_duration:entry([...BODY,...EYE],['timeline'],['value'],'seconds','serialized_motion_duration'),
 continues_after:entry(BODY,['timeline'],['value','scope'],'seconds','canonical_event_window_and_actual_motion'),
 return_together:entry(BODY,['timeline'],['scope'],'seconds','canonical_return_start_for_every_part'),
 before:entry([...BODY,...EYE],['timeline'],['tasks','other_tasks'],'seconds','compiler_events'),
 parallel:entry([...BODY,...EYE],['timeline'],['tasks','other_tasks'],'seconds','compiler_events'),
 final_state:entry([...BODY,...EYE],['joint_scalar','hand_fk','logical_eye'],['state','scope'],'channel_input','endpoint_position_velocity_acceleration'),
 blink_count:entry(EYE,['logical_eye'],['value','scope'],'count','open_close_open_threshold_crossing'),
 open:entry(EYE,['logical_eye'],['scope'],'normalized','openness_polynomial_range'),
 eyelid_level:entry(EYE,['logical_eye'],['value','tasks','scope'],'normalized','eyelid_hold_polynomial_range'),
 smile_level:entry(EYE,['logical_eye'],['value','tasks','scope'],'normalized','eye_smile_hold_polynomial_range'),
 eye_direction:entry(EYE,['logical_eye'],['direction','scope'],'normalized','logical_xy_target'),
 forbidden_region:entry(['left_arm','right_arm'],['hand_fk'],['region','scope'],'metres','conservative_region_certificate'),
 in_region:entry(['left_arm','right_arm'],['hand_fk'],['region','scope'],'metres','conservative_region_certificate'),
 tempo_slower:entry([...BODY,...EYE],['joint_scalar','logical_eye'],['tasks'],'seconds','parent_child_monotone_leg_times'),
 tempo_faster:entry([...BODY,...EYE],['joint_scalar','logical_eye'],['tasks'],'seconds','parent_child_monotone_leg_times'),
 amplitude_smaller:entry(BODY,['joint_scalar'],['tasks'],'channel_input','parent_child_polynomial_excursion'),
 amplitude_larger:entry(BODY,['joint_scalar'],['tasks'],'channel_input','parent_child_polynomial_excursion'),
 preserve_body:entry(BODY,['artifact_difference'],['scope'],'none','body_bytes_or_selected_polynomial_paths'),
 preserve_eyes:entry(EYE,['artifact_difference'],[],'none','eye_bytes'),
 preserve_eye_relations:entry(EYE,['artifact_difference'],['tasks'],'none','inherited_eye_polynomials_and_anchors'),
 preserve_duration:entry([...BODY,...EYE],['artifact_difference'],[],'seconds','parent_child_duration'),
 preserve_unselected:entry(BODY,['artifact_difference'],[],'none','unselected_polynomial_paths'),
 design_intent:entry([...BODY,...EYE],['independent_review'],[],'none','independent_semantic_review')
};
const PHYSICAL={left:{axis:'x',sign:1},right:{axis:'x',sign:-1},up:{axis:'y',sign:1},down:{axis:'y',sign:-1},forward:{axis:'z',sign:1},backward:{axis:'z',sign:-1},outward:{axis:'x'},inward:{axis:'x'}};
const HEAD_DIRECTION_POLICY='r15-robot-head-direction-1';
const HEAD_DIRECTIONS={left:['left'],right:['right'],up:['up'],down:['down'],left_up:['left','up'],right_up:['right','up'],left_down:['left','down'],right_down:['right','down']};
function isHeadDirection(r){return ['direction','moves'].includes(r.predicate)&&r.parts?.length===1&&r.parts[0]==='head'&&Object.hasOwn(HEAD_DIRECTIONS,r.direction);}
function headDirectionOptions(plan){return{mixedReturn:!!plan?.mixed_return_evidence,headDirectionPolicy:plan?.head_direction_policy,legacyHeadDirectionIds:plan?.legacy_head_direction_ids,arrivalPolicy:plan?.arrival_policy,eyeExpressions:plan?.eyes?.some(e=>Expression.isExpression(e.kind))};}
const AXES=['upper','lower','yaw','pitch','roll','lift','x','y','z','open'];
// A typed API spelling alias, never a Chinese intent rule. The selected
// predicate remains subject to the same actual-motion measurement.
function canonicalPredicate(r){if(r?.predicate==='move'&&Array.isArray(r.parts)&&r.parts.length&&r.parts.every(p=>DEFINITIONS.moves.subjects.includes(p)))return{rule:'typed-motion-predicate-spelling-1',before:'move',after:'moves',semantic_change:false,reason:(r.parts.every(p=>BODY.includes(p))?'The body motion requirement':'The motion requirement')+' uses the canonical shared moves predicate. No target, subject, direction, time or number is changed.'};return null;}
function normalize(raw){const value=structuredClone(raw),changes=[];if(!value.space&&value.parts?.length&&value.parts.every(x=>x.endsWith('_arm'))&&(PHYSICAL[value.direction]||['x','y','z'].includes(value.axis))){value.space='hand_fk';changes.push({rule:'physical-arm-measurement-space-1',field:'space',before:'implicit',after:'hand_fk',semantic_change:false,reason:'Arm physical direction/cartesian axis names select the existing trusted hand FK, never a joint channel.'});}return{value,changes};}
function resolve(raw,{legacy=false,eventPolicy=null,eyeEvents=false,headDirectionPolicy=null,legacyHeadDirectionIds=[],arrivalPolicy=null,eyeExpressions=false,mixedReturn=false}={}){const {value:r,changes}=normalize(raw),shared=eyeEvents&&r.predicate==='starts_at_event'||mixedReturn&&r.predicate==='return_together'?{...DEFINITIONS[r.predicate],subjects:[...BODY,...EYE]}:DEFINITIONS[r.predicate],d=legacy&&r.predicate==='moves'?entry(BODY,['joint_scalar','hand_fk'],['axis','direction','scope'],'channel_input_or_metres','nonzero_polynomial_or_FK_witness'):shared,parts=r.parts||[],issues=[];if(!d)return{supported:false,issues:[{kind:'unsupported_predicate',predicate:r.predicate}],normalization:changes};
 const noSubject=['timeline','artifact_difference','independent_review'].some(x=>d.spaces.includes(x));if(!parts.length&&!noSubject)issues.push({kind:'missing_subject',message:'No subject was supplied; an empty measurement cannot establish a result.'});for(const part of parts)if(!d.subjects.includes(part))issues.push({kind:'unsupported_subject',part,predicate:r.predicate,supported_subjects:d.subjects});
 const both=parts.some(x=>BODY.includes(x))&&parts.some(x=>EYE.includes(x));let space=r.space||d.spaces[0];if(!r.space&&parts.some(x=>EYE.includes(x)))space=d.spaces.includes('logical_eye')?'logical_eye':space;if(both&&!r.space&&d.spaces.includes('joint_scalar')&&d.spaces.includes('logical_eye'))space='mixed_curve';if(!d.spaces.includes(space)&&space!=='mixed_curve')issues.push({kind:'unsupported_space',space,supported_spaces:d.spaces});
 if(space==='hand_fk'&&parts.some(x=>!['left_arm','right_arm'].includes(x)))issues.push({kind:'unsupported_fk_subject',parts});
 if(!legacy&&space==='joint_scalar'&&parts.some(x=>!BODY.includes(x)))issues.push({kind:'unsupported_joint_subject',parts,supported_subjects:BODY});
 if(!legacy&&space==='logical_eye'&&parts.some(x=>!EYE.includes(x)))issues.push({kind:'unsupported_eye_subject',parts,supported_subjects:EYE});
 if(!legacy&&space==='mixed_curve'&&!r.axis&&r.direction)issues.push({kind:'ambiguous_shared_coordinate_modifier',axis:r.axis,direction:r.direction,allowed_fix:'Separate body and logical-eye coordinate requirements without dropping either subject.'});
 if(!legacy&&space==='logical_eye'&&r.predicate==='moves'&&r.direction&&!['left','right','up','down','left_up','right_up','left_down','right_down','center'].includes(r.direction))issues.push({kind:'unsupported_logical_eye_direction',actual:r.direction});
 const headDirection=space==='joint_scalar'&&headDirectionPolicy===HEAD_DIRECTION_POLICY&&isHeadDirection(r)&&!legacyHeadDirectionIds.includes(r.id);
 if(space==='hand_fk'&&r.predicate!=='arm_elevation'&&r.direction&&!PHYSICAL[r.direction])issues.push({kind:'unsupported_physical_direction',actual:r.direction,supported_directions:Object.keys(PHYSICAL)});if(r.predicate==='eye_direction'&&r.direction&&!['left','right','up','down','left_up','right_up','left_down','right_down','center'].includes(r.direction))issues.push({kind:'unsupported_logical_eye_direction',actual:r.direction});if(space==='joint_scalar'&&r.direction&&!headDirection&&!['increase','decrease','up','down','left','right'].includes(r.direction))issues.push({kind:'unsupported_joint_direction',actual:r.direction});if(space==='hand_fk'&&r.axis&&!['x','y','z'].includes(r.axis))issues.push({kind:'unsupported_fk_axis',axis:r.axis,supported_axes:['x','y','z']});
 if(space==='hand_fk'&&PHYSICAL[r.direction]&&r.axis&&PHYSICAL[r.direction].axis!==r.axis)issues.push({kind:'conflicting_axis_direction',axis:r.axis,direction:r.direction,expected_axis:PHYSICAL[r.direction].axis});
 if(headDirection&&r.axis){const components=HEAD_DIRECTIONS[r.direction],expected=components.length===1?(PHYSICAL[components[0]].axis==='x'?'yaw':'pitch'):null;if(r.axis!==expected)issues.push({kind:'conflicting_head_axis_direction',axis:r.axis,direction:r.direction,expected_axis:expected,allowed_fix:expected?'Use the matching axis or omit it.':'Omit the axis to measure both components of the diagonal.'});}
 if(!headDirection&&space==='joint_scalar'&&r.parts?.includes('head')&&['up','down','left','right'].includes(r.direction)&&!r.axis)issues.push({kind:'missing_head_joint_axis',allowed_fix:'Use an explicit supported head joint axis for this scalar observation, or obtain a physical head-direction measurement; no yaw/pitch axis is guessed.'});if(space==='joint_scalar'&&r.axis)for(const part of parts)if(!JOINT_AXES[part]?.[r.axis])issues.push({kind:'unsupported_joint_axis',part,axis:r.axis,supported_axes:Object.keys(JOINT_AXES[part]||{})});
 if(!legacy&&space==='logical_eye'&&r.predicate==='moves'&&r.direction&&r.axis)issues.push({kind:'conflicting_eye_axis_and_target',axis:r.axis,direction:r.direction,allowed_fix:'Use the two-dimensional gaze target without a single-axis restriction.'});
 const eyeAxes=['open','x','y',...(eyeExpressions?['smile']:[])];
 if(space==='logical_eye'&&r.axis&&!eyeAxes.includes(r.axis))issues.push({kind:'unsupported_eye_axis',axis:r.axis,supported_axes:eyeAxes});
 if(space==='mixed_curve'&&r.axis)issues.push({kind:'unsupported_shared_axis_across_body_and_eye',axis:r.axis,allowed_fix:'Split the requirement into body and logical-eye measurements; keep both requirements.'});const channels=space==='joint_scalar'?parts.flatMap(part=>r.axis?[JOINT_AXES[part]?.[r.axis]].filter(Boolean):Object.values(JOINT_AXES[part]||{})):space==='logical_eye'?parts.flatMap(part=>(part==='eyes'?['left','right']:[part==='left_eye'?'left':'right']).flatMap(side=>(r.axis?[r.axis]:r.predicate==='moves'&&r.direction?['x','y']:eyeAxes).map(axis=>'logic.'+side+'.'+axis))):space==='mixed_curve'?parts.flatMap(part=>BODY.includes(part)?Object.values(JOINT_AXES[part]):(part==='eyes'?['left','right']:[part==='left_eye'?'left':'right']).flatMap(side=>eyeAxes.map(axis=>'logic.'+side+'.'+axis))):[];
 const need=fields=>fields.forEach(field=>{if(r[field]===undefined||Array.isArray(r[field])&&!r[field].length)issues.push({kind:'missing_field',field,predicate:r.predicate});});
 if(['direction','eye_direction'].includes(r.predicate))need(['direction']);
 issues.push(...Arrival.diagnostics(r,{arrivalPolicy}));
 if(r.predicate==='arm_elevation'){
  need(r.direction==='slightly_up'?['tasks','other_tasks']:['tasks']);
  if(!ArmElevation.DIRECTIONS.includes(r.direction)||r.axis!==undefined||r.value!==undefined||r.scope!==undefined||r.unit!==undefined||
    r.direction==='horizontal'&&r.other_tasks?.length)
   issues.push({kind:'invalid_arm_elevation_target',allowed_fix:ArmElevation.GUIDE});
 }
 if(Object.hasOwn(Expression.predicates,r.predicate)){
  need(['value','unit','tasks']);
  if(r.unit!=='normalized'||!Number.isFinite(r.value)||r.value<0||r.value>1)
   issues.push({kind:'invalid_eye_level',actual:r.value,expected_range:[0,1],expected_unit:'normalized'});
 }
 if(r.predicate==='target'){need(['axis','value','unit']);if(!Number.isFinite(r.value)||r.unit!=='normalized')issues.push({kind:'invalid_numeric_unit',field:'value',actual:r.value,unit:r.unit,expected_unit:'normalized'});}
 if(['cycles','cycles_delta','blink_count'].includes(r.predicate)&&(!Number.isInteger(r.value)||r.unit!=='count'||r.predicate!=='cycles_delta'&&r.value<0))issues.push({kind:'invalid_count',field:'value',actual:r.value,unit:r.unit,expected:'integer',expected_unit:'count'});
 if(['hold','starts_at','ends_at','moving_duration','total_duration'].includes(r.predicate)&&(!Number.isFinite(r.value)||r.value<0||r.unit!=='seconds'))issues.push({kind:'invalid_seconds',field:'value',actual:r.value,unit:r.unit,minimum:0,expected_unit:'seconds'});
 if(r.predicate==='starts_at_event'&&(!Number.isFinite(r.value)||r.unit!=='seconds'||!r.scope?.from||!r.tasks?.length))issues.push({kind:'invalid_relative_start',field:'scope'});
 if(r.predicate==='final_state'){need(['state']);if(!['standby','hold'].includes(r.state))issues.push({kind:'unsupported_state',actual:r.state});}
 if(['in_region','forbidden_region'].includes(r.predicate)){need(['region']);if(!['head_side','waist_side'].includes(r.region))issues.push({kind:'unsupported_region',actual:r.region});}
 if(r.predicate==='before')need(['tasks','other_tasks']);
 if(r.predicate==='parallel'&&(!eventPolicy||!r.parts?.length))need(['tasks','other_tasks']);
 return{supported:!issues.length,definition:d,space,unit:r.predicate==='arm_elevation'?'degrees':space==='hand_fk'?'metres':!legacy&&r.predicate==='moves'&&space==='logical_eye'?'normalized':!legacy&&r.predicate==='moves'&&space==='mixed_curve'?'per_subject_coordinate':d.unit,parts,channels:headDirection?Object.values(JOINT_AXES.head):[...new Set(channels)],...(headDirection?{headDirection:true}:{}),axis:r.axis||PHYSICAL[r.direction]?.axis||null,issues,normalization:changes,requirement:r};}
function diagnostics(requirements,{eventPolicy=null,returnStartPolicy=null,eyeEvents=false,headDirectionPolicy=null,legacyHeadDirectionIds=[],arrivalPolicy=null,eyeExpressions=false,mixedReturn=false}={}){return(requirements||[]).flatMap((r,i)=>{const b=resolve(r,{eventPolicy,eyeEvents,headDirectionPolicy,legacyHeadDirectionIds,arrivalPolicy,eyeExpressions,mixedReturn});const events=eventPolicy===Events.POLICY?Events.diagnostics(r,{returnStartPolicy,mixedReturn}):[];return b.supported&&!events.length?[]:[{path:'intent.requirements['+i+']',...diagnostic(r,{...b,issues:[...b.issues,...events]})}];});}
function schema(eventPolicy=null,arrivalPolicy=null,{eyeExpressions=false}={}){const arrival=Arrival.supports(arrivalPolicy);return{predicate:{enum:Object.keys(DEFINITIONS).filter(n=>(eyeExpressions||!Object.hasOwn(Expression.predicates,n))&&(arrival||n!=='arrival_target')&&(eventPolicy===Events.POLICY||!['continues_after','return_together','starts_at_event'].includes(n)))},axis:{enum:eyeExpressions?[...AXES,'smile']:AXES},space:{enum:['joint_scalar','hand_fk','logical_eye']},...(arrival?{endpoint:Arrival.schemaFor(arrivalPolicy)}:{})};}
function guide(){return'曲线测量定义 '+VERSION+'：'+Object.entries(DEFINITIONS).filter(([name])=>name!=='arrival_target').map(([name,d])=>name+'('+d.subjects.join('|')+'; '+d.spaces.join('|')+'; '+d.unit+')').join('; ')+'. Arm up/down and x/y/z use trusted hand FK metres (x=lateral,y=up,z=forward), never upper/lower scalar lookup. Body cycles require complete return-to-start trips in compiler arrival→end subject windows. Eye counts use blink_count, not body cycles. Unsupported combinations return insufficient evidence; they never pass.';}
function diagnostic(r,binding){return{requirement_id:r.id,predicate:r.predicate,parts:r.parts,axis:r.axis,direction:r.direction,space:binding.space,unit:binding.unit,measurement_version:VERSION,issues:binding.issues,allowed_fix:'Keep the user requirement. Select a supported subject/space/axis or obtain the missing actual curve evidence; do not delete requirements.'};}
module.exports={VERSION,DEFINITIONS,JOINT_AXES,BODY,EYE,PHYSICAL,HEAD_DIRECTION_POLICY,HEAD_DIRECTIONS,isHeadDirection,headDirectionOptions,schema,guide,normalize,resolve,diagnostic,diagnostics,canonicalPredicate};
