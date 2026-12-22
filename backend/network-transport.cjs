'use strict';
// Connection-only records: never persist headers, payloads, response bodies or keys.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),https=require('node:https');
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
function clean(value,secrets=[]){let s=String(value??'');for(const k of secrets)if(k)s=s.split(k).join('[REDACTED]');return s.replace(/\bBearer\s+\S+/gi,'Bearer [REDACTED]').replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g,'[REDACTED_KEY]').replace(/(https?:\/\/)[^\s/@]+@/gi,'$1[REDACTED_AUTH]@').replace(/([?&](?:token|key|password|secret|api_key)=)[^\s&#]*/gi,'$1[REDACTED]').replace(/[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s]+/g,'<USER_HOME>').slice(0,1000);}
function errorSummary(e,secrets=[],depth=0,seen=new Set()){
 if(!e||depth>3||seen.has(e))return null;seen.add(e);const out={};
 for(const k of ['name','code','errno','syscall','address','port','hostname','message'])if(e[k]!==undefined)out[k]=typeof e[k]==='number'?e[k]:clean(e[k],secrets);
 if(e.cause)out.cause=errorSummary(e.cause,secrets,depth+1,seen);
 if(Array.isArray(e.errors))out.errors=e.errors.slice(0,8).map(x=>errorSummary(x,secrets,depth+1,seen));return out;
}
function safeURL(value){try{const u=new URL(value);return{protocol:u.protocol,hostname:u.hostname,port:Number(u.port||(u.protocol==='https:'?443:80)),path:u.pathname,credentials_present:!!(u.username||u.password),query_present:!!u.search};}catch{return{invalid:true,value_hidden:true};}}
function noProxyMatch(host,port,list){return String(list||'').split(',').some(item=>{item=item.trim().toLowerCase();if(item==='*')return true;const target=host.toLowerCase(),[h,p]=item.split(':');if(p&&String(port)!==p)return false;return h&&(h===target||h.startsWith('*.')&&target.endsWith(h.slice(1))||h.startsWith('.')&&target.endsWith(h));});}
function proxySnapshot(url,env=process.env,execArgv=process.execArgv){
 const variables={};for(const k of ['HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','http_proxy','https_proxy','all_proxy'])variables[k]={set:!!env[k],...(env[k]?{value:safeURL(env[k])}:{})};
 const enabled=env.NODE_USE_ENV_PROXY==='1'||execArgv.includes('--use-env-proxy')||/(?:^|\s)--use-env-proxy(?:\s|$)/.test(env.NODE_OPTIONS||'');
 const target=safeURL(url),raw=env.https_proxy||env.HTTPS_PROXY,excluded=noProxyMatch(target.hostname||'',target.port,env.no_proxy||env.NO_PROXY);
 return{variables,no_proxy:{set:!!(env.no_proxy||env.NO_PROXY),value:clean(env.no_proxy||env.NO_PROXY||'')},node_env_proxy_enabled:enabled,
  application_path:enabled&&raw&&!excluded?'node_builtin_env_proxy':'native_socket_OS_routing_not_observable',effective_proxy:enabled&&raw&&!excluded?safeURL(raw):null,
  all_proxy_note:'Native https env proxy uses HTTPS_PROXY/https_proxy; ALL_PROXY alone is not a supported HTTP proxy configuration.',
  no_proxy_match:excluded,os_tun_is_not_http_proxy:true};
}
function runtimeSnapshot(url,secrets=[]){let skip=false;const options=process.execArgv.map(x=>{if(skip){skip=false;return'[EVAL CONTENT NOT RECORDED]';}if(['-e','--eval','-p','--print'].includes(x))skip=true;return /^(?:--eval|--print)=/.test(x)?x.split('=')[0]+'=[CONTENT HIDDEN]':clean(x,secrets);});return{node_version:process.version,exec_path:process.execPath,executable_sha256:hash(fs.readFileSync(process.execPath)),exec_argv:options,
 node_options_set:!!process.env.NODE_OPTIONS,node_options:clean(process.env.NODE_OPTIONS||'',secrets),node_use_env_proxy:process.env.NODE_USE_ENV_PROXY||null,
 extra_ca_certs_set:!!process.env.NODE_EXTRA_CA_CERTS,tls_verification:'required',inherited_tls_disable:process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0',
 electron_version:process.versions.electron||null,proxy:proxySnapshot(url),execution_environment:{codex_sandbox_network_disabled:process.env.CODEX_SANDBOX_NETWORK_DISABLED||null,offline_test:process.env.MIGO_OFFLINE_TEST==='1',
 interpretation:'Environment declaration only; syscall evidence and authorized terminal comparison are required for attribution.'}};}
function trace(url,{purpose='model',secrets=[],runtime=true}={}){const at=Date.now();return{schema:'network-connection-1',id:crypto.randomUUID(),purpose,started_at:new Date(at).toISOString(),destination:safeURL(url),runtime:runtime?runtimeSnapshot(url,secrets):null,events:[],http_status:null,error:null,elapsed_ms:0,_at:at,_secrets:secrets};}
function event(d,name,details={}){if(d.events.length<64)d.events.push({name,elapsed_ms:Date.now()-d._at,...details});}
function socketEvents(socket,d,{reused=false}={}){
 const proxy=!!d.runtime?.proxy?.effective_proxy;
 event(d,'socket',{connecting:!!socket.connecting,proxied:proxy,reused});
 if(reused)event(d,'reused_connection',{tls_authorized:socket.authorized===true,encrypted:socket.encrypted===true,tls_protocol:socket.getProtocol?.()||null,scope:'Observed reused socket state; no new DNS/TCP/TLS handshake is claimed'});
 const handlers={lookup:(e,address,family,host)=>event(d,'lookup',{hostname:clean(host,d._secrets),address:clean(address,d._secrets),family,error:errorSummary(e,d._secrets)}),
 connect:()=>event(d,'connect',{address:socket.remoteAddress||null,port:socket.remotePort||null,scope:proxy?'proxy socket; destination TCP not independently observable':'application socket; OS/TUN route not asserted'}),
 secureConnect:()=>event(d,'secureConnect',{authorized:socket.authorized===true,authorization_error:clean(socket.authorizationError||'',d._secrets),address:socket.remoteAddress||null,port:socket.remotePort||null,scope:proxy?'TLS event supplied by runtime; proxy internals may not emit destination lookup/connect':'destination TLS'}),
 error:e=>event(d,'socket_error',{error:errorSummary(e,d._secrets)})};
 for(const[k,v]of Object.entries(handlers))socket.on(k,v);
 let closed=false;return()=>{if(closed)return;closed=true;for(const[k,v]of Object.entries(handlers))socket.removeListener(k,v);};
}
function verifiedResponse(record,status=200){const response=record?.events?.find(e=>e.name==='response'&&e.http_status===status&&e.tls_authorized===true),fresh=record?.events?.some(e=>e.name==='secureConnect'&&e.authorized===true);return{pass:!!(record&&!record.error&&record.destination?.protocol==='https:'&&record.http_status===status&&record.runtime?.tls_verification==='required'&&record.runtime.inherited_tls_disable===false&&response&&!record.events.some(e=>e.name==='secureConnect'&&e.authorized!==true)),tls_basis:fresh?'observed_fresh_handshake_and_verified_response':'observed_verified_response_socket',fresh_handshake_observed:!!fresh,reused_socket_observed:!!record?.events?.some(e=>e.name==='socket'&&e.reused===true),note:'A verified response socket does not imply a new handshake occurred for this request.'};}
function finishTrace(d,error){d.elapsed_ms=Date.now()-d._at;if(error)d.error=errorSummary(error,d._secrets);const {_at,_secrets,...safe}=d;return safe;}
function save(record,dir){try{fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,record.id+'.json');fs.writeFileSync(file,JSON.stringify(record,null,2)+'\n',{flag:'wx'});return{id:record.id,file};}catch(e){return{id:record.id,saved:false,error:errorSummary(e)};}}
async function request(url,{method='GET',headers={},body=null,timeoutMs=5000,signalCheck=()=>{},purpose='diagnostic',secrets=[],maxBytes=300000,requestFactory=https.request}={}){
 const d=trace(url,{purpose,secrets});let req,timer,cancel,endpointLookup,releaseSocket=()=>{};
 return new Promise((resolve,reject)=>{
  let settled=false;function done(e,result){if(settled)return;settled=true;clearTimeout(timer);clearInterval(cancel);endpointLookup?.dispose();releaseSocket();const connection=finishTrace(d,e);if(e){e.connection_record=connection;reject(e);}else resolve({...result,connection_record:connection});}
  try{
   signalCheck();const DNS=require('./endpoint-dns.cjs'),target=new URL(url),dnsOptions={};if(DNS.nativeScope(url,d.runtime.proxy)){endpointLookup=DNS.createLookup(target.hostname,{signalCheck,timeoutMs:Math.min(6000,timeoutMs),observer:row=>event(d,'endpoint_dns',row)});Object.assign(dnsOptions,{lookup:endpointLookup,family:4,servername:target.hostname});d.dns_policy=DNS.POLICY;}req=requestFactory(url,{method,headers,rejectUnauthorized:true,...dnsOptions},res=>{
    if(settled){res.resume?.();return;}d.http_status=res.statusCode||null;event(d,'response',{http_status:d.http_status,tls_authorized:res.socket?.authorized===true,encrypted:res.socket?.encrypted===true,tls_protocol:res.socket?.getProtocol?.()||null,address:res.socket?.remoteAddress||null,port:res.socket?.remotePort||null});let size=0;const chunks=[];
    res.on('data',c=>{if(settled)return;size+=c.length;if(size>maxBytes){const e=Object.assign(Error('响应长度超过允许值'),{code:'MODEL_RESPONSE_SIZE'});req.destroy(e);done(e);}else chunks.push(c);});
    res.on('end',()=>done(null,{status:res.statusCode,text:Buffer.concat(chunks).toString('utf8')}));res.on('error',e=>done(e));res.on('aborted',()=>done(Object.assign(Error('HTTPS response aborted'),{code:'ECONNRESET'})));
   });
   req.on('socket',s=>{if(settled)return;releaseSocket();releaseSocket=socketEvents(s,d,{reused:req.reusedSocket===true});});req.on('error',e=>done(e));
   timer=setTimeout(()=>req.destroy(Object.assign(Error('HTTPS request timed out'),{code:'TIMEOUT',syscall:'request'})),timeoutMs);
   cancel=setInterval(()=>{try{signalCheck();}catch(e){req.destroy(e);}},25);
   if(body!==null)req.end(body);else req.end();
  }catch(e){done(e);}
 });
}
function permissionError(e,depth=0,seen=new Set()){if(!e||depth>4||seen.has(e))return false;seen.add(e);return ['EACCES','EPERM'].includes(e.code)||permissionError(e.cause,depth+1,seen)||(Array.isArray(e.errors)&&e.errors.slice(0,8).some(x=>permissionError(x,depth+1,seen)));}
function modelNetworkAllowed(env=process.env){if(env.MIGO_OFFLINE_TEST==='1')throw Object.assign(Error('离线测试禁止模型网络传输；请注入固定transport/模型回复。'),{code:'MODEL_OFFLINE'});if(env.CODEX_SANDBOX_NETWORK_DISABLED==='1')throw Object.assign(Error('当前执行环境声明禁止网络；未发起模型传输。'),{code:'ENV_NETWORK_DISABLED'});}
module.exports={clean,errorSummary,safeURL,proxySnapshot,runtimeSnapshot,trace,event,socketEvents,verifiedResponse,finishTrace,save,request,hash,permissionError,modelNetworkAllowed};
