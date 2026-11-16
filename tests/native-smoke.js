// Uses an isolated runtime and an ephemeral port. Never registers a native host.
const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const {spawn}=require('node:child_process');const net=require('node:net');
const {Decoder,encode}=require('../engine/native-protocol');const identity=require('../extension-identity.json');
async function main(){
  const root=path.resolve(__dirname,'../runtime/native-smoke-'+Date.now());fs.mkdirSync(root,{recursive:true});
  const listener=net.createServer();await new Promise(r=>listener.listen(0,'127.0.0.1',r));const port=listener.address().port;await new Promise(r=>listener.close(r));
  const dir=path.resolve(__dirname,`../dist/BlogAutoNext-${require('../package.json').version}-win-x64`);
  const env={...process.env,BLOGAUTO_NEXT_DATA:root,BLOGAUTO_NEXT_PORT:String(port)};
  const server=spawn(path.join(dir,'node.exe'),[path.join(dir,'engine/server.js')],{env,windowsHide:true,stdio:'pipe'});let error='';server.stderr.on('data',c=>error+=c);
  const host=spawn(path.join(dir,'native-host.exe'),[`chrome-extension://${identity.id}/`],{env,windowsHide:true,stdio:'pipe'});
  try{
    const decoder=new Decoder();host.stdout.pipe(decoder);
    const response=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Native host timeout: '+error)),15000);decoder.once('data',r=>{clearTimeout(timer);resolve(r);});host.once('error',reject);});
    // Wait until the explicit test server listens; native-host must then attach to it.
    for(let i=0;i<50;i++){try{if((await fetch(`http://127.0.0.1:${port}/health`)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
    host.stdin.write(encode({type:'bootstrap',id:'smoke'}));const message=await response;
    assert.equal(message.id,'smoke');assert.equal(message.result.endpoint,`http://127.0.0.1:${port}`);assert.match(message.result.token,/^[a-f0-9]{64}$/);
    const r=await fetch(message.result.endpoint+'/ui/rpc',{method:'POST',headers:{Authorization:'Bearer '+message.result.token,'Content-Type':'application/json'},body:JSON.stringify({action:'snapshot'})});assert.equal(r.status,200);assert.equal((await r.json()).result.version,require('../package.json').version);
    console.log('PASS: compiled native-host.exe → bundled Node → isolated engine → authenticated API');
  }finally{host.stdin.end();host.kill();server.kill();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
