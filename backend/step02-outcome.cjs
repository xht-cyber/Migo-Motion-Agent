'use strict';
// Only known candidate errors are independent-case failures. Trust/infrastructure
// faults always terminate a batch, including native Electron and ledger failures.
function candidateFailure(e){return /^(REQUIREMENT_CONSTRAINT|DURATION_MISMATCH|CHANNEL_CONFLICT|TRAJECTORY_MODEL_FORMAT|TRAJECTORY_MODEL_DECISION|TRAJECTORY_SOURCE_SELECTION|ENTRY_STATE_MISMATCH|TARGET_RANGE|TARGET_SCOPE|STAGE_TOO_SHORT|TRAJECTORY_DESIGN_DYNAMICS|HOLD_REQUIRED|PRIMITIVE_TIMING)$/.test(e?.code||'');}
module.exports={candidateFailure};
