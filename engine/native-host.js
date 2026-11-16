const fs=require('node:fs');const path=require('node:path');const {spawn}=require('node:child_process');
const config=require('./config');const {credentials}=require('./server');const {Decoder,encode}=require('./native-protocol');
const identity=require('../extension-identity.json');
const expected=`chrome-extension://${identity.id}/`;
if(process.argv[2]!==expected){process.stderr.write('Invalid extension origin\n');process.exit(1);}
let bootstrapPromise;
async function bootstrap(){
  const endpoint=`http://127.0.0.1:${config.port}`;
  const probe=async()=>{try{const r=await fetch(endpoint+'/health',{signal:AbortSignal.timeout(800)});return r.ok && (await r.json()).app==='blogauto-next';}catch{return false;}};
  if(!await probe()){
    fs.mkdirSync(config.root,{recursive:true});
    const out=fs.openSync(path.join(config.root,'engine.log'),'a');
    const child=spawn(process.execPath,[path.join(__dirname,'server.js')],{detached:true,windowsHide:true,stdio:['ignore',out,out],env:process.env});
    await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});child.unref();fs.closeSync(out);
    let ready=false;
    for(let i=0;i<40;i++){if(await probe()){ready=true;break;}await new Promise(r=>setTimeout(r,200));}
    if(!ready)throw Error('실행 도우미를 시작하지 못했습니다. engine.log를 확인하세요.');
  }
  return {endpoint,token:credentials(config.root).token,version:config.version};
}
const decoder=new Decoder();process.stdin.pipe(decoder);
decoder.on('data',async message=>{
  try{
    if(message.type!=='bootstrap')throw Error('Unsupported native request');
    bootstrapPromise ||= bootstrap().catch(e=>{bootstrapPromise=null;throw e;});
    process.stdout.write(encode({id:message.id,result:await bootstrapPromise}));
  }catch(e){process.stdout.write(encode({id:message.id,error:e.message}));}
});
decoder.on('error',()=>process.exit(1));
