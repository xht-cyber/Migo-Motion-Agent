'use strict';
// Query the configured default DNS servers directly, preserving the URL/SNI.
// This does not replace DNS servers, modify the OS resolver or use cached IPs.
const dns=require('node:dns'),net=require('node:net'),crypto=require('node:crypto');
const POLICY='bailian-default-resolve4-1';
const error=(code,message)=>Object.assign(Error(message),{code,syscall:'resolve4'});
function hostAllowed(host){return typeof host==='string'&&/^[a-z0-9][a-z0-9.-]*\.maas\.aliyuncs\.com$/i.test(host);}
function public4(ip){if(net.isIP(ip)!==4)return false;const[a,b]=ip.split('.').map(Number);return a!==0&&a!==10&&a!==127&&a<224&&!(a===169&&b===254)&&!(a===192&&b===168)&&!(a===172&&b>=16&&b<=31)&&!(a===100&&b>=64&&b<=127);}
function nativeScope(url,proxy){try{const u=new URL(url);return u.protocol==='https:'&&hostAllowed(u.hostname)&&!proxy?.effective_proxy;}catch{return false;}}
function validateAnswers(host,answers){if(!hostAllowed(host))throw error('BAILIAN_DNS_HOST','仅允许解析已配置的百炼HTTPS域名');if(!Array.isArray(answers)||!answers.length||answers.length>8)throw error('BAILIAN_DNS_ANSWERS','百炼域名未返回1至8个IPv4地址');const addresses=[...new Set(answers.map(x=>typeof x==='string'?x:x?.address))];if(addresses.some(ip=>!public4(ip)))throw error('BAILIAN_DNS_ADDRESS','百炼DNS返回了非公网IPv4地址');return addresses;}
function resolve4(host,{timeoutMs=6000,signalCheck=()=>{},observer=()=>{},resolverFactory=null,fixture=false,signal=null}={}){
 if(!hostAllowed(host))return Promise.reject(error('BAILIAN_DNS_HOST','仅允许解析已配置的百炼HTTPS域名'));
 if(fixture){if(process.env.MIGO_OFFLINE_TEST!=='1'||typeof resolverFactory!=='function')return Promise.reject(error('BAILIAN_DNS_FIXTURE','替身仅允许在明确离线测试中使用'));}
 else{require('./step01-online-budget.cjs').executionAllowed(true);if(resolverFactory)throw error('BAILIAN_DNS_FIXTURE','生产解析不接受替身解析器');}
 return new Promise((resolve,reject)=>{const resolver=resolverFactory?resolverFactory():new dns.Resolver();let finished=false,timer,poll;const aborted=()=>finish(Object.assign(Error('DNS解析已取消'),{code:'CANCELLED'}));
  function finish(e,value){if(finished)return;finished=true;clearTimeout(timer);clearInterval(poll);signal?.removeEventListener('abort',aborted);if(e)try{resolver.cancel();}catch{}e?reject(e):resolve(value);}
  try{signalCheck();if(signal?.aborted){aborted();return;}signal?.addEventListener('abort',aborted,{once:true});observer({stage:'query',hostname:host,policy:POLICY});timer=setTimeout(()=>finish(error('BAILIAN_DNS_TIMEOUT','百炼默认DNS查询超时；未切换DNS服务器')),timeoutMs);poll=setInterval(()=>{try{signalCheck();}catch(e){finish(e);}},25);
   resolver.resolve4(host,{ttl:true},(e,answers)=>{if(finished)return;if(e){finish(e);return;}try{signalCheck();const addresses=validateAnswers(host,answers),value={policy:POLICY,hostname:host,addresses,answer_ttl_s:answers.map(x=>typeof x==='object'?x.ttl:null),resolved_at:new Date().toISOString(),default_server_set_sha256:crypto.createHash('sha256').update(JSON.stringify(resolver.getServers())).digest('hex')};observer({stage:'answer',...value});finish(null,value);}catch(e){finish(e);}});
  }catch(e){finish(e);}
 });
}
function createLookup(host,{resolve=resolve4,signalCheck=()=>{},observer=()=>{},timeoutMs=6000}={}){const abort=new AbortController();let pending;
 const lookup=(actual,options,callback)=>{if(typeof options==='function'){callback=options;options={};}options=typeof options==='number'?{family:options}:options||{};if(actual!==host){callback(error('BAILIAN_DNS_HOST','DNS lookup域名与原HTTPS目标不一致'));return;}if(options.family===6){callback(error('BAILIAN_DNS_FAMILY','百炼临时直连当前使用IPv4'));return;}
  pending||=Promise.resolve().then(()=>resolve(host,{signalCheck,observer,timeoutMs,signal:abort.signal}));pending.then(value=>{if(options.all)callback(null,value.addresses.map(address=>({address,family:4})));else callback(null,value.addresses[0],4);},callback);
 };
 lookup.dispose=()=>abort.abort();return lookup;
}
module.exports={POLICY,hostAllowed,public4,nativeScope,validateAnswers,resolve4,createLookup};
