const fs=require('node:fs');const path=require('node:path');const crypto=require('node:crypto');const {Readable,Transform}=require('node:stream');const {pipeline}=require('node:stream/promises');const {spawn}=require('node:child_process');
const API='https://api.github.com/repos/yeongsik2065-office/BlogAutoNext/releases/latest';
const PREFIX='https://github.com/yeongsik2065-office/BlogAutoNext/releases/download/';
const interval=6*60*60*1000,maxBytes=600*1024*1024;
const hosts=new Set(['github.com','objects.githubusercontent.com','release-assets.githubusercontent.com','github-releases.githubusercontent.com']);
function version(value){const match=/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(String(value || ''));const nums=match?.slice(1).map(Number);return nums?.every(Number.isSafeInteger)?nums:null;}
function newer(a,b){const x=version(a),y=version(b);if(!x || !y)return false;for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]>y[i];return false;}
function releaseAsset(release,current){
  if(!release || release.draft || release.prerelease || !newer(release.tag_name,current))return null;
  const v=release.tag_name.replace(/^v/,''),name=`BlogAutoNext-${v}-win-x64.exe`,url=PREFIX+encodeURIComponent(release.tag_name)+'/'+name;
  const asset=Array.isArray(release.assets)?release.assets.find(a=>a.name===name && a.state==='uploaded' && a.browser_download_url===url):null;
  if(!asset || !/^sha256:[a-f0-9]{64}$/i.test(asset.digest || '') || !Number.isSafeInteger(asset.size) || asset.size<=0 || asset.size>maxBytes)return null;
  return {version:v,name,url,size:asset.size,digest:asset.digest.slice(7).toLowerCase()};
}
async function assetResponse(url,fetchImpl){
  for(let n=0;n<6;n++){
    const target=new URL(url);if(target.protocol!=='https:' || !hosts.has(target.hostname) || target.username || target.password || (target.port && target.port!=='443'))throw Error('업데이트 다운로드 주소가 허용되지 않습니다.');
    const response=await fetchImpl(target.href,{redirect:'manual',signal:AbortSignal.timeout(120000),headers:{'User-Agent':'BlogAutoNext-Updater'}});
    if([301,302,303,307,308].includes(response.status)){const location=response.headers.get('location');if(!location)throw Error('업데이트 다운로드 주소를 확인하지 못했습니다.');url=new URL(location,target).href;continue;}
    if(!response.ok || !response.body)throw Error(`업데이트 파일 다운로드 실패 (${response.status})`);return response;
  }throw Error('업데이트 다운로드 연결이 너무 많이 변경됐습니다.');
}
async function download(asset,dir,fetchImpl){
  fs.mkdirSync(dir,{recursive:true});const temp=path.join(dir,`${asset.name}.${crypto.randomUUID()}.part`),target=path.join(dir,asset.name),hash=crypto.createHash('sha256');let total=0;
  try{
    const response=await assetResponse(asset.url,fetchImpl);
    const counter=new Transform({transform(chunk,_encoding,done){total+=chunk.length;if(total>asset.size || total>maxBytes)return done(Error('업데이트 파일 크기가 일치하지 않습니다.'));hash.update(chunk);done(null,chunk);}});
    await pipeline(Readable.fromWeb(response.body),counter,fs.createWriteStream(temp,{flags:'wx'}));
    if(total!==asset.size || hash.digest('hex')!==asset.digest)throw Error('업데이트 파일의 크기 또는 SHA-256 검증에 실패했습니다.');
    // Keep a unique, verified installer path; avoid replacing a running EXE.
    const verified=target.replace(/\.exe$/i,`-${crypto.randomUUID()}.exe`);fs.renameSync(temp,verified);return verified;
  }finally{try{fs.unlinkSync(temp);}catch(error){if(error.code!=='ENOENT')throw error;}}
}
function createUpdater({root,currentVersion,isBusy,fetchImpl=fetch,spawnImpl=spawn,now=Date.now,log=()=>{}}){
  let running=null,pending=null,lastLaunch=0,lastVersion='';
  const stateFile=path.join(root,'updates','last-launch.json');
  try{const state=JSON.parse(fs.readFileSync(stateFile,'utf8'));if(state.version && Number.isFinite(state.time)){lastLaunch=state.time;lastVersion=state.version;}}catch{}
  async function launchIfIdle(){
    if(!pending || isBusy())return 'busy';
    const asset=pending;if(lastVersion===asset.version && lastLaunch && now()-lastLaunch<interval)return 'waiting';
    const file=await download(asset,path.join(root,'updates'),fetchImpl);
    if(isBusy()){try{fs.unlinkSync(file);}catch{}return 'busy';}
    // The installer independently checks the current engine's activity immediately before stopping it.
    const child=spawnImpl(file,['--auto-update'],{detached:true,windowsHide:true,stdio:'ignore'});
    await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});child.unref();
    lastLaunch=now();lastVersion=asset.version;fs.writeFileSync(stateFile,JSON.stringify({version:asset.version,time:lastLaunch}));pending=null;log(`자동 업데이트 ${asset.version} 설치를 시작했습니다.`);return 'launched';
  }
  function exclusive(action){if(running)return running;running=Promise.resolve().then(action).finally(()=>{running=null;});return running;}
  function check(){return exclusive(async()=>{
    const response=await fetchImpl(API,{headers:{Accept:'application/vnd.github+json','User-Agent':'BlogAutoNext-Updater'},signal:AbortSignal.timeout(15000)});
    if(!response.ok)throw Error(`최신 업데이트 확인 실패 (${response.status})`);
    pending=releaseAsset(await response.json(),currentVersion);if(!pending)return 'current';return launchIfIdle();
  });}
  function resume(){return exclusive(()=>pending?launchIfIdle():'current');}
  return {check,resume};
}
function startAutoUpdate({store,controller,root,currentVersion}){
  const expected=process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA,'BlogAutoNext','node.exe');
  if(process.platform!=='win32' || !expected || path.resolve(process.execPath).toLowerCase()!==path.resolve(expected).toLowerCase())return ()=>{};
  const log=message=>{try{fs.appendFileSync(path.join(root,'engine.log'),`${new Date().toISOString()} ${message}\n`);}catch{}};
  try{const dir=path.join(root,'updates');for(const name of fs.readdirSync(dir))if(/^BlogAutoNext-\d+\.\d+\.\d+-win-x64-[a-f0-9-]{36}\.exe$/i.test(name))try{fs.unlinkSync(path.join(dir,name));}catch{}}catch{}
  const updater=createUpdater({root,currentVersion,isBusy:()=>controller.scheduler.anyBusy(),log});
  const check=()=>updater.check().catch(error=>log(`자동 업데이트 확인 실패: ${error.message}`));
  const unsubscribe=store.subscribe(()=>{if(!controller.scheduler.anyBusy())updater.resume().catch(error=>log(`자동 업데이트 준비 실패: ${error.message}`));});
  const timer=setInterval(check,interval);timer.unref();check();
  return ()=>{clearInterval(timer);unsubscribe();};
}
module.exports={createUpdater,startAutoUpdate,releaseAsset,newer,download,assetResponse,interval};
