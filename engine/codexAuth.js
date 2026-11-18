const {spawn}=require('node:child_process');
const {detectCodexInstallation,buildCodexEnvironment}=require('../vendor/blogauto/src/lib/codexPlatform');

class CodexAuth{
  constructor({detect=detectCodexInstallation,spawnProcess=spawn}={}){this.detect=detect;this.spawnProcess=spawnProcess;this.login=null;this.lastError='';this.loginUrl='';this.starting=null;}
  command(value){
    const installation=this.detect(value);
    if(!installation.installed)throw Error('Codex CLI를 찾지 못했습니다. 먼저 설치하거나 설정에서 CLI 경로를 지정하세요.');
    if(/["&|<>^\r\n]/.test(installation.path))throw Error('Codex CLI 경로에 사용할 수 없는 문자가 있습니다.');
    return installation.path;
  }
  launch(command,args,options={}){
    const batch=process.platform==='win32' && /\.(cmd|bat)$/i.test(command);
    return this.spawnProcess(batch?`"${command}"`:command,args,{
      windowsHide:true,shell:batch,stdio:['ignore','pipe','pipe'],env:buildCodexEnvironment({command}),...options
    });
  }
  check(value){
    let command;
    try{command=this.command(value);}catch(error){return Promise.resolve({status:'not_installed',message:error.message});}
    return new Promise(resolve=>{
      let child,output='',finished=false;
      const done=(result)=>{if(finished)return;finished=true;clearTimeout(timer);resolve(result);};
      const timer=setTimeout(()=>{child?.kill();done({status:'unavailable',message:'Codex 로그인 상태 확인 시간이 초과됐습니다.'});},12000);
      try{child=this.launch(command,['login','status']);}
      catch{done({status:'unavailable',message:'Codex CLI를 실행할 수 없습니다.'});return;}
      for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{output=(output+chunk.toString()).slice(-4000);});
      child.on('error',()=>done({status:'unavailable',message:'Codex CLI를 실행할 수 없습니다.'}));
      child.on('close',code=>{
        if(finished)return;
        const method=/Logged in using ChatGPT/i.test(output)?'chatgpt':/Logged in using (?:an? )?API key/i.test(output)?'api_key':'';
        if(code===0 && method)done({status:'connected',method,running:Boolean(this.login)});
        else if(/not logged in|로그인하지|login required/i.test(output) || code===1)done({status:'signed_out',running:Boolean(this.login)});
        else done({status:'unavailable',message:'Codex 로그인 상태를 확인하지 못했습니다.',running:Boolean(this.login)});
      });
    });
  }
  async status(value){
    const state=await this.check(value);
    if(state.status==='connected' && !this.login && !this.lastError)return state;
    return {...state,status:this.login?'starting':this.lastError?'unavailable':state.status,running:Boolean(this.login),...(this.loginUrl?{loginUrl:this.loginUrl}:{}),...(this.lastError?{message:this.lastError}:{})};
  }
  start(value){
    if(this.starting)return this.starting;
    this.starting=this.begin(value).finally(()=>{this.starting=null;});return this.starting;
  }
  async begin(value){
    const command=this.command(value);
    if(this.login)return {status:'starting',running:true,loginUrl:this.loginUrl};
    this.lastError='';this.loginUrl='';
    let child;
    try{child=this.launch(command,['login']);}
    catch{throw Error('Codex 로그인을 시작하지 못했습니다. CLI 경로를 확인하세요.');}
    this.login=child;
    return new Promise(resolve=>{
      let output='',settled=false;
      const finish=()=>{if(settled)return;settled=true;clearTimeout(wait);resolve({status:this.lastError?'unavailable':this.login?'starting':'verify',running:Boolean(this.login),...(this.loginUrl?{loginUrl:this.loginUrl}:{}),...(this.lastError?{message:this.lastError}:{})});};
      const wait=setTimeout(finish,10000);
      const expiry=setTimeout(()=>{this.lastError='로그인 대기 시간이 만료됐습니다. AI 로그인을 다시 눌러 주세요.';child.kill();},300000);expiry.unref?.();
      for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{
        output=(output+chunk.toString()).slice(-16000);
        for(const candidate of output.match(/https:\/\/[^\s\x1b]+/g) || []){
          try{const url=new URL(candidate);if(url.origin==='https://auth.openai.com' && url.pathname==='/oauth/authorize' && url.searchParams.get('response_type')==='code' && url.searchParams.has('code_challenge')){this.loginUrl=url.href;finish();}}catch{}
        }
      });
      child.on('error',()=>{this.lastError='Codex 로그인 실행에 실패했습니다. CLI 경로를 확인하세요.';this.login=null;this.loginUrl='';clearTimeout(expiry);finish();});
      child.on('close',code=>{if(this.login===child)this.login=null;this.loginUrl='';clearTimeout(expiry);if(code!==0 && !this.lastError)this.lastError=/address.*in use|10048/i.test(output)?'다른 Codex 로그인 창이 인증 포트를 사용 중입니다. 해당 로그인을 마치거나 창을 닫고 다시 시도하세요.':'Codex 로그인이 완료되지 않았습니다. AI 로그인을 다시 눌러 주세요.';finish();});
    });
  }
}
module.exports={CodexAuth};
