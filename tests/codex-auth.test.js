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
    return args[1]==='status'?fakeChild(calls>2?'Logged in using ChatGPT':'Not logged in',calls>2?0:1):fakeChild('one-time-login-link');
  }});
  assert.deepEqual(await auth.start(''),{status:'starting',running:true});
  assert.deepEqual(await auth.status(''),{status:'connected',method:'chatgpt',running:false});
  assert.equal(calls,3);
});

test('missing Codex installation returns a usable status',async()=>{
  const auth=new CodexAuth({detect:()=>({installed:false,path:'codex.cmd'})});
  assert.match((await auth.status('')).message,/설치/);
  await assert.rejects(auth.start(''),/설치/);
});
