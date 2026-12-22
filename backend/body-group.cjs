'use strict';
// Version dispatch: v1 bytes are preserved verbatim, including original derivation identity.
const v1=require('./body-group-v1.cjs');
module.exports={...v1,compile:(seed,options={})=>options.style_configuration?require('./body-group-v2.cjs').compile(seed,options):v1.compile(seed,options),verify:(design,spec)=>design.schema==='body-group-generation-ir-1'?require('./body-group-request-ir.cjs').verify(design,spec):design.schema==='body-group-generation-2'?require('./body-group-v2.cjs').verify(design,spec):v1.verify(design,spec)};
