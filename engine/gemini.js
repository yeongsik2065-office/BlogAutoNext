const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process');
const {buildCodexEnvironment}=require('../vendor/blogauto/src/lib/codexPlatform');
const models=[{id:'auto',displayName:'Auto · 자동'},{id:'pro',displayName:'Pro'},{id:'flash',displayName:'Flash'},{id:'flash-lite',displayName:'Flash Lite'}];
function locate(custom='',env=process.env){
  const names=process.platform==='win32'?['gemini.cmd','gemini.exe']:['gemini'];
  const paths=custom?[path.resolve(custom)]:[path.join(env.APPDATA || path.join(os.homedir(),'AppData','Roaming'),'npm',names[0]),...String(env.Path || env.PATH || '').split(path.delimiter).flatMap(dir=>names.map(name=>path.join(dir.replace(/^"|"$/g,''),name)))];
  return paths.find(file=>{try{return fs.statSync(file).isFile();}catch{return false;}}) || '';
}
function command(custom){const file=locate(custom);if(!file)throw Error('Gemini CLI를 찾지 못했습니다. Gemini 설치 안내를 확인하거나 CLI 경로를 저장해 주세요.');if(/["&|<>^\r\n]/.test(file))throw Error('Gemini CLI 경로를 확인하세요.');return file;}
function request({custom,model='auto',prompt,cwd,timeout=180000},spawnProcess=spawn){
  if(!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,150}$/.test(model))throw Error('Gemini 모델 이름을 확인하세요.');
  const file=command(custom),batch=/\.(cmd|bat)$/i.test(file);
  const npmEntry=path.join(path.dirname(file),'node_modules','@google','gemini-cli','dist','index.js');
  const nodeEntry=batch && fs.existsSync(npmEntry);
  return new Promise((resolve,reject)=>{
    const child=spawnProcess(nodeEntry?process.execPath:batch?`"${file}"`:file,[...(nodeEntry?[npmEntry]:[]),'--model',model,'--output-format','json','--prompt','Follow_input'],{cwd,env:{...buildCodexEnvironment({command:file}),GEMINI_CLI_TRUST_WORKSPACE:'true'},windowsHide:true,shell:batch && !nodeEntry,stdio:['pipe','pipe','pipe']});
    let output='',errorOutput='',done=false;
    const finish=(error,result)=>{if(done)return;done=true;clearTimeout(timer);error?reject(error):resolve(result);};
    const timer=setTimeout(()=>{child.kill();finish(Error('Gemini 응답 시간이 초과됐습니다. 저장된 원고는 유지됩니다.'));},timeout);
    child.stdout.on('data',chunk=>{output+=chunk.toString();if(output.length>4*1024*1024){child.kill();finish(Error('Gemini 응답 크기를 초과했습니다.'));}});
    child.stderr.on('data',chunk=>{errorOutput=(errorOutput+chunk.toString()).slice(-8000);});child.stdin.on('error',()=>{});child.on('error',()=>finish(Error('Gemini CLI를 실행하지 못했습니다. 경로를 확인하세요.')));
    child.on('close',code=>{if(done)return;let data;try{data=JSON.parse(output);}catch{}
      if(code!==0 || data?.error){
        const detail=String(data?.error?.message || data?.error || errorOutput || '').replace(/\s+/g,' ').trim().slice(0,500);
        if(code===55 && /trusted directory|trusted workspace|신뢰/i.test(detail))return finish(Error('Gemini 작업 폴더 신뢰 확인이 필요합니다. 실행 도우미를 업데이트한 뒤 다시 시도하세요.'));
        if(code===41)return finish(Error('Gemini 로그인이 필요합니다. Google 계정으로 로그인하세요.'));
        return finish(Error(`Gemini 요청 실패 (${code}). ${detail || '로그인·모델 접근 권한·사용량 한도를 확인하세요.'}`));
      }
      if(typeof data?.response!=='string')return finish(Error('Gemini 응답 형식을 확인하지 못했습니다. CLI 업데이트가 필요할 수 있습니다.'));
      finish(null,data);
    });child.stdin.end(prompt);
  });
}
async function status(preferences){
  if(!locate(preferences.geminiCmdPath))return {status:'not_installed',message:'Gemini CLI가 없습니다. 설치 안내를 확인하세요.'};
  try{await request({custom:preferences.geminiCmdPath,model:preferences.geminiModel || 'auto',prompt:'Reply only OK. Do not use tools.',timeout:60000});return {status:'connected',message:'Gemini 연결 확인 완료 · 선택한 모델의 응답을 확인했습니다.'};}
  catch(error){return {status:'unavailable',message:error.message};}
}
async function login(preferences,root){
  const file=command(preferences.geminiCmdPath);
  if(process.platform!=='win32')throw Error('터미널에서 Gemini CLI를 실행해 로그인한 뒤 연결 상태를 확인하세요.');
  const cwd=path.join(root,'gemini-login');fs.mkdirSync(cwd,{recursive:true});
  const script=`Set-Location -LiteralPath '${cwd.replace(/'/g,"''")}'; & '${file.replace(/'/g,"''")}'`;
  const encoded=Buffer.from(script,'utf16le').toString('base64');
  const launcher=`Start-Process powershell.exe -ArgumentList '-NoProfile -NoExit -EncodedCommand ${encoded}' -WindowStyle Normal`;
  await new Promise((resolve,reject)=>{const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(launcher,'utf16le').toString('base64')],{windowsHide:true,env:buildCodexEnvironment({command:file}),stdio:'ignore'});child.on('error',reject);child.on('close',code=>code===0?resolve():reject(Error('Gemini 로그인 창을 열지 못했습니다.')));});
  return {status:'starting',message:'열린 Gemini 창에서 Login with Google을 선택하세요. 로그인 후 이 화면의 연결 상태 확인을 누르세요.'};
}
async function runTask({options,prompt,promptFileName,resultFileName,agent,log=()=>{},...offsets},requestTask=request){
  if(agent==='image')throw Error('Gemini CLI 이미지 생성은 아직 지원하지 않습니다. 이미지 역할을 Codex로 선택하거나 이미지 사용을 꺼 주세요.');
  prompt=require('../vendor/blogauto/src/lib/textTaskOutput').responsePrompt(prompt);
  if(options.referenceImages?.length){prompt=prompt.replace('do not use tools, browse, inspect files, write files, or delegate.','only read the attached reference images; do not browse, write files, or delegate.');prompt+='\nReference images:\n'+options.referenceImages.map(image=>'@'+path.relative(options.jobDir,image.path).replace(/\\/g,'/')).join('\n');}
  fs.writeFileSync(path.join(options.jobDir,promptFileName),prompt,'utf8');
  log(`Gemini · ${options.geminiModel || 'auto'} · ${agent} 시작`,'info',agent);
  const response=await requestTask({custom:options.geminiCmdPath,model:options.geminiModel || 'auto',prompt,cwd:options.jobDir});
  let result;try{result=JSON.parse(response.response.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));if(!result || Array.isArray(result) || typeof result!=='object')throw Error();}catch{throw Error('Gemini 결과가 올바른 JSON 객체가 아닙니다. 이 단계의 응답 형식을 확인하세요.');}
  const totals=Object.values(response.stats?.models || {}).reduce((sum,model)=>({input:sum.input+Number(model.tokens?.input || 0),output:sum.output+Number(model.tokens?.candidates || 0)}),{input:0,output:0});
  const tokenUsage={total:totals.input+totals.output,grossTotal:totals.input+totals.output,inputTokens:totals.input,outputTokens:totals.output,cachedInputTokens:0,promptCharacters:prompt.length,estimatedPromptTokens:Math.ceil(prompt.length/3)};
  options.onTokenUsage?.({...tokenUsage,total:Number(offsets.tokenOffset || 0)+tokenUsage.total,grossTotal:Number(offsets.grossTokenOffset || 0)+tokenUsage.grossTotal,inputTokens:Number(offsets.inputTokenOffset || 0)+tokenUsage.inputTokens,outputTokens:Number(offsets.outputTokenOffset || 0)+tokenUsage.outputTokens,provider:'gemini',agent});
  fs.writeFileSync(path.join(options.jobDir,resultFileName),JSON.stringify(result),'utf8');
  log(`Gemini · ${agent} 응답 완료`,'info',agent);
  return {...result,tokenUsage};
}
module.exports={locate,models,request,status,login,runTask};
