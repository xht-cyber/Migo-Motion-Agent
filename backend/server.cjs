'use strict';
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const agent=require('./agent.cjs'),{settings,redact}=require('./model.cjs');
const ROOT=__dirname,results=path.join(ROOT,'results'),publicDir=path.join(ROOT,'public');
function createServer({parse=agent.parse,generate=null,outputRoot=results,onShutdown=()=>{}}={}){
 const results=outputRoot;
 generate=generate||(p=>agent.generate(p,{outputRoot}));
 const sessions=new Map();let busy=false;
 return http.createServer(async(req,res)=>{
  const port=req.socket.localPort,host=req.headers.host;
  const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",'Referrer-Policy':'no-referrer'};
  const send=(status,obj)=>{res.writeHead(status,{...headers,'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(obj));};
  if(!['127.0.0.1:'+port,'localhost:'+port].includes(host))return send(403,{message:'仅支持本机访问。'});
  let url;try{url=new URL(req.url,'http://'+host);}catch{return send(400,{message:'地址无效'});}
  try{
   if(req.method==='GET'&&url.pathname==='/api/info')return send(200,{app:'migo-motion-agent',version:agent.VERSION,build_id:agent.BUILD_ID,model:settings().model,provider:'阿里云百炼',catalog:agent.catalog,defaults:agent.defaults});
   if(req.method==='GET'&&url.pathname==='/api/history'){
    const rows=fs.existsSync(results)?fs.readdirSync(results).filter(n=>/^N_[\d]+_[a-f0-9]+$/.test(n)).sort().reverse().slice(0,50).flatMap(n=>{try{const r=JSON.parse(fs.readFileSync(path.join(results,n,'agent-record.json'),'utf8'));let status=r.status,deliverable=false;if(['PASS','PASS_WITH_WARNINGS'].includes(status)){try{require('./artifact-store.cjs').inspect(results,n);deliverable=true;}catch{status='REJECTED';}}return[{id:n,input:r.input,status,duration_s:r.actual_duration_s,created_at:r.created_at,deliverable}];}catch{return[];}}):[];
    return send(200,rows);
   }
   if(req.method==='GET'&&url.pathname.startsWith('/files/')){
    const parts=url.pathname.split('/');if(parts.length!==4||!/^N_[\d]+_[a-f0-9]+$/.test(parts[2]))return send(404,{message:'文件不存在'});
    const [id,file]=parts.slice(2);const allowed=[id+'.motion3.json',id+'.spec.json',id+'.plan.json',id+'.check.json',id+'.connections.json','tool-result.json','agent-record.json','last-run.json','preview.json','repair-record.json','revision-record.json'];
    if(!allowed.includes(file)){const item=require('./artifact-store.cjs').inspect(results,id);if(item.record.artifact_kind!=='eye-composition-1'||!item.record.generated_files.includes(file))return send(404,{message:'文件不存在'});}
    const bytes=require('./artifact-store.cjs').download(results,id,file);
    res.writeHead(200,{...headers,'Content-Type':file.endsWith('.zip')?'application/zip':'application/json; charset=utf-8',...(url.searchParams.has('download')?{'Content-Disposition':'attachment; filename="'+file+'"'}:{})});return res.end(bytes);
   }
   if(req.method==='GET'&&['/','/app.js','/style.css'].includes(url.pathname)){
    const name=url.pathname==='/'?'index.html':url.pathname.slice(1),type=name.endsWith('.html')?'text/html':name.endsWith('.js')?'text/javascript':'text/css';
    res.writeHead(200,{...headers,'Content-Type':type+'; charset=utf-8'});return fs.createReadStream(path.join(publicDir,name)).pipe(res);
   }
   if(req.method!=='POST'||!['/api/parse','/api/generate','/api/run','/api/shutdown'].includes(url.pathname))return send(404,{message:'接口不存在'});
   if(req.headers.origin&&req.headers.origin!=='http://'+host)return send(403,{message:'不支持跨站请求'});
   if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return send(415,{message:'需要JSON请求'});
   if(busy)return send(409,{message:'当前任务尚在处理，请稍候再试。'});
   let chunks=[],size=0;for await(const c of req){size+=c.length;if(size>12000)return send(413,{message:'输入过长'});chunks.push(c);}
   let body;try{body=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{return send(400,{message:'请求JSON格式无效'});}
   if(url.pathname==='/api/shutdown'){send(200,{message:'Agent服务已关闭，临时直连将自动撤销。'});setImmediate(onShutdown);return;}
   busy=true;
   try{
    if(url.pathname==='/api/generate'){
     const stored=sessions.get(body.token);if(!stored||stored.expires<Date.now())return send(400,{message:'解析结果已过期，请重新解析。'});
     if(stored.result)return send(200,stored.result);
     const result=generate(stored.parsed);stored.result=result;return send(200,result);
    }
    const parsed=await parse(body.text);
    const token=crypto.randomBytes(24).toString('hex');
    for(const[k,v]of sessions)if(v.expires<Date.now())sessions.delete(k);
    if(sessions.size>=100)sessions.delete(sessions.keys().next().value);
    const stored={parsed,expires:Date.now()+30*60*1000};sessions.set(token,stored);
    if(url.pathname==='/api/run'&&parsed.decision==='ready'){stored.result=generate(parsed);return send(200,{parsed,token,result:stored.result});}
    return send(200,{parsed,token});
   }finally{busy=false;}
  }catch(e){send(400,{status:'ERROR',code:e.code||'REQUEST_FAILED',message:redact(e.message)});}
 });
}
module.exports={createServer};
if(require.main===module){const port=Number(process.env.MIGO_AGENT_PORT||settings().port||8766);const server=createServer({onShutdown:()=>server.close()});server.requestTimeout=90000;server.listen(port,'127.0.0.1',()=>{fs.writeFileSync(path.join(ROOT,'.server.json'),JSON.stringify({pid:process.pid,port,app:'migo-motion-agent'}));console.log('Migo动作Agent：http://127.0.0.1:'+port);});server.on('error',e=>{console.error(e.code==='EADDRINUSE'?'端口已占用，请使用启动脚本打开现有页面或更换设置中的端口。':'服务启动失败：'+e.code);process.exitCode=1;});}
