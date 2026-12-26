const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const config=require('./config');
const {Store,atomic,read}=require('./store');
const {Controller}=require('./controller');
const identity=require('../extension-identity.json');
const {configureBridge}=require(path.join(config.core,'extensionBridge'));
const ORIGIN=`chrome-extension://${identity.id}`;

function credentials(root){
  const file=path.join(root,'engine-access.json');
  let data=read(file,null);
  if(!data){data={token:crypto.randomBytes(32).toString('hex')};atomic(file,data);}
  return data;
}
function sameToken(a,b){const left=Buffer.from(a || ''),right=Buffer.from(b || '');return left.length===right.length && crypto.timingSafeEqual(left,right);}
async function jsonBody(req){
  let size=0,chunks=[];
  for await(const chunk of req){size+=chunk.length;if(size>12*1024*1024)throw Error('요청 크기를 초과했습니다.');chunks.push(chunk);}
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}
async function start({root=config.root,port=config.port}={}){
  const store=new Store(root),access=credentials(root);
  const bridge=configureBridge(root,port),controller=new Controller(store,bridge);
  const original=bridge.handle.bind(bridge);
  const reply=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
  bridge.on('progress',(id,message)=>{
    const j=store.data.jobs.findLast(j=>j.form.accountId===id && ['generating','publishing'].includes(j.status));
    if(j)store.event(j.id,message);
  });
  bridge.handle=async(req,res)=>{
    const host=req.headers.host;
    if(host!==`127.0.0.1:${bridge.port}` && host!==`localhost:${bridge.port}`)return reply(res,403,{error:'허용되지 않은 호스트입니다.'});
    const origin=req.headers.origin;
    if(origin && origin!==ORIGIN)return reply(res,403,{error:'BlogAuto Next 확장에서만 연결할 수 있습니다.'});
    if(origin){res.setHeader('Access-Control-Allow-Origin',ORIGIN);res.setHeader('Vary','Origin');}
    if(req.method==='OPTIONS'){res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');res.setHeader('Access-Control-Allow-Methods','POST, GET, OPTIONS');res.writeHead(204);return res.end();}
    if(req.url==='/health')return reply(res,200,{app:'blogauto-next',version:config.version});
    if(req.url.startsWith('/ui/')){
      if(!sameToken(req.headers.authorization,`Bearer ${access.token}`))return reply(res,401,{error:'실행 도우미 연결을 다시 시도하세요.'});
      if(req.url==='/ui/extension-build' && req.method==='GET'){
        const build=read(path.join(config.extension,'build-id.json'),null);
        return reply(res,200,{result:{id:build?.id || null,active:controller.scheduler.anyBusy()}});
      }
      if(req.url.startsWith('/ui/changes?') && req.method==='GET'){
        const since=Number(new URL(req.url,'http://localhost').searchParams.get('since'));
        if(!Number.isSafeInteger(since) || since<0)return reply(res,400,{error:'변경 기준이 올바르지 않습니다.'});
        if(store.revision>since)return reply(res,200,{result:{revision:store.revision,changed:true}});
        let settled=false,unsubscribe=()=>{};
        const finish=changed=>{if(settled)return;settled=true;clearTimeout(timer);unsubscribe();res.off('close',closed);if(!res.destroyed)reply(res,200,{result:{revision:store.revision,changed}});};
        const closed=()=>{settled=true;clearTimeout(timer);unsubscribe();};
        const timer=setTimeout(()=>finish(false),20000);
        unsubscribe=store.subscribe(()=>finish(true));res.on('close',closed);
        if(store.revision>since)finish(true);
        return;
      }
      if(req.url==='/ui/rpc' && req.method==='POST'){
        try{const {action,args}=await jsonBody(req);return reply(res,200,{result:await controller.run(action,args)});}
        catch(e){return reply(res,400,{error:e.message});}
      }
      if(req.url.startsWith('/ui/attachment?') && req.method==='GET'){
        try{const id=new URL(req.url,'http://localhost').searchParams.get('id');const {file,meta}=require('./attachments').fileFor(store,id);res.writeHead(200,{'Content-Type':meta.mime,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});fs.createReadStream(file).pipe(res);return;}
        catch(e){return reply(res,404,{error:e.message});}
      }
      if(req.url.startsWith('/ui/image?') && req.method==='GET'){
        try{
          const q=new URL(req.url,'http://localhost').searchParams;
          const job=store.job(q.get('job'));
          const progress=q.get('progress');
          let file;
          if(progress==='title')file=job.imageProgress?.titleImagePath;
          else if(progress==='ending')file=job.imageProgress?.endingImagePath || job.result?.endingImagePath;
          else if(progress==='body'){const sequence=Number(q.get('sequence'));if(!Number.isInteger(sequence) || sequence<1)throw Error('이미지 순서가 올바르지 않습니다.');file=job.imageProgress?.bodyImages?.find(image=>image.sequence===sequence)?.path;}
          else{const images=[job.result?.titleImagePath,...(job.result?.bodyImages || []).map(i=>i.path || i.file || i),job.result?.endingImagePath];const index=Number(q.get('index'));if(!Number.isInteger(index) || index<0 || index>=images.length)throw Error('이미지를 찾을 수 없습니다.');file=images[index];}
          if(typeof file!=='string' || !file)throw Error('이미지가 없습니다.');
          const absolute=fs.realpathSync(file),base=fs.realpathSync(root)+path.sep;
          if(!absolute.toLowerCase().startsWith(base.toLowerCase()))throw Error('이미지 경로가 작업 폴더 밖에 있습니다.');
          const mime={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp'}[path.extname(file).toLowerCase()];
          if(!mime || fs.statSync(absolute).size>30*1024*1024)throw Error('지원하지 않는 이미지입니다.');
          res.writeHead(200,{'Content-Type':mime,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});fs.createReadStream(absolute).pipe(res);return;
        }catch(e){return reply(res,404,{error:e.message});}
      }
      return reply(res,404,{error:'없는 요청입니다.'});
    }
    return original(req,res);
  };
  await bridge.start();controller.scheduler.recover();
  return {store,bridge,controller,access,close:()=>bridge.stop()};
}
if(require.main===module)start().then(app=>{
  const stopUpdater=require('./autoUpdate').startAutoUpdate({store:app.store,controller:app.controller,root:app.store.root,currentVersion:config.version});
  // Engine lifetime is independent of the panel and the browser's service worker.
  for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{stopUpdater();app.close();process.exit(0);});
}).catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={start,credentials,sameToken,jsonBody,ORIGIN};
