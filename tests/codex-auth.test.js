const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {PassThrough}=require('node:stream');
const {CodexAuth}=require('../engine/codexAuth');

function fakeChild(output,code=0){
  const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{};
  queueMicrotask(()=>{child.stdout.end(output);child.stderr.end();child.emit('close',code);});
  return child;
}

test('Codex status reports sign-in method without returning CLI output',async()=>{
  const auth=new CodexAuth({detect:()=>({installed:true,path:'C:\\codex.exe'}),spawnProcess:()=>fakeChild('Logged in using ChatGPT\nsecret-value')});
  const state=await auth.status('');
  assert.deepEqual(state,{status:'connected',method:'chatgpt',running:false});
  assert.equal(JSON.stringify(state).includes('secret-value'),false);
});

test('Codex login starts once and later checks the real CLI status',async()=>{
  let calls=0;
  const auth=new CodexAuth({detect:()=>({installed:true,path:'C:\\codex.exe'}),spawnProcess:(_command,args)=>{
    calls++;
    return args[1]==='status'?fakeChild('Logged in using ChatGPT'):fakeChild('one-time-login-link');
  }});
  assert.deepEqual(await auth.start(''),{status:'verify',running:false});
  assert.deepEqual(await auth.status(''),{status:'connected',method:'chatgpt',running:false});
  assert.equal(calls,2);
});

test('browser login URL is recovered across output chunks and repeated clicks share one login',async()=>{
  let launches=0;
  const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{};
  const auth=new CodexAuth({detect:()=>({installed:true,path:'C:\\codex.exe'}),spawnProcess:()=>{launches++;return child;}});
  const first=auth.start(''),second=auth.start('');
  child.stderr.write('Open https://auth.openai.com/oauth/');
  child.stderr.write('authorize?response_type=code&code_challenge=challenge&state=state\n');
  const state=await first;
  assert.equal(state.running,true);assert.match(state.loginUrl,/^https:\/\/auth.openai.com\/oauth\/authorize/);
  assert.deepEqual(await second,state);assert.equal(launches,1);
  child.emit('close',0);
  assert.equal(auth.loginUrl,'');
});

test('missing Codex installation returns a usable status',async()=>{
  const auth=new CodexAuth({detect:()=>({installed:false,path:'codex.cmd'})});
  assert.match((await auth.status('')).message,/설치/);
  await assert.rejects(auth.start(''),/설치/);
});
