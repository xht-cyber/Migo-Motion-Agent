'use strict';
// Operation hint only. Model create/edit contracts perform semantic interpretation.
// No catalog, asset vocabulary, delegated-design parser or legacy bridge imports.
function decide(input,{messages=[],mode='auto',selected=null}={}){const cancel=/^(?:请)?(?:取消|停止|终止)(?:当前|正在运行的|这个)?任务[。！! ]*$/.test(input.trim()),explain=['dialogue','explain'].includes(mode),hasParent=messages.some(m=>!m.task_cancelled&&!['error','cancelled'].includes(m.status)&&['PASS','PASS_WITH_WARNINGS'].includes(m.result?.status)),primary=cancel?'cancel':explain?'explain':hasParent?'revise':'new';return{schema:'r15-turn-hint-1',input,primary,new_request:primary==='new',needs_target:false,target:{ids:[],run_id:selected||null},actions:[{kind:primary,text:input}],ambiguity:null,mode,source:'context-only-hint; designer owns create/modify semantics'};}
module.exports={decide};
