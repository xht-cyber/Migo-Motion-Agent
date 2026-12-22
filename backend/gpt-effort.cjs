'use strict';

const modes=Object.freeze(['auto','low','medium']);
function resolve(mode,planner){
 if(mode==='low'||mode==='medium')return mode;
 const speed=planner?.create_latency_profile;
 const quickDesign=planner?.role==='designer'&&speed?.policy===require('./r15-open-expression.cjs').POLICY&&['expression','short'].includes(speed.kind);
 return quickDesign?'low':'medium';
}

module.exports={modes,resolve};
