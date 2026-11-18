const {spawn}=require('node:child_process');
const {detectCodexInstallation,buildCodexEnvironment}=require('../vendor/blogauto/src/lib/codexPlatform');

class CodexAuth{
  constructor({detect=detectCodexInstallation,spawnProcess=spawn}={}){this.detect=detect;this.spawnProcess=spawnProcess;this.login=null;this.lastError='';}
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
    if(state.status==='connected')this.lastError='';
    return {...state,running:Boolean(this.login),...(state.status!=='connected' && this.lastError?{message:this.lastError}:{})};
  }
  async start(value){
    const command=this.command(value);
    if(this.login)return {status:'starting',running:true};
    const current=await this.check(value);
    if(current.status==='connected')return current;
    this.lastError='';
    let child;
    try{child=this.launch(command,['login']);}
    catch{throw Error('Codex 로그인을 시작하지 못했습니다. PowerShell에서 codex login을 실행해 주세요.');}
    this.login=child;
    // The CLI owns the browser sign-in. Its output can include one-time links, so never return it to the extension.
    child.stdout.resume();child.stderr.resume();
    child.on('error',()=>{this.lastError='Codex 로그인을 시작하지 못했습니다. PowerShell에서 codex login을 실행해 주세요.';if(this.login===child)this.login=null;});
    child.on('close',code=>{if(this.login===child)this.login=null;if(code!==0 && !this.lastError)this.lastError='Codex 로그인이 완료되지 않았습니다. 다시 시도하거나 PowerShell에서 codex login을 실행해 주세요.';});
    return {status:'starting',running:true};
  }
}
module.exports={CodexAuth};
