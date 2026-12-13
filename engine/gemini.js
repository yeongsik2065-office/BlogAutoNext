const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),https=require('node:https');
const {spawn}=require('node:child_process');
const {buildCodexEnvironment}=require('../vendor/blogauto/src/lib/codexPlatform');
const models=[{id:'auto',displayName:'Auto · 자동'},{id:'pro',displayName:'Pro'},{id:'flash',displayName:'Flash'},{id:'flash-lite',displayName:'Flash Lite'}];
function locate(custom='',env=process.env){
  const names=process.platform==='win32'?['gemini.cmd','gemini.exe']:['gemini'];
  const paths=custom?[path.resolve(custom)]:[path.join(env.APPDATA || path.join(os.homedir(),'AppData','Roaming'),'npm',names[0]),...String(env.Path || env.PATH || '').split(path.delimiter).flatMap(dir=>names.map(name=>path.join(dir.replace(/^"|"$/g,''),name)))];
  return paths.find(file=>{try{return fs.statSync(file).isFile();}catch{return false;}}) || '';
}
function command(custom){const file=locate(custom);if(!file)throw Error('Gemini CLI를 찾지 못했습니다. Gemini 설치 안내를 확인하거나 CLI 경로를 저장해 주세요.');if(/["&|<>^\r\n]/.test(file))throw Error('Gemini CLI 경로를 확인하세요.');return file;}
function verifyApiKey(apiKey,requestImpl=https.request){
  if(!String(apiKey).trim())throw Error('Gemini API 키를 입력하고 저장하세요.');
  return new Promise((resolve,reject)=>{
    let settled=false;const finish=(error,result)=>{if(settled)return;settled=true;error?reject(error):resolve(result);};
    const req=requestImpl({hostname:'generativelanguage.googleapis.com',path:'/v1beta/models?pageSize=1',method:'GET',headers:{'x-goog-api-key':String(apiKey).trim()}},response=>{
      let body='';response.on('data',chunk=>body+=chunk.toString());response.on('end',()=>{let data;try{data=JSON.parse(body);}catch{}if(response.statusCode>=200 && response.statusCode<300)return finish(null,data);const message=String(data?.error?.message || '').replace(/\s+/g,' ').trim().slice(0,300);if(response.statusCode===401 || response.statusCode===403)return finish(Error('Gemini API 키 인증에 실패했습니다. AI Studio에서 키와 프로젝트 상태를 확인하세요.'));finish(Error(`Gemini API 연결 실패 (${response.statusCode || '알 수 없음'}). ${message || '잠시 후 다시 시도하세요.'}`));});});
    req.setTimeout?.(12000,()=>{req.destroy();finish(Error('Gemini API 연결 확인 시간이 초과됐습니다. 잠시 후 다시 시도하세요.'));});req.on('error',()=>finish(Error('Gemini API에 연결하지 못했습니다. 인터넷 연결과 방화벽 설정을 확인하세요.')));req.end();
  });
}
function request({custom,model='auto',apiKey='',prompt,cwd,timeout=180000,signal},spawnProcess=spawn){
  signal?.throwIfAborted();
  if(!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,150}$/.test(model))throw Error('Gemini 모델 이름을 확인하세요.');
  if(!String(apiKey).trim())throw Error('Gemini API 키를 입력하고 저장하세요.');
  const file=command(custom),batch=/\.(cmd|bat)$/i.test(file);
  const npmEntry=[path.join(path.dirname(file),'node_modules','@google','gemini-cli','dist','index.js'),path.join(path.dirname(file),'node_modules','@google','gemini-cli','bundle','gemini.js')].find(fs.existsSync);
  const nodeEntry=batch && npmEntry;
  return new Promise((resolve,reject)=>{
    const child=spawnProcess(nodeEntry?process.execPath:batch?`"${file}"`:file,[...(nodeEntry?[npmEntry]:[]),'--model',model,'--output-format','json','--skip-trust','--prompt','Follow_input'],{cwd,env:{...buildCodexEnvironment({command:file}),GEMINI_API_KEY:String(apiKey).trim(),GEMINI_DEFAULT_AUTH_TYPE:'gemini-api-key',GEMINI_CLI_TRUST_WORKSPACE:'true'},windowsHide:true,shell:batch && !nodeEntry,stdio:['pipe','pipe','pipe']});
    let output='',errorOutput='',done=false;
    const onAbort=()=>{child.kill();finish(signal.reason || Error('작업이 중지되었습니다.'));};
    const finish=(error,result)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',onAbort);error?reject(error):resolve(result);};
    const timer=setTimeout(()=>{child.kill();finish(Error('Gemini 응답 시간이 초과됐습니다. 저장된 원고는 유지됩니다.'));},timeout);
    signal?.addEventListener('abort',onAbort,{once:true});if(signal?.aborted){onAbort();return;}
    child.stdout.on('data',chunk=>{output+=chunk.toString();if(output.length>4*1024*1024){child.kill();finish(Error('Gemini 응답 크기를 초과했습니다.'));}});
    child.stderr.on('data',chunk=>{errorOutput=(errorOutput+chunk.toString()).slice(-8000);});child.stdin.on('error',()=>{});child.on('error',()=>finish(Error('Gemini CLI를 실행하지 못했습니다. 경로를 확인하세요.')));
    child.on('close',code=>{if(done)return;let data;try{data=JSON.parse(output);}catch{}
      if(code!==0 || data?.error){
        const detail=String(data?.error?.message || data?.error || errorOutput || '').replace(/\s+/g,' ').trim().slice(0,500);
        if(code===55 && /trusted directory|trusted workspace|신뢰/i.test(detail))return finish(Error('Gemini 작업 폴더 신뢰 확인이 필요합니다. 실행 도우미를 업데이트한 뒤 다시 시도하세요.'));
        if(code===41)return finish(Error('Gemini API 키 인증에 실패했습니다. AI Studio에서 키와 프로젝트 상태를 확인하세요.'));
        if(/high demand|temporarily unavailable|\b503\b/i.test(detail))return finish(Error('Gemini 모델 서버가 현재 혼잡합니다. API 키는 확인됐습니다. 잠시 뒤 다시 시도하거나 Flash 계열 모델을 선택하세요.'));
        return finish(Error(`Gemini 요청 실패 (${code}). ${detail || '로그인·모델 접근 권한·사용량 한도를 확인하세요.'}`));
      }
      if(typeof data?.response!=='string')return finish(Error('Gemini 응답 형식을 확인하지 못했습니다. CLI 업데이트가 필요할 수 있습니다.'));
      finish(null,data);
    });child.stdin.end(prompt);
  });
}
async function status(preferences){
  if(!locate(preferences.geminiCmdPath))return {status:'not_installed',message:'Gemini CLI가 없습니다. 설치 안내를 확인하세요.'};
  if(!String(preferences.geminiApiKey || '').trim())return {status:'not_configured',message:'Gemini API 키를 입력하고 저장하세요.'};
  try{await verifyApiKey(preferences.geminiApiKey);return {status:'connected',message:'Gemini API 키와 Gemini CLI를 확인했습니다. 실제 모델 응답은 글 생성 시 선택한 모델에서 처리합니다.'};}
  catch(error){return {status:'unavailable',message:error.message};}
}
async function runTask({options,prompt,promptFileName,resultFileName,agent,log=()=>{},...offsets},requestTask=request){
  if(agent==='image')throw Error('Gemini CLI 이미지 생성은 아직 지원하지 않습니다. 이미지 역할을 Codex로 선택하거나 이미지 사용을 꺼 주세요.');
  prompt=require('../vendor/blogauto/src/lib/textTaskOutput').responsePrompt(prompt);
  if(options.referenceImages?.length){prompt=prompt.replace('do not use tools, browse, inspect files, write files, or delegate.','only read the attached reference images; do not browse, write files, or delegate.');prompt+='\nReference images:\n'+options.referenceImages.map(image=>'@'+path.relative(options.jobDir,image.path).replace(/\\/g,'/')).join('\n');}
  fs.writeFileSync(path.join(options.jobDir,promptFileName),prompt,'utf8');
  log(`Gemini · ${options.geminiModel || 'auto'} · ${agent} 시작`,'info',agent);
  const response=await requestTask({custom:options.geminiCmdPath,model:options.geminiModel || 'auto',apiKey:options.geminiApiKey,prompt,cwd:options.jobDir,signal:options.signal});
  let result;try{result=JSON.parse(response.response.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));if(!result || Array.isArray(result) || typeof result!=='object')throw Error();}catch{throw Error('Gemini 결과가 올바른 JSON 객체가 아닙니다. 이 단계의 응답 형식을 확인하세요.');}
  const totals=Object.values(response.stats?.models || {}).reduce((sum,model)=>({input:sum.input+Number(model.tokens?.input || 0),output:sum.output+Number(model.tokens?.candidates || 0)}),{input:0,output:0});
  const tokenUsage={total:totals.input+totals.output,grossTotal:totals.input+totals.output,inputTokens:totals.input,outputTokens:totals.output,cachedInputTokens:0,promptCharacters:prompt.length,estimatedPromptTokens:Math.ceil(prompt.length/3)};
  options.onTokenUsage?.({...tokenUsage,total:Number(offsets.tokenOffset || 0)+tokenUsage.total,grossTotal:Number(offsets.grossTokenOffset || 0)+tokenUsage.grossTotal,inputTokens:Number(offsets.inputTokenOffset || 0)+tokenUsage.inputTokens,outputTokens:Number(offsets.outputTokenOffset || 0)+tokenUsage.outputTokens,provider:'gemini',agent});
  fs.writeFileSync(path.join(options.jobDir,resultFileName),JSON.stringify(result),'utf8');
  log(`Gemini · ${agent} 응답 완료`,'info',agent);
  return {...result,tokenUsage};
}
module.exports={locate,models,verifyApiKey,request,status,runTask};
