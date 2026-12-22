'use strict';
// Validator for the draft-07 keyword subset used by the bundled schema.
// Source/catalog/timing/ownership constraints are checked separately.
function errors(value,schema,root=schema,where='$'){
 if(schema.$ref){const target=schema.$ref.split('/').slice(1).reduce((o,k)=>o?.[k.replace(/~1/g,'/').replace(/~0/g,'~')],root);if(!target)throw Error('Invalid schema reference '+schema.$ref);return errors(value,target,root,where);}
 const out=[],bad=message=>out.push({path:where,message}),types=Array.isArray(schema.type)?schema.type:schema.type?[schema.type]:[];
 const is=t=>t==='null'?value===null:t==='array'?Array.isArray(value):t==='object'?value!==null&&typeof value==='object'&&!Array.isArray(value):t==='integer'?Number.isSafeInteger(value):t==='number'?typeof value==='number'&&Number.isFinite(value):typeof value===t;
 if(types.length&&!types.some(is)){bad('类型应为'+types.join('/'));return out;}
 if(Object.hasOwn(schema,'const')&&value!==schema.const)bad('必须为'+JSON.stringify(schema.const));
 if(schema.enum&&!schema.enum.includes(value))bad('不在允许值中');
 if(schema.oneOf){const branches=schema.oneOf.map(s=>errors(value,s,root,where));if(branches.filter(x=>x.length===0).length!==1){bad('必须且只能符合一个字段结构');out.push(...branches.reduce((a,b)=>a.length<=b.length?a:b));}}
 if(typeof value==='number'){if(!Number.isFinite(value))bad('必须为有限数');if(schema.minimum!==undefined&&value<schema.minimum)bad('小于'+schema.minimum);if(schema.maximum!==undefined&&value>schema.maximum)bad('大于'+schema.maximum);if(schema.exclusiveMinimum!==undefined&&value<=schema.exclusiveMinimum)bad('必须大于'+schema.exclusiveMinimum);}
 if(typeof value==='string'){if(schema.minLength!==undefined&&[...value].length<schema.minLength)bad('文本过短');if(schema.maxLength!==undefined&&[...value].length>schema.maxLength)bad('文本过长');if(schema.pattern&&!new RegExp(schema.pattern,'u').test(value))bad('文本格式不合法');}
 if(Array.isArray(value)){if(schema.minItems!==undefined&&value.length<schema.minItems)bad('数组项目不足');if(schema.maxItems!==undefined&&value.length>schema.maxItems)bad('数组项目过多');if(schema.uniqueItems&&new Set(value.map(x=>JSON.stringify(x))).size!==value.length)bad('数组项目重复');if(schema.items)value.forEach((x,i)=>out.push(...errors(x,schema.items,root,where+'['+i+']')));}
 if(value!==null&&typeof value==='object'&&!Array.isArray(value)&&schema.properties){for(const k of schema.required||[])if(!Object.hasOwn(value,k))bad('缺少字段'+k);for(const [k,v]of Object.entries(value)){if(!Object.hasOwn(schema.properties,k)){if(schema.additionalProperties===false)bad('未知字段'+k);}else out.push(...errors(v,schema.properties[k],root,where+'.'+k));}}
 return out;
}
module.exports={errors};
