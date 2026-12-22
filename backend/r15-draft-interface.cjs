'use strict';

const P=require('./r15-contract.cjs'),ME=require('./r15-measurement.cjs');
const Provenance=require('./r15-dialogue-provenance.cjs'),V=require('./plan-version.cjs');

const PREVIOUS_POLICY='r15-bound-draft-1',JOINT_POLICY='r15-bound-draft-2',TIMELINE_POLICY='r15-bound-draft-3',GROUP_POLICY='r15-bound-draft-4',EYE_POLICY='r15-bound-draft-5',TRANSACTION_POLICY='r15-bound-draft-6',SELECTED_PARENT_POLICY='r15-bound-draft-7',EVENT_BINDING_POLICY='r15-bound-draft-8',MEASURED_EDIT_POLICY='r15-bound-draft-9',TIMED_EYE_POLICY='r15-bound-draft-10',EYE_DELTA_POLICY='r15-bound-draft-11',COMPACT_EYE_POLICY='r15-bound-draft-12',ACTION_SHAPE_POLICY='r15-bound-draft-13',ROUND_TRIP_POLICY='r15-bound-draft-14',SHARED_TIMELINE_POLICY='r15-bound-draft-15',VISIBLE_MOTION_POLICY='r15-bound-draft-16',REPLACEMENT_POLICY='r15-bound-draft-17',PLAYBACK_POLICY='r15-bound-draft-18',NEAR_HEAD_POLICY='r15-bound-draft-32',EYE_EXPRESSION_POLICY='r15-bound-draft-33',POLICY='r15-bound-draft-34';
const LOCAL_EYE_EDIT_POLICY='r15-bound-draft-35';
const SCOPED_MOTION_POLICY='r15-bound-draft-36';
const SEMANTIC_REFLOW_POLICY='r15-bound-draft-37';
const EYE_TAIL_POLICY='r15-bound-draft-38';
const EDIT_SPEED_POLICY='r15-bound-draft-39';
const EYE_FOLLOW_POLICY='r15-bound-draft-40';
const EYE_MEASURE_SLOT_POLICY='r15-bound-draft-41';
const EYE_RETURN_SPEED_POLICY='r15-bound-draft-42';
const REQUIREMENT_REVISION_POLICY='r15-bound-draft-43';
const ARRIVAL_HOLD_POLICY='r15-bound-draft-44';
const REQUIREMENT_PARTS_POLICY='r15-bound-draft-45';
const EYE_HOLD_EDIT_POLICY='r15-bound-draft-46';
const LINKED_PRESERVATION_POLICY='r15-bound-draft-47';
const DIRECT_EDITS_POLICY='r15-bound-draft-48';
const FIRST_BUILD_POLICY='r15-bound-draft-49';
const TYPED_CREATE_POLICY='r15-bound-draft-50';
const EVENT_HANDOFF_POLICY='r15-bound-draft-51';
const FAST_CREATE_POLICY='r15-bound-draft-52';
const CREATE_EVENTS_POLICY='r15-bound-draft-53';
const MOTION_PACING_POLICY='r15-bound-draft-54';
const QUICK_PUBLICATION_POLICY='r15-bound-draft-55';
const ORDINARY_PACING_POLICY='r15-bound-draft-56';
const QUICK_COMPACT_POLICY='r15-bound-draft-57';
const QUICK_FIRST_PASS_POLICY='r15-bound-draft-58';
const LINKED_QUICK_POLICY='r15-bound-draft-219',LINKED_ORDINARY_POLICY='r15-bound-draft-220';
const END_SCOPE_QUICK_POLICY='r15-bound-draft-221',END_SCOPE_ORDINARY_POLICY='r15-bound-draft-222';
const REOPENED_HOLD_QUICK_POLICY='r15-bound-draft-227',REOPENED_HOLD_ORDINARY_POLICY='r15-bound-draft-228';
const CODEX_LINKED_QUICK='r15-bound-draft-229',CODEX_LINKED_ORDINARY='r15-bound-draft-230';
const CODEX_CLOCK_QUICK='r15-bound-draft-231',CODEX_CLOCK_ORDINARY='r15-bound-draft-232';
const CODEX_LID_QUICK='r15-bound-draft-233',CODEX_LID_ORDINARY='r15-bound-draft-234';
const CODEX_STAGE_QUICK='r15-bound-draft-235',CODEX_STAGE_ORDINARY='r15-bound-draft-236';
const CODEX_PLAYBACK_QUICK='r15-bound-draft-237',CODEX_PLAYBACK_ORDINARY='r15-bound-draft-238';
const CODEX_HOLD_QUICK='r15-bound-draft-239',CODEX_HOLD_ORDINARY='r15-bound-draft-240';
const CODEX_REACH_QUICK='r15-bound-draft-241',CODEX_REACH_ORDINARY='r15-bound-draft-242';
const CODEX_SOURCE_QUICK='r15-bound-draft-243',CODEX_SOURCE_ORDINARY='r15-bound-draft-244';
const BAILIAN_SOURCE_QUICK='r15-bound-draft-245',BAILIAN_SOURCE_ORDINARY='r15-bound-draft-246';
const CODEX_SOURCE_AXES_QUICK='r15-bound-draft-247',CODEX_SOURCE_AXES_ORDINARY='r15-bound-draft-248';
const BAILIAN_SOURCE_AXES_QUICK='r15-bound-draft-249',BAILIAN_SOURCE_AXES_ORDINARY='r15-bound-draft-250';
const CODEX_COMPACT_RETURN_QUICK='r15-bound-draft-251';
const CODEX_COMPACT_TIMING_QUICK='r15-bound-draft-252';
const CODEX_SINGLE_MOVE_QUICK='r15-bound-draft-253';
const BAILIAN_ARRIVAL_ORDINARY='r15-bound-draft-254';
const usesSourceArrivalOrder=policy=>policy===BAILIAN_ARRIVAL_ORDINARY;
const usesSingleMove=policy=>policy===CODEX_SINGLE_MOVE_QUICK;
const usesCompactTiming=policy=>policy===CODEX_COMPACT_TIMING_QUICK||usesSingleMove(policy);
const usesCompactReturn=policy=>policy===CODEX_COMPACT_RETURN_QUICK||usesCompactTiming(policy);
const usesSourceAxisBindings=policy=>usesSourceArrivalOrder(policy)||usesCompactReturn(policy)||[CODEX_SOURCE_AXES_QUICK,CODEX_SOURCE_AXES_ORDINARY,BAILIAN_SOURCE_AXES_QUICK,BAILIAN_SOURCE_AXES_ORDINARY].includes(policy);
const usesBailianSourceMotion=policy=>usesSourceArrivalOrder(policy)||[BAILIAN_SOURCE_QUICK,BAILIAN_SOURCE_ORDINARY,BAILIAN_SOURCE_AXES_QUICK,BAILIAN_SOURCE_AXES_ORDINARY].includes(policy);
const usesSourceMotion=policy=>usesCompactReturn(policy)||usesBailianSourceMotion(policy)||
 [CODEX_SOURCE_QUICK,CODEX_SOURCE_ORDINARY,CODEX_SOURCE_AXES_QUICK,CODEX_SOURCE_AXES_ORDINARY].includes(policy);
const usesCodexDirectedReach=policy=>!usesBailianSourceMotion(policy)&&usesSourceMotion(policy)||
 [CODEX_REACH_QUICK,CODEX_REACH_ORDINARY].includes(policy);
const usesCodexHoldWindow=policy=>usesCodexDirectedReach(policy)||[CODEX_HOLD_QUICK,CODEX_HOLD_ORDINARY].includes(policy);
const usesCodexPlaybackEnding=policy=>usesCodexHoldWindow(policy)||[CODEX_PLAYBACK_QUICK,CODEX_PLAYBACK_ORDINARY].includes(policy);
const usesCodexStageScope=policy=>usesCodexPlaybackEnding(policy)||[CODEX_STAGE_QUICK,CODEX_STAGE_ORDINARY].includes(policy);
const usesCodexLidApproach=policy=>usesCodexStageScope(policy)||[CODEX_LID_QUICK,CODEX_LID_ORDINARY].includes(policy);
const usesCodexCommonClock=policy=>usesCodexLidApproach(policy)||[CODEX_CLOCK_QUICK,CODEX_CLOCK_ORDINARY].includes(policy);
const usesCodexLinkedCreate=policy=>usesCodexCommonClock(policy)||[CODEX_LINKED_QUICK,CODEX_LINKED_ORDINARY].includes(policy);
const usesReopenedHold=policy=>usesCodexLinkedCreate(policy)||[REOPENED_HOLD_QUICK_POLICY,REOPENED_HOLD_ORDINARY_POLICY].includes(policy);
const usesEndScope=policy=>usesReopenedHold(policy)||[END_SCOPE_QUICK_POLICY,END_SCOPE_ORDINARY_POLICY].includes(policy);
const usesLinkedStarts=policy=>usesEndScope(policy)||[LINKED_QUICK_POLICY,LINKED_ORDINARY_POLICY].includes(policy);
const QUICK_MOVE_SHAPES_POLICY='r15-bound-draft-59';
const QUICK_ACTION_LIST_POLICY='r15-bound-draft-60';
const BAILIAN_QUICK_CREATE_POLICY='r15-bound-draft-61';
const BAILIAN_ORDINARY_CREATE_POLICY='r15-bound-draft-62';
const BAILIAN_QUICK_CHECKED_POLICY='r15-bound-draft-63';
const BAILIAN_ORDINARY_CHECKED_POLICY='r15-bound-draft-64';
const BAILIAN_QUICK_SEGMENT_POLICY='r15-bound-draft-65';
const BAILIAN_ORDINARY_SEGMENT_POLICY='r15-bound-draft-66';
const BAILIAN_QUICK_SOLVER_POLICY='r15-bound-draft-67';
const BAILIAN_ORDINARY_SOLVER_POLICY='r15-bound-draft-68';
const BAILIAN_QUICK_FIELDS_POLICY='r15-bound-draft-69';
const BAILIAN_ORDINARY_FIELDS_POLICY='r15-bound-draft-70';
const BAILIAN_QUICK_RETURN_POLICY='r15-bound-draft-71';
const BAILIAN_ORDINARY_RETURN_POLICY='r15-bound-draft-72';
const BAILIAN_QUICK_RETURN_FORMS_POLICY='r15-bound-draft-73';
const BAILIAN_ORDINARY_RETURN_FORMS_POLICY='r15-bound-draft-74';
const BAILIAN_QUICK_EVENT_TIMELINE_POLICY='r15-bound-draft-75';
const BAILIAN_ORDINARY_EVENT_TIMELINE_POLICY='r15-bound-draft-76';
const BAILIAN_QUICK_CLOCK_INPUT_POLICY='r15-bound-draft-77';
const BAILIAN_ORDINARY_CLOCK_INPUT_POLICY='r15-bound-draft-78';
const BAILIAN_QUICK_ACTION_REGISTRY_POLICY='r15-bound-draft-79';
const BAILIAN_ORDINARY_ACTION_REGISTRY_POLICY='r15-bound-draft-80';
const BAILIAN_QUICK_MILESTONES_POLICY='r15-bound-draft-81';
const BAILIAN_ORDINARY_MILESTONES_POLICY='r15-bound-draft-82';
const BAILIAN_QUICK_MOTION_PROTOCOL_POLICY='r15-bound-draft-83';
const BAILIAN_ORDINARY_MOTION_PROTOCOL_POLICY='r15-bound-draft-84';
const BAILIAN_QUICK_DIRECTION_CHECK_POLICY='r15-bound-draft-85';
const BAILIAN_ORDINARY_DIRECTION_CHECK_POLICY='r15-bound-draft-86';
const BAILIAN_QUICK_TYPED_TARGET_POLICY='r15-bound-draft-87';
const BAILIAN_ORDINARY_TYPED_TARGET_POLICY='r15-bound-draft-88';
const BAILIAN_QUICK_DRAFT_ENVELOPE_POLICY='r15-bound-draft-89';
const BAILIAN_ORDINARY_DRAFT_ENVELOPE_POLICY='r15-bound-draft-90';
const BAILIAN_STAGED_DRAFT_POLICY='r15-bound-draft-91';
const BAILIAN_QUICK_STAGED_DRAFT_POLICY='r15-bound-draft-92';
const BAILIAN_STAGED_RETURN_POLICY='r15-bound-draft-93';
const BAILIAN_QUICK_STAGED_RETURN_POLICY='r15-bound-draft-94';
const BAILIAN_STANDBY_HOLD_POLICY='r15-bound-draft-95';
const BAILIAN_QUICK_STANDBY_HOLD_POLICY='r15-bound-draft-96';
const BAILIAN_SHARED_HOLD_POLICY='r15-bound-draft-97';
const BAILIAN_QUICK_SHARED_HOLD_POLICY='r15-bound-draft-98';
const BAILIAN_GAZE_HOLD_POLICY='r15-bound-draft-99';
const BAILIAN_QUICK_GAZE_HOLD_POLICY='r15-bound-draft-100';
const BAILIAN_DIALOGUE_EDIT_POLICY='r15-bound-draft-101';
const BAILIAN_QUICK_DIALOGUE_EDIT_POLICY='r15-bound-draft-102';
const BAILIAN_CLARIFIED_CREATE_POLICY='r15-bound-draft-103';
const BAILIAN_QUICK_CLARIFIED_CREATE_POLICY='r15-bound-draft-104';
const BAILIAN_ARM_REASSIGN_POLICY='r15-bound-draft-105';
const BAILIAN_QUICK_ARM_REASSIGN_POLICY='r15-bound-draft-106';
const BAILIAN_ARM_DIRECTION_REASSIGN_POLICY='r15-bound-draft-107';
const BAILIAN_QUICK_ARM_DIRECTION_REASSIGN_POLICY='r15-bound-draft-108';
const BAILIAN_LOCAL_TRANSFER_POLICY='r15-bound-draft-109';
const BAILIAN_QUICK_LOCAL_TRANSFER_POLICY='r15-bound-draft-110';
const BAILIAN_LOCAL_TRANSFER_ALIAS_POLICY='r15-bound-draft-111';
const BAILIAN_QUICK_LOCAL_TRANSFER_ALIAS_POLICY='r15-bound-draft-112';
const BAILIAN_LOCAL_CADENCE_POLICY='r15-bound-draft-113';
const BAILIAN_QUICK_LOCAL_CADENCE_POLICY='r15-bound-draft-114';
const BAILIAN_TRANSFER_TIMING_POLICY='r15-bound-draft-115';
const BAILIAN_QUICK_TRANSFER_TIMING_POLICY='r15-bound-draft-116';
const BAILIAN_BLINK_DWELL_POLICY='r15-bound-draft-117';
const BAILIAN_QUICK_BLINK_DWELL_POLICY='r15-bound-draft-118';
const BAILIAN_QUICK_DIRECT_DIALOGUE_POLICY='r15-bound-draft-119';
const BAILIAN_QUICK_DIRECT_ENDING_POLICY='r15-bound-draft-120';
const BAILIAN_ORDINARY_DIRECT_ENDING_POLICY='r15-bound-draft-121';
const BAILIAN_ORDINARY_TERMINAL_DWELL_POLICY='r15-bound-draft-122';
const BAILIAN_QUICK_HOLD_ALIAS_POLICY='r15-bound-draft-123';
const BAILIAN_QUICK_RETURN_DWELL_POLICY='r15-bound-draft-124';
const BAILIAN_ORDINARY_RETURN_DWELL_POLICY='r15-bound-draft-125';
const BAILIAN_QUICK_CLAUSE_ORDER_POLICY='r15-bound-draft-126';
const BAILIAN_ORDINARY_CLAUSE_ORDER_POLICY='r15-bound-draft-127';
const BAILIAN_QUICK_SHARED_FRONT_POLICY='r15-bound-draft-128';
const BAILIAN_ORDINARY_SHARED_FRONT_POLICY='r15-bound-draft-129';
const BAILIAN_QUICK_EYE_HOLD_POLICY='r15-bound-draft-130';
const BAILIAN_ORDINARY_EYE_HOLD_POLICY='r15-bound-draft-131';
const BAILIAN_QUICK_ARRIVAL_DWELL_POLICY='r15-bound-draft-132';
const BAILIAN_ORDINARY_ARRIVAL_DWELL_POLICY='r15-bound-draft-133';
const BAILIAN_QUICK_SINGLE_EYE_EDIT_POLICY='r15-bound-draft-134';
const BAILIAN_ORDINARY_SINGLE_EYE_EDIT_POLICY='r15-bound-draft-135';
const BAILIAN_QUICK_EYE_SLOT_POLICY='r15-bound-draft-136';
const BAILIAN_ORDINARY_EYE_SLOT_POLICY='r15-bound-draft-137';
const BAILIAN_QUICK_LEAN_EDIT_POLICY='r15-bound-draft-138';
const BAILIAN_ORDINARY_LEAN_EDIT_POLICY='r15-bound-draft-139';
const BAILIAN_QUICK_HOLD_RETURN_POLICY='r15-bound-draft-140';
const BAILIAN_ORDINARY_HOLD_RETURN_POLICY='r15-bound-draft-141';
const BAILIAN_QUICK_SCALAR_EDIT_POLICY='r15-bound-draft-142';
const BAILIAN_ORDINARY_SCALAR_EDIT_POLICY='r15-bound-draft-143';
const BAILIAN_QUICK_HEAD_FRONT_POLICY='r15-bound-draft-144';
const BAILIAN_ORDINARY_HEAD_FRONT_POLICY='r15-bound-draft-145';
const BAILIAN_QUICK_DETACHED_POLICY='r15-bound-draft-146';
const BAILIAN_ORDINARY_DETACHED_POLICY='r15-bound-draft-147';
const BAILIAN_QUICK_FLEX_POLICY='r15-bound-draft-148';
const BAILIAN_QUICK_RHYTHMS_POLICY='r15-bound-draft-149';
const BAILIAN_QUICK_SEQUENCE_POLICY='r15-bound-draft-150';
const BAILIAN_QUICK_SCENE_POLICY='r15-bound-draft-151';
const BAILIAN_QUICK_TYPED_SCENE_POLICY='r15-bound-draft-152';
const BAILIAN_QUICK_MEASURED_STAGE='r15-bound-draft-153';
const BAILIAN_ORDINARY_MEASURED_STAGE='r15-bound-draft-154';
const BAILIAN_QUICK_CONFIRMED_SCOPE='r15-bound-draft-155';
const BAILIAN_ORDINARY_CONFIRMED_SCOPE='r15-bound-draft-156';
const BAILIAN_QUICK_SCENE_ENTRY='r15-bound-draft-157';
const BAILIAN_ORDINARY_SCENE_ENTRY='r15-bound-draft-158';
const BAILIAN_QUICK_RETURN_PROVENANCE='r15-bound-draft-159';
const BAILIAN_ORDINARY_RETURN_PROVENANCE='r15-bound-draft-160';
const BAILIAN_QUICK_ARRIVAL_ORDER='r15-bound-draft-161';
const BAILIAN_ORDINARY_ARRIVAL_ORDER='r15-bound-draft-162';
const BAILIAN_QUICK_RESERVED_CHOICE='r15-bound-draft-163';
const BAILIAN_ORDINARY_RESERVED_CHOICE='r15-bound-draft-164';
const BAILIAN_QUICK_PRESERVED_EYE_TARGET='r15-bound-draft-165';
const BAILIAN_ORDINARY_PRESERVED_EYE_TARGET='r15-bound-draft-166';
const BAILIAN_QUICK_SCENE_BUDGET='r15-bound-draft-167';
const BAILIAN_ORDINARY_SCENE_BUDGET='r15-bound-draft-168';
const BAILIAN_QUICK_EYE_OPENING='r15-bound-draft-169';
const BAILIAN_ORDINARY_EYE_OPENING='r15-bound-draft-170';
const BAILIAN_QUICK_SCENE_PAUSE='r15-bound-draft-171';
const BAILIAN_ORDINARY_SCENE_PAUSE='r15-bound-draft-172';
const BAILIAN_QUICK_SCENE_STILLNESS='r15-bound-draft-173';
const BAILIAN_ORDINARY_SCENE_STILLNESS='r15-bound-draft-174';
const BAILIAN_QUICK_STAGE_DWELL='r15-bound-draft-175';
const BAILIAN_ORDINARY_STAGE_DWELL='r15-bound-draft-176';
const BAILIAN_QUICK_ARM_DWELL='r15-bound-draft-177';
const BAILIAN_ORDINARY_ARM_DWELL='r15-bound-draft-178';
const BAILIAN_QUICK_START_POSE='r15-bound-draft-179';
const BAILIAN_ORDINARY_START_POSE='r15-bound-draft-180';
const BAILIAN_QUICK_PROPOSAL_EXECUTION='r15-bound-draft-181';
const BAILIAN_ORDINARY_PROPOSAL_EXECUTION='r15-bound-draft-182';
const BAILIAN_QUICK_REACHED_DWELL='r15-bound-draft-183';
const BAILIAN_ORDINARY_REACHED_DWELL='r15-bound-draft-184';
const BAILIAN_QUICK_DASHENG_STAGE='r15-bound-draft-185';
const BAILIAN_ORDINARY_DASHENG_STAGE='r15-bound-draft-186';
const BAILIAN_QUICK_DASHENG_GAZE='r15-bound-draft-187';
const BAILIAN_ORDINARY_DASHENG_GAZE='r15-bound-draft-188';
const BAILIAN_QUICK_ORIGINAL_POSE='r15-bound-draft-189';
const BAILIAN_ORDINARY_ORIGINAL_POSE='r15-bound-draft-190';
const BAILIAN_QUICK_STAGE_CLOCK='r15-bound-draft-191';
const BAILIAN_ORDINARY_STAGE_CLOCK='r15-bound-draft-192';
const BAILIAN_QUICK_SCOPED_RETURN='r15-bound-draft-193';
const BAILIAN_ORDINARY_SCOPED_RETURN='r15-bound-draft-194';
const BAILIAN_QUICK_STAGE_ARRIVAL='r15-bound-draft-195';
const BAILIAN_ORDINARY_STAGE_ARRIVAL='r15-bound-draft-196';
const BAILIAN_QUICK_STAGE_RETURN_LANES='r15-bound-draft-197';
const BAILIAN_ORDINARY_STAGE_RETURN_LANES='r15-bound-draft-198';
const BAILIAN_QUICK_STAGE_SETTLE='r15-bound-draft-199';
const BAILIAN_ORDINARY_STAGE_SETTLE='r15-bound-draft-200';
const BAILIAN_QUICK_STAGE_PAUSE_BINDING='r15-bound-draft-201';
const BAILIAN_ORDINARY_STAGE_PAUSE_BINDING='r15-bound-draft-202';
const BAILIAN_QUICK_REOPENING_CLOCK='r15-bound-draft-203';
const BAILIAN_ORDINARY_REOPENING_CLOCK='r15-bound-draft-204';
const BAILIAN_QUICK_PHASE_CLOCKS='r15-bound-draft-205';
const BAILIAN_ORDINARY_PHASE_CLOCKS='r15-bound-draft-206';
const BAILIAN_QUICK_GAZE_READY_CLOCK='r15-bound-draft-207';
const BAILIAN_ORDINARY_GAZE_READY_CLOCK='r15-bound-draft-208';
const BAILIAN_QUICK_EXACT_STAGE_BOUNDARIES='r15-bound-draft-209';
const BAILIAN_ORDINARY_EXACT_STAGE_BOUNDARIES='r15-bound-draft-210';
const BAILIAN_QUICK_CALIBRATED_REVIEW='r15-bound-draft-211';
const BAILIAN_ORDINARY_CALIBRATED_REVIEW='r15-bound-draft-212';
const BAILIAN_QUICK_RETURN_PARTICIPANTS='r15-bound-draft-213';
const BAILIAN_ORDINARY_RETURN_PARTICIPANTS='r15-bound-draft-214';
const BAILIAN_QUICK_ARRIVAL_GROUPS='r15-bound-draft-215';
const BAILIAN_ORDINARY_ARRIVAL_GROUPS='r15-bound-draft-216';
const BAILIAN_QUICK_PAIRED_ARRIVAL='r15-bound-draft-217';
const BAILIAN_ORDINARY_PAIRED_ARRIVAL='r15-bound-draft-218';
const BAILIAN_QUICK_COMPLETION_SUBJECT='r15-bound-draft-223';
const BAILIAN_ORDINARY_COMPLETION_SUBJECT='r15-bound-draft-224';
const BAILIAN_QUICK_FACE_CLOCK='r15-bound-draft-225';
const BAILIAN_ORDINARY_FACE_CLOCK='r15-bound-draft-226';
const usesFaceClock=policy=>usesBailianSourceMotion(policy)||[BAILIAN_QUICK_FACE_CLOCK,BAILIAN_ORDINARY_FACE_CLOCK].includes(policy);
const usesCompletionSubject=policy=>usesFaceClock(policy)||[BAILIAN_QUICK_COMPLETION_SUBJECT,BAILIAN_ORDINARY_COMPLETION_SUBJECT].includes(policy);
const usesPairedArrival=policy=>usesCompletionSubject(policy)||[BAILIAN_QUICK_PAIRED_ARRIVAL,BAILIAN_ORDINARY_PAIRED_ARRIVAL].includes(policy);
const usesArrivalGroups=policy=>usesPairedArrival(policy)||[BAILIAN_QUICK_ARRIVAL_GROUPS,BAILIAN_ORDINARY_ARRIVAL_GROUPS].includes(policy);
const usesReturnParticipants=policy=>usesArrivalGroups(policy)||[BAILIAN_QUICK_RETURN_PARTICIPANTS,BAILIAN_ORDINARY_RETURN_PARTICIPANTS].includes(policy);
const usesCalibratedReview=policy=>usesReturnParticipants(policy)||[BAILIAN_QUICK_CALIBRATED_REVIEW,BAILIAN_ORDINARY_CALIBRATED_REVIEW].includes(policy);
const usesExactStageBoundaries=policy=>usesCalibratedReview(policy)||[BAILIAN_QUICK_EXACT_STAGE_BOUNDARIES,BAILIAN_ORDINARY_EXACT_STAGE_BOUNDARIES].includes(policy);
const usesGazeReadyClock=policy=>usesExactStageBoundaries(policy)||[BAILIAN_QUICK_GAZE_READY_CLOCK,BAILIAN_ORDINARY_GAZE_READY_CLOCK].includes(policy);
const usesPhaseClocks=policy=>usesGazeReadyClock(policy)||[BAILIAN_QUICK_PHASE_CLOCKS,BAILIAN_ORDINARY_PHASE_CLOCKS].includes(policy);
const usesReopeningClock=policy=>usesPhaseClocks(policy)||[BAILIAN_QUICK_REOPENING_CLOCK,BAILIAN_ORDINARY_REOPENING_CLOCK].includes(policy);
const usesStagePauseBinding=policy=>usesReopeningClock(policy)||[BAILIAN_QUICK_STAGE_PAUSE_BINDING,BAILIAN_ORDINARY_STAGE_PAUSE_BINDING].includes(policy);
const usesStageBlinkPause=policy=>usesStagePauseBinding(policy)||[BAILIAN_QUICK_STAGE_SETTLE,BAILIAN_ORDINARY_STAGE_SETTLE].includes(policy);
const usesStageReturnLanes=policy=>usesStageBlinkPause(policy)||[BAILIAN_QUICK_STAGE_RETURN_LANES,BAILIAN_ORDINARY_STAGE_RETURN_LANES].includes(policy);
const usesStageArrivalAliases=policy=>usesStageReturnLanes(policy)||[BAILIAN_QUICK_STAGE_ARRIVAL,BAILIAN_ORDINARY_STAGE_ARRIVAL].includes(policy);
const usesScopedStageReturn=policy=>usesStageArrivalAliases(policy)||[BAILIAN_QUICK_SCOPED_RETURN,BAILIAN_ORDINARY_SCOPED_RETURN].includes(policy);
const usesStageClock=policy=>usesScopedStageReturn(policy)||[BAILIAN_QUICK_STAGE_CLOCK,BAILIAN_ORDINARY_STAGE_CLOCK].includes(policy);
const usesOriginalPose=policy=>usesStageClock(policy)||[BAILIAN_QUICK_ORIGINAL_POSE,BAILIAN_ORDINARY_ORIGINAL_POSE].includes(policy);
const usesDashengGaze=policy=>usesOriginalPose(policy)||[BAILIAN_QUICK_DASHENG_GAZE,BAILIAN_ORDINARY_DASHENG_GAZE].includes(policy);
const usesDashengStage=policy=>usesDashengGaze(policy)||[BAILIAN_QUICK_DASHENG_STAGE,BAILIAN_ORDINARY_DASHENG_STAGE].includes(policy);
const usesReachedDwell=policy=>usesDashengStage(policy)||[BAILIAN_QUICK_REACHED_DWELL,BAILIAN_ORDINARY_REACHED_DWELL].includes(policy);
const usesProposalExecution=policy=>usesReachedDwell(policy)||[BAILIAN_QUICK_PROPOSAL_EXECUTION,BAILIAN_ORDINARY_PROPOSAL_EXECUTION].includes(policy);
const usesStartPoseReturn=policy=>usesProposalExecution(policy)||[BAILIAN_QUICK_START_POSE,BAILIAN_ORDINARY_START_POSE].includes(policy);
const usesArmDwell=policy=>usesStartPoseReturn(policy)||[BAILIAN_QUICK_ARM_DWELL,BAILIAN_ORDINARY_ARM_DWELL].includes(policy);
const usesStageDwell=policy=>usesArmDwell(policy)||[BAILIAN_QUICK_STAGE_DWELL,BAILIAN_ORDINARY_STAGE_DWELL].includes(policy);
const usesSceneStillness=policy=>usesStageDwell(policy)||[BAILIAN_QUICK_SCENE_STILLNESS,BAILIAN_ORDINARY_SCENE_STILLNESS].includes(policy);
const usesScenePause=policy=>usesSceneStillness(policy)||[BAILIAN_QUICK_SCENE_PAUSE,BAILIAN_ORDINARY_SCENE_PAUSE].includes(policy);
const usesEyeOpeningAlias=policy=>usesScenePause(policy)||[BAILIAN_QUICK_EYE_OPENING,BAILIAN_ORDINARY_EYE_OPENING].includes(policy);
const usesSceneBudget=policy=>usesEyeOpeningAlias(policy)||[BAILIAN_QUICK_SCENE_BUDGET,BAILIAN_ORDINARY_SCENE_BUDGET].includes(policy);
const usesPreservedEyeTarget=policy=>usesSceneBudget(policy)||[BAILIAN_QUICK_PRESERVED_EYE_TARGET,BAILIAN_ORDINARY_PRESERVED_EYE_TARGET].includes(policy);
const usesReservedChoice=policy=>usesPreservedEyeTarget(policy)||[BAILIAN_QUICK_RESERVED_CHOICE,BAILIAN_ORDINARY_RESERVED_CHOICE].includes(policy);
const usesArrivalOrder=policy=>usesReservedChoice(policy)||[BAILIAN_QUICK_ARRIVAL_ORDER,BAILIAN_ORDINARY_ARRIVAL_ORDER].includes(policy);
const usesReturnProvenance=policy=>usesArrivalOrder(policy)||[BAILIAN_QUICK_RETURN_PROVENANCE,BAILIAN_ORDINARY_RETURN_PROVENANCE].includes(policy);
const usesSceneEntry=policy=>usesReturnProvenance(policy)||[BAILIAN_QUICK_SCENE_ENTRY,BAILIAN_ORDINARY_SCENE_ENTRY].includes(policy);
const usesConfirmedScope=policy=>usesSceneEntry(policy)||[BAILIAN_QUICK_CONFIRMED_SCOPE,BAILIAN_ORDINARY_CONFIRMED_SCOPE].includes(policy);
const usesMeasuredStage=policy=>usesConfirmedScope(policy)||[BAILIAN_QUICK_MEASURED_STAGE,BAILIAN_ORDINARY_MEASURED_STAGE].includes(policy);
const usesQuickTypedScene=policy=>[BAILIAN_QUICK_TYPED_SCENE_POLICY,BAILIAN_QUICK_MEASURED_STAGE,BAILIAN_QUICK_CONFIRMED_SCOPE,
 BAILIAN_QUICK_SCENE_ENTRY,BAILIAN_QUICK_RETURN_PROVENANCE,BAILIAN_QUICK_ARRIVAL_ORDER,BAILIAN_QUICK_RESERVED_CHOICE,
 BAILIAN_QUICK_PRESERVED_EYE_TARGET,BAILIAN_QUICK_SCENE_BUDGET,BAILIAN_QUICK_EYE_OPENING,BAILIAN_QUICK_SCENE_PAUSE,
 BAILIAN_QUICK_SCENE_STILLNESS,BAILIAN_QUICK_STAGE_DWELL,BAILIAN_QUICK_ARM_DWELL,BAILIAN_QUICK_START_POSE,
 BAILIAN_QUICK_PROPOSAL_EXECUTION,BAILIAN_QUICK_REACHED_DWELL].includes(policy);
const usesQuickScene=policy=>policy===BAILIAN_QUICK_SCENE_POLICY||usesQuickTypedScene(policy);
const usesQuickSequence=policy=>policy===BAILIAN_QUICK_SEQUENCE_POLICY||usesQuickScene(policy);
const usesQuickRhythms=policy=>policy===BAILIAN_QUICK_RHYTHMS_POLICY||usesQuickSequence(policy);
const usesQuickFlex=policy=>policy===BAILIAN_QUICK_FLEX_POLICY||usesQuickRhythms(policy);
const usesDetachedOpening=policy=>usesQuickFlex(policy)||usesMeasuredStage(policy)||
 [BAILIAN_QUICK_DETACHED_POLICY,BAILIAN_ORDINARY_DETACHED_POLICY].includes(policy);
const usesHeadFront=policy=>usesDetachedOpening(policy)||[BAILIAN_QUICK_HEAD_FRONT_POLICY,BAILIAN_ORDINARY_HEAD_FRONT_POLICY].includes(policy);
const usesScalarEdit=policy=>usesHeadFront(policy)||[BAILIAN_QUICK_SCALAR_EDIT_POLICY,BAILIAN_ORDINARY_SCALAR_EDIT_POLICY].includes(policy);
const usesHoldReturn=policy=>usesScalarEdit(policy)||
 [BAILIAN_QUICK_HOLD_RETURN_POLICY,BAILIAN_ORDINARY_HOLD_RETURN_POLICY].includes(policy);
const usesLeanEditor=policy=>usesHoldReturn(policy)||
 [BAILIAN_QUICK_LEAN_EDIT_POLICY,BAILIAN_ORDINARY_LEAN_EDIT_POLICY].includes(policy);
const usesBoundEyeSlot=policy=>usesLeanEditor(policy)||
 [BAILIAN_QUICK_EYE_SLOT_POLICY,BAILIAN_ORDINARY_EYE_SLOT_POLICY].includes(policy);
const usesSingleEyeEdits=policy=>usesBoundEyeSlot(policy)||
 [BAILIAN_QUICK_SINGLE_EYE_EDIT_POLICY,BAILIAN_ORDINARY_SINGLE_EYE_EDIT_POLICY].includes(policy);
const usesArrivalDwell=policy=>usesSingleEyeEdits(policy)||
 [BAILIAN_QUICK_ARRIVAL_DWELL_POLICY,BAILIAN_ORDINARY_ARRIVAL_DWELL_POLICY].includes(policy);
const usesCompactEyeHold=policy=>usesArrivalDwell(policy)||
 [BAILIAN_QUICK_EYE_HOLD_POLICY,BAILIAN_ORDINARY_EYE_HOLD_POLICY].includes(policy);
const usesSharedFront=policy=>usesCompactEyeHold(policy)||
 [BAILIAN_QUICK_SHARED_FRONT_POLICY,BAILIAN_ORDINARY_SHARED_FRONT_POLICY].includes(policy);
const usesClauseOrder=policy=>usesSharedFront(policy)||
 [BAILIAN_QUICK_CLAUSE_ORDER_POLICY,BAILIAN_ORDINARY_CLAUSE_ORDER_POLICY].includes(policy);
const usesScopedReturnDwell=policy=>usesClauseOrder(policy)||
 [BAILIAN_QUICK_RETURN_DWELL_POLICY,BAILIAN_ORDINARY_RETURN_DWELL_POLICY].includes(policy);
const usesDirectEnding=policy=>[BAILIAN_QUICK_DIRECT_ENDING_POLICY,BAILIAN_ORDINARY_DIRECT_ENDING_POLICY,
 BAILIAN_ORDINARY_TERMINAL_DWELL_POLICY,BAILIAN_QUICK_HOLD_ALIAS_POLICY].includes(policy)||usesScopedReturnDwell(policy);
const usesQuickDirectDialogue=policy=>usesQuickTypedScene(policy)||[BAILIAN_QUICK_DIRECT_DIALOGUE_POLICY,BAILIAN_QUICK_DIRECT_ENDING_POLICY,
 BAILIAN_QUICK_HOLD_ALIAS_POLICY,BAILIAN_QUICK_RETURN_DWELL_POLICY,BAILIAN_QUICK_CLAUSE_ORDER_POLICY,BAILIAN_QUICK_SHARED_FRONT_POLICY,
 BAILIAN_QUICK_EYE_HOLD_POLICY,BAILIAN_QUICK_ARRIVAL_DWELL_POLICY,BAILIAN_QUICK_SINGLE_EYE_EDIT_POLICY,
 BAILIAN_QUICK_EYE_SLOT_POLICY,BAILIAN_QUICK_LEAN_EDIT_POLICY,BAILIAN_QUICK_HOLD_RETURN_POLICY,BAILIAN_QUICK_SCALAR_EDIT_POLICY,
 BAILIAN_QUICK_HEAD_FRONT_POLICY,BAILIAN_QUICK_DETACHED_POLICY,BAILIAN_QUICK_FLEX_POLICY,BAILIAN_QUICK_RHYTHMS_POLICY,
 BAILIAN_QUICK_SEQUENCE_POLICY,BAILIAN_QUICK_SCENE_POLICY,BAILIAN_QUICK_TYPED_SCENE_POLICY].includes(policy);
const usesBailianBlinkDwell=policy=>usesDirectEnding(policy)||usesQuickDirectDialogue(policy)||
 [BAILIAN_BLINK_DWELL_POLICY,BAILIAN_QUICK_BLINK_DWELL_POLICY].includes(policy);
const usesBailianTransferTiming=policy=>usesBailianBlinkDwell(policy)||
 [BAILIAN_TRANSFER_TIMING_POLICY,BAILIAN_QUICK_TRANSFER_TIMING_POLICY].includes(policy);
const usesBailianLocalCadence=policy=>usesBailianTransferTiming(policy)||
 [BAILIAN_LOCAL_CADENCE_POLICY,BAILIAN_QUICK_LOCAL_CADENCE_POLICY].includes(policy);
const usesBailianLocalTransferAliases=policy=>usesBailianLocalCadence(policy)||
 [BAILIAN_LOCAL_TRANSFER_ALIAS_POLICY,BAILIAN_QUICK_LOCAL_TRANSFER_ALIAS_POLICY].includes(policy);
const usesBailianLocalTransfer=policy=>usesBailianLocalTransferAliases(policy)||
 [BAILIAN_LOCAL_TRANSFER_POLICY,BAILIAN_QUICK_LOCAL_TRANSFER_POLICY].includes(policy);
const usesBailianArmReassignmentDirection=policy=>usesBailianLocalTransfer(policy)||
 [BAILIAN_ARM_DIRECTION_REASSIGN_POLICY,BAILIAN_QUICK_ARM_DIRECTION_REASSIGN_POLICY].includes(policy);
const usesBailianArmReassignment=policy=>usesBailianArmReassignmentDirection(policy)||[BAILIAN_ARM_REASSIGN_POLICY,BAILIAN_QUICK_ARM_REASSIGN_POLICY].includes(policy);
const usesBailianClarifiedCreate=policy=>usesBailianArmReassignment(policy)||[BAILIAN_CLARIFIED_CREATE_POLICY,BAILIAN_QUICK_CLARIFIED_CREATE_POLICY].includes(policy);
const usesBailianBlinkReassignment=policy=>usesBailianClarifiedCreate(policy)||[BAILIAN_DIALOGUE_EDIT_POLICY,BAILIAN_QUICK_DIALOGUE_EDIT_POLICY].includes(policy);
const usesBailianGazeHold=policy=>usesBailianBlinkReassignment(policy)||[BAILIAN_GAZE_HOLD_POLICY,BAILIAN_QUICK_GAZE_HOLD_POLICY].includes(policy);
const usesBailianSharedHold=policy=>usesBailianGazeHold(policy)||[BAILIAN_SHARED_HOLD_POLICY,BAILIAN_QUICK_SHARED_HOLD_POLICY].includes(policy);
const usesBailianStandbyHold=policy=>usesBailianSharedHold(policy)||[BAILIAN_STANDBY_HOLD_POLICY,BAILIAN_QUICK_STANDBY_HOLD_POLICY].includes(policy);
const usesBailianTypedReturn=policy=>usesBailianStandbyHold(policy)||[BAILIAN_STAGED_RETURN_POLICY,BAILIAN_QUICK_STAGED_RETURN_POLICY].includes(policy);
const usesBailianStages=policy=>usesBailianTypedReturn(policy)||[BAILIAN_STAGED_DRAFT_POLICY,BAILIAN_QUICK_STAGED_DRAFT_POLICY].includes(policy);
const usesBailianDraftEnvelope=policy=>usesBailianStages(policy)||[BAILIAN_QUICK_DRAFT_ENVELOPE_POLICY,BAILIAN_ORDINARY_DRAFT_ENVELOPE_POLICY].includes(policy);
const usesBailianTypedTarget=policy=>usesBailianDraftEnvelope(policy)||[BAILIAN_QUICK_TYPED_TARGET_POLICY,BAILIAN_ORDINARY_TYPED_TARGET_POLICY].includes(policy);
const usesBailianDirectionCheck=policy=>usesBailianTypedTarget(policy)||[BAILIAN_QUICK_DIRECTION_CHECK_POLICY,BAILIAN_ORDINARY_DIRECTION_CHECK_POLICY].includes(policy);
const usesBailianMotionProtocol=policy=>usesBailianDirectionCheck(policy)||[BAILIAN_QUICK_MOTION_PROTOCOL_POLICY,BAILIAN_ORDINARY_MOTION_PROTOCOL_POLICY].includes(policy);
const usesBailianMilestones=policy=>usesBailianMotionProtocol(policy)||[BAILIAN_QUICK_MILESTONES_POLICY,BAILIAN_ORDINARY_MILESTONES_POLICY].includes(policy);
const usesBailianActionRegistry=policy=>usesBailianMilestones(policy)||[BAILIAN_QUICK_ACTION_REGISTRY_POLICY,BAILIAN_ORDINARY_ACTION_REGISTRY_POLICY].includes(policy);
const usesBailianClockInput=policy=>usesBailianActionRegistry(policy)||[BAILIAN_QUICK_CLOCK_INPUT_POLICY,BAILIAN_ORDINARY_CLOCK_INPUT_POLICY].includes(policy);
const usesBailianEventTimeline=policy=>usesBailianClockInput(policy)||[BAILIAN_QUICK_EVENT_TIMELINE_POLICY,BAILIAN_ORDINARY_EVENT_TIMELINE_POLICY].includes(policy);
const usesBailianReturnForms=policy=>usesBailianEventTimeline(policy)||[BAILIAN_QUICK_RETURN_FORMS_POLICY,BAILIAN_ORDINARY_RETURN_FORMS_POLICY].includes(policy);
const usesBailianReturnEvents=policy=>usesBailianReturnForms(policy)||[BAILIAN_QUICK_RETURN_POLICY,BAILIAN_ORDINARY_RETURN_POLICY].includes(policy);
const usesBailianFields=policy=>usesBailianReturnEvents(policy)||[BAILIAN_QUICK_FIELDS_POLICY,BAILIAN_ORDINARY_FIELDS_POLICY].includes(policy);
const usesBailianSolver=policy=>usesBailianFields(policy)||[BAILIAN_QUICK_SOLVER_POLICY,BAILIAN_ORDINARY_SOLVER_POLICY].includes(policy);
const usesBailianSegments=policy=>usesBailianSolver(policy)||[BAILIAN_QUICK_SEGMENT_POLICY,BAILIAN_ORDINARY_SEGMENT_POLICY].includes(policy);
const usesBailianPreflight=policy=>usesBailianSegments(policy)||[BAILIAN_QUICK_CHECKED_POLICY,BAILIAN_ORDINARY_CHECKED_POLICY].includes(policy);
const usesBailianCreate=policy=>usesBailianPreflight(policy)||[BAILIAN_QUICK_CREATE_POLICY,BAILIAN_ORDINARY_CREATE_POLICY].includes(policy);
const usesQuickActionList=policy=>[BAILIAN_QUICK_ARM_DIRECTION_REASSIGN_POLICY,BAILIAN_QUICK_ARM_REASSIGN_POLICY,BAILIAN_QUICK_CLARIFIED_CREATE_POLICY,BAILIAN_QUICK_DIALOGUE_EDIT_POLICY,BAILIAN_QUICK_GAZE_HOLD_POLICY,BAILIAN_QUICK_SHARED_HOLD_POLICY,BAILIAN_QUICK_STANDBY_HOLD_POLICY,BAILIAN_QUICK_STAGED_RETURN_POLICY,QUICK_ACTION_LIST_POLICY,BAILIAN_QUICK_CREATE_POLICY,BAILIAN_QUICK_CHECKED_POLICY,BAILIAN_QUICK_SEGMENT_POLICY,BAILIAN_QUICK_SOLVER_POLICY,BAILIAN_QUICK_FIELDS_POLICY,BAILIAN_QUICK_RETURN_POLICY,BAILIAN_QUICK_RETURN_FORMS_POLICY,BAILIAN_QUICK_EVENT_TIMELINE_POLICY,BAILIAN_QUICK_CLOCK_INPUT_POLICY,BAILIAN_QUICK_ACTION_REGISTRY_POLICY,BAILIAN_QUICK_MILESTONES_POLICY,BAILIAN_QUICK_MOTION_PROTOCOL_POLICY,BAILIAN_QUICK_DIRECTION_CHECK_POLICY,BAILIAN_QUICK_TYPED_TARGET_POLICY,BAILIAN_QUICK_DRAFT_ENVELOPE_POLICY,BAILIAN_QUICK_STAGED_DRAFT_POLICY].includes(policy);
const usesWrappedMove=policy=>policy===QUICK_MOVE_SHAPES_POLICY||usesQuickActionList(policy);
const usesImplicitMove=policy=>usesCompactReturn(policy)||[QUICK_FIRST_PASS_POLICY,LINKED_QUICK_POLICY,END_SCOPE_QUICK_POLICY,REOPENED_HOLD_QUICK_POLICY,CODEX_LINKED_QUICK,CODEX_CLOCK_QUICK,CODEX_LID_QUICK,CODEX_STAGE_QUICK,CODEX_PLAYBACK_QUICK,CODEX_HOLD_QUICK,CODEX_REACH_QUICK,CODEX_SOURCE_QUICK,CODEX_SOURCE_AXES_QUICK].includes(policy)||usesWrappedMove(policy);
const usesCompactCreation=policy=>policy===QUICK_COMPACT_POLICY||usesImplicitMove(policy);
const usesQuickPublication=policy=>policy===QUICK_PUBLICATION_POLICY||usesCompactCreation(policy);
const usesMotionPacing=policy=>usesCodexLidApproach(policy)||usesBailianStages(policy)||[MOTION_PACING_POLICY,ORDINARY_PACING_POLICY,LINKED_ORDINARY_POLICY,END_SCOPE_ORDINARY_POLICY,REOPENED_HOLD_ORDINARY_POLICY,CODEX_LINKED_ORDINARY,CODEX_CLOCK_ORDINARY,BAILIAN_ORDINARY_CREATE_POLICY,BAILIAN_ORDINARY_CHECKED_POLICY,BAILIAN_ORDINARY_SEGMENT_POLICY,BAILIAN_ORDINARY_SOLVER_POLICY,BAILIAN_ORDINARY_FIELDS_POLICY,BAILIAN_ORDINARY_RETURN_POLICY,BAILIAN_ORDINARY_RETURN_FORMS_POLICY,BAILIAN_ORDINARY_EVENT_TIMELINE_POLICY,BAILIAN_ORDINARY_CLOCK_INPUT_POLICY,BAILIAN_ORDINARY_ACTION_REGISTRY_POLICY,BAILIAN_ORDINARY_MILESTONES_POLICY,BAILIAN_ORDINARY_MOTION_PROTOCOL_POLICY,BAILIAN_ORDINARY_DIRECTION_CHECK_POLICY,BAILIAN_ORDINARY_TYPED_TARGET_POLICY,BAILIAN_ORDINARY_DRAFT_ENVELOPE_POLICY].includes(policy)||usesQuickPublication(policy);
function select({programPublication,provider,generationMode,compactReturn=false,compactTiming=false,singleMove=false}){
 if(!programPublication)return POLICY;
 if(provider==='bailian')return generationMode==='ordinary'?BAILIAN_ARRIVAL_ORDINARY:BAILIAN_SOURCE_AXES_QUICK;
 if(provider==='codex'){
  if(generationMode==='ordinary')return CODEX_SOURCE_AXES_ORDINARY;
  if(compactReturn){
   if(compactTiming)return singleMove?CODEX_SINGLE_MOVE_QUICK:CODEX_COMPACT_TIMING_QUICK;
   return CODEX_COMPACT_RETURN_QUICK;
  }
  return CODEX_SOURCE_AXES_QUICK;
 }
 return generationMode==='ordinary'?ORDINARY_PACING_POLICY:QUICK_FIRST_PASS_POLICY;
}
const usesCreateEvents=policy=>policy===CREATE_EVENTS_POLICY||usesMotionPacing(policy);
const usesFastCreate=policy=>policy===FAST_CREATE_POLICY||usesCreateEvents(policy);
const usesEventHandoff=policy=>policy===EVENT_HANDOFF_POLICY||usesFastCreate(policy);
const usesTypedCreate=policy=>policy===TYPED_CREATE_POLICY||usesEventHandoff(policy);
const usesFirstBuild=policy=>policy===FIRST_BUILD_POLICY||usesTypedCreate(policy);
const usesDirectEdits=policy=>policy===DIRECT_EDITS_POLICY||usesFirstBuild(policy);
const usesLinkedPreservation=policy=>policy===LINKED_PRESERVATION_POLICY||usesDirectEdits(policy);
const usesEyeHoldEdits=policy=>policy===EYE_HOLD_EDIT_POLICY||usesLinkedPreservation(policy);
const usesRequirementParts=policy=>policy===REQUIREMENT_PARTS_POLICY||usesEyeHoldEdits(policy);
const usesArrivalHolds=policy=>policy===ARRIVAL_HOLD_POLICY||usesRequirementParts(policy);
const usesRequirementRevisions=policy=>policy===REQUIREMENT_REVISION_POLICY||usesArrivalHolds(policy);
const usesEyeReturnSpeed=policy=>policy===EYE_RETURN_SPEED_POLICY||usesRequirementRevisions(policy);
const usesEyeMeasureSlot=policy=>policy===EYE_MEASURE_SLOT_POLICY||usesEyeReturnSpeed(policy);
const usesEyeFollow=policy=>policy===EYE_FOLLOW_POLICY||usesEyeMeasureSlot(policy);
const usesEditSpeed=policy=>policy===EDIT_SPEED_POLICY||usesEyeFollow(policy);
const usesEyeTail=policy=>policy===EYE_TAIL_POLICY||usesEditSpeed(policy);
const usesSemanticReflow=policy=>policy===SEMANTIC_REFLOW_POLICY||usesEyeTail(policy);
const usesScopedMotionEdits=policy=>policy===SCOPED_MOTION_POLICY||usesSemanticReflow(policy);
const usesScopedEyeEdits=policy=>policy===LOCAL_EYE_EDIT_POLICY||usesScopedMotionEdits(policy);
const usesBilateralGeometry=policy=>policy===POLICY||usesScopedEyeEdits(policy);
const usesEyeExpressions=policy=>policy===EYE_EXPRESSION_POLICY||usesBilateralGeometry(policy);
const usesNearHead=policy=>policy===NEAR_HEAD_POLICY||usesEyeExpressions(policy);
const usesPoseTimeline=policy=>policy==='r15-bound-draft-31'||usesNearHead(policy);
const usesLocalRepairs=policy=>policy==='r15-bound-draft-30'||usesPoseTimeline(policy);
const usesContinuousMotion=policy=>policy==='r15-bound-draft-29'||usesLocalRepairs(policy);
const usesEditedEnding=policy=>policy==='r15-bound-draft-28'||usesContinuousMotion(policy);
const usesAngularProvenance=policy=>policy==='r15-bound-draft-27'||usesEditedEnding(policy);
const usesDefaultEnding=policy=>policy==='r15-bound-draft-26'||usesAngularProvenance(policy);
const usesTargetClamping=policy=>policy==='r15-bound-draft-25'||usesDefaultEnding(policy);
const usesFinishEvents=policy=>policy==='r15-bound-draft-24'||usesTargetClamping(policy);
const usesUnifiedCadence=policy=>policy==='r15-bound-draft-23'||usesFinishEvents(policy);
const usesCycleCadence=policy=>policy==='r15-bound-draft-22'||usesUnifiedCadence(policy);
const usesCyclePhases=policy=>policy==='r15-bound-draft-21'||usesCycleCadence(policy);
const usesPausedLift=policy=>policy==='r15-bound-draft-20'||usesCyclePhases(policy);
const usesStaticTrackStarts=policy=>policy==='r15-bound-draft-19'||usesPausedLift(policy);
const usesPlaybackWindow=policy=>policy===PLAYBACK_POLICY||usesStaticTrackStarts(policy);
const usesReplacementBindings=policy=>policy===REPLACEMENT_POLICY||usesPlaybackWindow(policy);
const usesVisibleMotion=policy=>policy===VISIBLE_MOTION_POLICY||usesReplacementBindings(policy);
const usesSharedTimeline=policy=>policy===SHARED_TIMELINE_POLICY||usesVisibleMotion(policy);
const usesRoundTripEdits=policy=>policy===ROUND_TRIP_POLICY||usesSharedTimeline(policy);
const usesActionShapes=policy=>policy===ACTION_SHAPE_POLICY||usesRoundTripEdits(policy);
const usesCompactEyeDraft=policy=>policy===COMPACT_EYE_POLICY||usesActionShapes(policy);
const usesEyeEditDelta=policy=>policy===EYE_DELTA_POLICY||usesCompactEyeDraft(policy);
const usesTimedEyeEdits=policy=>policy===TIMED_EYE_POLICY||usesEyeEditDelta(policy);
const usesMeasuredEdits=policy=>policy===MEASURED_EDIT_POLICY||usesTimedEyeEdits(policy);
const usesEventBindings=policy=>policy===EVENT_BINDING_POLICY||usesMeasuredEdits(policy);
const usesSelectedParent=policy=>policy===SELECTED_PARENT_POLICY||usesEventBindings(policy);
const usesParentTransaction=policy=>policy===TRANSACTION_POLICY||usesSelectedParent(policy);
const usesJointProtocol=policy=>[JOINT_POLICY,TIMELINE_POLICY,GROUP_POLICY,EYE_POLICY].includes(policy)||usesParentTransaction(policy);
const usesEyeScope=policy=>policy===EYE_POLICY||usesParentTransaction(policy);
const usesGroupOrigin=policy=>policy===GROUP_POLICY||usesEyeScope(policy);
const usesTimeline=policy=>policy===TIMELINE_POLICY||usesGroupOrigin(policy);
const supports=policy=>policy===PREVIOUS_POLICY||usesJointProtocol(policy);
const isObject=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);

function submittedDraft(raw,policy){
 if(!usesBailianDraftEnvelope(policy)||raw?.action!=='design'||!isObject(raw.plan)||
    raw.plan.operation!=='create'||raw.operation!==undefined&&raw.operation!==raw.plan.operation||
    Object.keys(raw).some(k=>!['action','operation','task_relation','plan','intent'].includes(k))||
    !Array.isArray(raw.intent?.requirements)||!raw.intent.requirements.length||
    ![raw.plan.tasks,raw.plan.eyes].some(rows=>Array.isArray(rows)&&rows.length))return raw;
 const {operation,...draft}=raw;
 return {...draft,action:'draft'};
}

function localDraft(raw,policy,parent,log=[],text){
 if(!parent||!usesBailianArmReassignmentDirection(policy))return raw;
 const adapted=require('./r15-bailian-dialogue.cjs').bindBlinkEdit(raw,parent.r12Plan.eyes,log);
 return usesBailianLocalTransfer(policy)?require('./r15-bailian-local-edits.cjs').normalize(adapted,parent,log,{
  acceptUnchangedBlinkAlias:usesBailianLocalTransferAliases(policy),preserveSwitchedCadence:usesBailianLocalCadence(policy),
  preserveArmTiming:usesBailianTransferTiming(policy),relativeProtection:usesQuickDirectDialogue(policy)||usesScopedReturnDwell(policy),
  holdPredicateAlias:policy===BAILIAN_QUICK_HOLD_ALIAS_POLICY||usesScopedReturnDwell(policy),
  compactEyeHold:usesCompactEyeHold(policy),compactEyeCount:usesArrivalDwell(policy),singleEyeEdits:usesSingleEyeEdits(policy),
  compactGaze:usesBoundEyeSlot(policy),compactAmplitude:usesScalarEdit(policy),multipleAmplitudes:usesHeadFront(policy),
  unchangedGazeEchoes:usesQuickTypedScene(policy)||usesMeasuredStage(policy),unchangedNeutralGaze:usesConfirmedScope(policy),
  preservedEyeTarget:usesPreservedEyeTarget(policy),text}):adapted;
}

function entryDraft(raw,policy,parent,text){
 return submittedDraft(localDraft(raw,policy,parent,[],text),policy);
}

function bind(raw,operation,parent,normalization,policy=POLICY,text,clarified=null,{preciseStageDwell=false,completedMotion=false,stagedTracks=false,stagedPhases=false,eventDwellPolicy=null,arrivalRelations=[]}={}){
 if(!['create','modify'].includes(operation))P.fail('POLICY','动作草稿缺少程序确认的操作');
 if(operation==='modify'&&!parent)P.fail('PARENT','当前没有可修改的成功版本，请确认目标版本');
 if(operation==='modify')raw=localDraft(raw,policy,parent,normalization,text);
 if(operation==='create'&&usesBailianStages(policy)&&require('./r15-bailian-staged-draft.cjs').hasStages(raw))
  return require('./r15-bailian-staged-draft.cjs').expand(raw,normalization,clarified?.original?.text??text,{
   typedReturn:usesBailianTypedReturn(policy),configuredReturnHold:usesBailianStandbyHold(policy),
   coalesceSharedHold:usesBailianSharedHold(policy),neutralGazeHold:usesBailianGazeHold(policy),
   armDirections:usesBailianLocalCadence(policy),coalesceFinalGaze:usesBailianLocalCadence(policy),
   blinkTerminalDwell:usesBailianBlinkDwell(policy),
   terminalDwellAlias:usesQuickDirectDialogue(policy)||usesMeasuredStage(policy)||[BAILIAN_ORDINARY_TERMINAL_DWELL_POLICY,
    BAILIAN_ORDINARY_RETURN_DWELL_POLICY,BAILIAN_ORDINARY_CLAUSE_ORDER_POLICY,BAILIAN_ORDINARY_SHARED_FRONT_POLICY,
    BAILIAN_ORDINARY_EYE_HOLD_POLICY,BAILIAN_ORDINARY_ARRIVAL_DWELL_POLICY,BAILIAN_ORDINARY_SINGLE_EYE_EDIT_POLICY,
    BAILIAN_ORDINARY_EYE_SLOT_POLICY,BAILIAN_ORDINARY_LEAN_EDIT_POLICY,BAILIAN_ORDINARY_HOLD_RETURN_POLICY,
    BAILIAN_ORDINARY_SCALAR_EDIT_POLICY,BAILIAN_ORDINARY_HEAD_FRONT_POLICY,BAILIAN_ORDINARY_DETACHED_POLICY].includes(policy),
   arrivalDwell:usesArrivalDwell(policy),broadStandby:usesBoundEyeSlot(policy),
   gazeClauseDwell:usesScalarEdit(policy),headFrontReturn:usesHeadFront(policy),quickFlex:usesQuickFlex(policy)||usesMeasuredStage(policy),
   rhythms:usesQuickRhythms(policy)||usesMeasuredStage(policy),sequence:usesQuickSequence(policy)||usesMeasuredStage(policy),
   scene:usesQuickScene(policy)||usesMeasuredStage(policy),typedScene:usesQuickTypedScene(policy)||usesMeasuredStage(policy),
   measuredStage:usesMeasuredStage(policy),sceneEntry:usesSceneEntry(policy),returnProvenance:usesReturnProvenance(policy),
   arrivalOrder:usesArrivalOrder(policy),reservedChoice:usesReservedChoice(policy),sceneBudget:usesSceneBudget(policy),
   eyeOpeningAlias:usesEyeOpeningAlias(policy),scenePause:usesScenePause(policy),sceneStillness:usesSceneStillness(policy),
   actionDwell:usesStageDwell(policy),armDwell:usesArmDwell(policy),startPoseReturn:usesStartPoseReturn(policy),
   proposalExecution:usesProposalExecution(policy),reachedDwell:usesReachedDwell(policy),dashengStage:usesDashengStage(policy),dashengGaze:usesDashengGaze(policy),
   originalPose:usesOriginalPose(policy),stageClock:usesStageClock(policy),scopedStageReturn:usesScopedStageReturn(policy),arrivalAliases:usesStageArrivalAliases(policy),stageReturnLanes:usesStageReturnLanes(policy),stageBlinkPause:usesStageBlinkPause(policy),stagePauseBinding:usesStagePauseBinding(policy),reopeningClock:usesReopeningClock(policy),phaseClocks:usesPhaseClocks(policy),gazeReadyClock:usesGazeReadyClock(policy),exactStageBoundaries:usesExactStageBoundaries(policy),returnParticipants:usesReturnParticipants(policy),arrivalGroups:usesArrivalGroups(policy),pairedArrival:usesPairedArrival(policy),completionSubject:usesCompletionSubject(policy),faceClock:usesFaceClock(policy),
   scopedReturnDwell:usesScopedReturnDwell(policy),clauseOrder:usesClauseOrder(policy),explicitFront:usesSharedFront(policy),
   frontReturn:usesDirectEnding(policy),sourceMotion:usesSourceMotion(policy),separateTimedHold:preciseStageDwell,completedMotion,stagedTracks,stagedPhases,clarified,eventDwellPolicy,arrivalRelations});
 const submitted=submittedDraft(raw,policy);
 if(submitted!==raw){
  normalization.push({rule:'bailian-complete-design-envelope-1',field:'action',before:raw.action,after:submitted.action,semantic_change:false});
  raw=submitted;
 }
 const plan=raw?.action==='draft'?raw.plan:raw;
 if(!isObject(plan))P.fail('FORMAT','动作草稿需要一个plan对象',{path:'plan',expected:'object'});
 if(Object.hasOwn(plan,'operation')){
  if(plan.operation!==operation)P.fail('OPERATION','已确认的操作与草稿冲突',{
   path:'plan.operation',actual:plan.operation,expected:operation,
   allowed_fix:'Keep the confirmed operation and its matching plan fields. Preserve the selected parent on modify.'
  });
  return raw;
 }
 if(raw.action!=='draft')P.fail('FORMAT','动作草稿缺少操作外层',{path:'action',expected:'draft'});
 // The source-bound conversation has already made this decision. Shape and
 // contents still go through the same strict transaction and curve checks.
 const candidate=structuredClone(raw);
 candidate.plan.operation=operation;
 normalization.push({rule:policy,field:'plan.operation',before:'absent',after:operation,
  source:'confirmed_conversation_operation',semantic_change:false});
 return candidate;
}

function describe(operation,eventPolicy,policy=null,arrivalPolicy=null,{dasheng293=false}={}){
 const properties=P.schema({eventPolicy,actionShapes:usesActionShapes(policy),arrivalPolicy,nearHead:usesNearHead(policy),eyeExpressions:usesEyeExpressions(policy),dasheng293}).properties;
 const requirement=properties.intent_contract.properties.requirements.items;
 const requirements=Provenance.modelSchema(requirement,{keepQuotes:true});
 requirements.required=requirements.required.filter(k=>k!=='id');
 delete requirements.properties.parent_version_id;
 if(usesParentTransaction(policy))requirements.required=requirements.required.filter(k=>k!=='parts');
 if(usesSelectedParent(policy))requirements.properties.origin.enum=requirements.properties.origin.enum.filter(o=>o!=='inherited');
 requirements.properties.predicate.enum=requirements.properties.predicate.enum.filter(p=>p!=='starts_at_event');
 const keys=operation==='modify'?['edits']:['tasks','eyes','end','end_scope'];
 const plan=Object.fromEntries(keys.map(k=>[k,Provenance.modelSchema(properties[k],{keepQuotes:true})]));
 const description={operation,requirements,plan,...(usesActionShapes(policy)?require('./r15-action-shapes.cjs').describe(
  {defaultCycleDuration:usesUnifiedCadence(policy),nearHead:usesNearHead(policy),eyeExpressions:usesEyeExpressions(policy)}):{})};
 if(usesRequirementParts(policy))description.parts_policy=
  'Omit parts for whole-body preservation, whole-eye preservation, or a group duration. For a particular movement or partial preservation specify the actual parts.';
 if(usesJointProtocol(policy)&&operation==='create')description.task_requirements={
  move:['name','part','tool','pose'],
  round_trip_move:['name','part','tool','pose','round_trip','cycles'],
  oscillate:['name','part','tool','pose','excursion','cycles'],
  centered_oscillate:['name','part','tool','excursion','round_trip','cycles',...(usesUnifiedCadence(policy)?[]:['duration_s'])],
  ...(dasheng293?{nod:['name','part','tool','cycles']}:{}),
  region:['name','part','tool','region'],
  continue:['name','part','tool','continues','start','duration_s']
 };
 return description;
}

function example(operation='create',policy=null){
 if(supports(policy)&&operation==='modify')return {action:'draft',intent:{requirements:[
  {predicate:'preserve_body',origin:'user_explicit',parts:['left_arm','right_arm','head']},
  {predicate:'blink_count',origin:'user_explicit',parts:['right_eye'],value:1,unit:'count'},
  {predicate:'open',origin:'user_explicit',parts:['left_eye']}
 ]},plan:{edits:[{kind:'replace_eyes',target:{all:true},eyes:[{kind:'blink',side:'right',cycles:1,at:{at_s:0}}]}]}};
 if(operation==='create'&&usesCompactEyeDraft(policy))return {action:'draft',intent:{requirements:[
  {origin:'user_explicit',predicate:'direction',parts:['head'],direction:'left'},
  {origin:'user_explicit',predicate:'starts_at',parts:['right_eye']},
  {origin:'user_explicit',predicate:'eye_direction',parts:['right_eye'],direction:'right'},
  {origin:'user_explicit',predicate:'open',parts:['left_eye']}
 ]},plan:{tasks:[{name:'look_left',part:'head',tool:'move',pose:{yaw:-.2}}],
  eyes:[{kind:'gaze',side:'right',direction:'right',at:{task:'look_left',event:'arrival'}}],end:usesDefaultEnding(policy)?'standby':'hold'}};
 return {action:'draft',intent:{requirements:[
  {origin:'user_explicit',predicate:'moving_duration',parts:['head'],tasks:['tilt']},
  {origin:'user_explicit',predicate:'final_state',parts:['head'],state:'hold'}
 ]},plan:{...(supports(policy)?{}:{operation:'create'}),tasks:[{name:'tilt',part:'head',tool:'move',pose:{roll:.12},duration_s:2}],eyes:[],end:'hold'}};
}

function directionRepairs(candidate,details,options,Tools){
 const tasks=candidate?.plan?.tasks;
 if((candidate?.plan?.operation??options.conversationOperation)!=='create'||!Array.isArray(tasks))return null;
 const p1=usesActionShapes(options.draftInterfacePolicy),failedPaths=details?.diagnostics||[];
 const requirements=Array.isArray(candidate.intent?.requirements)?candidate.intent.requirements:[];
 const requested=new Set(failedPaths.map(d=>{
  const index=d.path?.match(/^(?:plan\.)?tasks\.(\d+)\.pose(?:\.|$)/)?.[1];
  if(index===undefined||!d.task_name)return index;
  const matches=tasks.map((t,i)=>[t,i]).filter(([t])=>t?.name===d.task_name&&t.part===d.part);
  return matches.length===1?matches[0][1]:undefined;
 }).filter(i=>i!==undefined));
 const tool_calls=[];
 for(const i of requested){
  const t=tasks[i],target=typeof t?.pose==='string'?t.pose:t?.pose?.direction;
  let direction=target;
  if(p1&&t?.name){
   const declared=[...new Set(requirements.filter(r=>['direction','moves'].includes(r?.predicate)&&
    Array.isArray(r.parts)&&r.parts.includes(t.part)&&(r.tasks===undefined||Array.isArray(r.tasks))&&
    (!r.tasks?.length?tasks.filter(n=>n?.part===t.part&&n.tool==='move').length===1:r.tasks.includes(t.name))&&
    Object.hasOwn(ME.PHYSICAL,r.direction)).map(r=>r.direction))];
   if(declared.length>1||target&&declared.length&&target!==declared[0])continue;
   direction=declared[0]||target;
  }
  if(t?.tool!=='move'||!['left_arm','right_arm'].includes(t.part)||!Object.hasOwn(ME.PHYSICAL,direction))continue;
  const args={part:t.part,direction};
  const context={interpretationBinding:options.interpretationBinding};
  // An unprepared draft has no trusted later entering state. Only the
  // unique failing task at the initial instant can be bound here.
  if(p1){
   if(!require('./r15-action-shapes.cjs').directions.includes(direction))continue;
   if(t.start?.after||t.start?.event||(t.start?.at_s??0)!==0||(t.start?.offset_s??0)!==0||
      tasks.filter(n=>n?.name===t.name).length!==1)continue;
   const G=require('./runtime-v04/generated.cjs');
   args.task=t.name;
   context.start={q:{...G.standby},source:{kind:'configured_compiler_initial_state',
    task_name:t.name,draft_sha256:V.hash(candidate),time_s:0}};
  }
  const result=p1?Tools.geometry(args,context):Tools.run('geometry',args,context);
  tool_calls.push({name:'geometry',arguments:args,result,task_name:t.name,field:`plan.tasks.${i}.pose`,
   allowed_action:'Use one candidate pose only as a starting proposal. Preserve the direction, event and user timing. The full draft must be compiled and measured from actual entering states.'});
 }
 if(tool_calls.length)return{status:'ENDPOINTS_FOR_INTERFACE_REPAIR',origin:'program_repair_assistance',
  proposed_raw_sha256:V.hash(candidate),stage:'geometric_endpoints_only',published:false,tool_calls};
 return null;
}

function failureKey(error){
 if(error.code!=='R15_FORMAT')return null;
 const paths=error.details?.diagnostics?.map(d=>d.to_path||d.path).filter(Boolean)||[];
 const normalized=[...new Set(paths)].sort();
 if(!normalized.length||!normalized.some(path=>/^(?:plan\.)?tasks\.\d+\.pose$/.test(path)))return null;
 return V.hash(['draft-interface',normalized]);
}

module.exports={entryDraft,usesBailianLocalTransfer,usesBailianArmReassignmentDirection,usesBailianArmReassignment,usesBailianClarifiedCreate,usesBailianBlinkReassignment,POLICY,usesBilateralGeometry,usesEyeExpressions,usesNearHead,usesPoseTimeline,usesLocalRepairs,usesContinuousMotion,usesEditedEnding,usesAngularProvenance,usesDefaultEnding,usesTargetClamping,usesFinishEvents,usesUnifiedCadence,usesCycleCadence,usesCyclePhases,usesPausedLift,usesStaticTrackStarts,usesPlaybackWindow,usesReplacementBindings,ROUND_TRIP_POLICY,SHARED_TIMELINE_POLICY,PREVIOUS_POLICY,JOINT_POLICY,TIMELINE_POLICY,GROUP_POLICY,EYE_POLICY,TRANSACTION_POLICY,SELECTED_PARENT_POLICY,EVENT_BINDING_POLICY,MEASURED_EDIT_POLICY,TIMED_EYE_POLICY,EYE_DELTA_POLICY,COMPACT_EYE_POLICY,ACTION_SHAPE_POLICY,usesVisibleMotion,usesSharedTimeline,usesActionShapes,usesRoundTripEdits,usesCompactEyeDraft,usesEyeEditDelta,usesTimedEyeEdits,usesMeasuredEdits,usesEventBindings,usesSelectedParent,usesParentTransaction,usesJointProtocol,usesTimeline,usesGroupOrigin,usesEyeScope,supports,bind,describe,example,directionRepairs,failureKey};
Object.assign(module.exports,{LOCAL_EYE_EDIT_POLICY,SCOPED_MOTION_POLICY,SEMANTIC_REFLOW_POLICY,EYE_TAIL_POLICY,usesEyeTail,EDIT_SPEED_POLICY,usesEditSpeed,
 usesCodexLinkedCreate,usesCodexCommonClock,usesCodexLidApproach,usesCodexStageScope,usesCodexPlaybackEnding,usesCodexHoldWindow,usesCodexDirectedReach,usesSourceMotion,usesSourceAxisBindings,usesCompactReturn,usesCompactTiming,usesSingleMove,usesSourceArrivalOrder,
 EYE_FOLLOW_POLICY,usesEyeFollow,EYE_MEASURE_SLOT_POLICY,usesEyeMeasureSlot,EYE_RETURN_SPEED_POLICY,usesEyeReturnSpeed,
 REQUIREMENT_REVISION_POLICY,usesRequirementRevisions,ARRIVAL_HOLD_POLICY,usesArrivalHolds,REQUIREMENT_PARTS_POLICY,usesRequirementParts,
 EYE_HOLD_EDIT_POLICY,usesEyeHoldEdits,
 LINKED_PRESERVATION_POLICY,usesLinkedPreservation,
 select,BAILIAN_QUICK_CREATE_POLICY,BAILIAN_ORDINARY_CREATE_POLICY,usesBailianCreate,
 BAILIAN_QUICK_CHECKED_POLICY,BAILIAN_ORDINARY_CHECKED_POLICY,usesBailianPreflight,
 BAILIAN_QUICK_SEGMENT_POLICY,BAILIAN_ORDINARY_SEGMENT_POLICY,usesBailianSegments,
 BAILIAN_QUICK_SOLVER_POLICY,BAILIAN_ORDINARY_SOLVER_POLICY,usesBailianSolver,
 BAILIAN_QUICK_FIELDS_POLICY,BAILIAN_ORDINARY_FIELDS_POLICY,usesBailianFields,
 BAILIAN_QUICK_RETURN_POLICY,BAILIAN_ORDINARY_RETURN_POLICY,usesBailianReturnEvents,
 BAILIAN_QUICK_RETURN_FORMS_POLICY,BAILIAN_ORDINARY_RETURN_FORMS_POLICY,usesBailianReturnForms,
 BAILIAN_QUICK_EVENT_TIMELINE_POLICY,BAILIAN_ORDINARY_EVENT_TIMELINE_POLICY,usesBailianEventTimeline,
 BAILIAN_QUICK_CLOCK_INPUT_POLICY,BAILIAN_ORDINARY_CLOCK_INPUT_POLICY,usesBailianClockInput,
 BAILIAN_QUICK_ACTION_REGISTRY_POLICY,BAILIAN_ORDINARY_ACTION_REGISTRY_POLICY,usesBailianActionRegistry,
 BAILIAN_QUICK_MILESTONES_POLICY,BAILIAN_ORDINARY_MILESTONES_POLICY,usesBailianMilestones,
 BAILIAN_QUICK_MOTION_PROTOCOL_POLICY,BAILIAN_ORDINARY_MOTION_PROTOCOL_POLICY,usesBailianMotionProtocol,
 BAILIAN_QUICK_DIRECTION_CHECK_POLICY,BAILIAN_ORDINARY_DIRECTION_CHECK_POLICY,usesBailianDirectionCheck,
 BAILIAN_QUICK_TYPED_TARGET_POLICY,BAILIAN_ORDINARY_TYPED_TARGET_POLICY,usesBailianTypedTarget,
 BAILIAN_QUICK_DRAFT_ENVELOPE_POLICY,BAILIAN_ORDINARY_DRAFT_ENVELOPE_POLICY,usesBailianDraftEnvelope,submittedDraft,
 BAILIAN_STAGED_DRAFT_POLICY,BAILIAN_QUICK_STAGED_DRAFT_POLICY,usesBailianStages,
 BAILIAN_STAGED_RETURN_POLICY,BAILIAN_QUICK_STAGED_RETURN_POLICY,
 QUICK_ACTION_LIST_POLICY,usesQuickActionList,QUICK_MOVE_SHAPES_POLICY,usesWrappedMove,QUICK_FIRST_PASS_POLICY,usesImplicitMove,usesCompactCreation,QUICK_COMPACT_POLICY,ORDINARY_PACING_POLICY,QUICK_PUBLICATION_POLICY,usesQuickPublication,MOTION_PACING_POLICY,usesMotionPacing,usesCreateEvents,CREATE_EVENTS_POLICY,usesFastCreate,FAST_CREATE_POLICY,usesEventHandoff,EVENT_HANDOFF_POLICY,usesTypedCreate,TYPED_CREATE_POLICY,usesFirstBuild,FIRST_BUILD_POLICY,DIRECT_EDITS_POLICY,usesDirectEdits,
 usesScopedEyeEdits,usesScopedMotionEdits,usesSemanticReflow,usesBailianLocalCadence,usesBailianBlinkDwell,usesQuickDirectDialogue,
 usesScopedReturnDwell,usesCompactEyeCount:usesArrivalDwell,usesSingleEyeEdits,usesBoundEyeSlot,usesLeanEditor,usesHoldReturn,usesScalarEdit,usesDetachedOpening,usesQuickFlex,usesQuickRhythms,usesQuickSequence,usesQuickScene,usesQuickTypedScene,usesMeasuredStage,usesConfirmedScope,usesSceneEntry,usesReturnProvenance,usesArrivalOrder,usesReservedChoice,usesSceneBudget,usesEyeOpeningAlias,usesScenePause,usesStartPoseReturn,usesProposalExecution,usesDashengStage,usesDashengGaze,usesOriginalPose,usesStageClock,usesScopedStageReturn,usesStageReturnLanes,usesStagePauseBinding,usesPhaseClocks,usesExactStageBoundaries,usesCalibratedReview,usesLinkedStarts,usesEndScope,usesCompletionSubject,usesReopenedHold});
