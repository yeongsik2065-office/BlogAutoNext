const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {PassThrough}=require('node:stream');const {EventEmitter}=require('node:events');
const gemini=require('../engine/gemini');const {providerFor}=require('../engine/aiProviders');
const {Store}=require('../engine/store'),{Controller}=require('../engine/controller');
const {runCodexTask}=require('../vendor/blogauto/src/lib/codexRunner');
const temporary=()=>fs.mkdtempSync(path.join(os.tmpdir(),'blogauto-gemini-'));

test('role CLI choices persist into new job forms and invalid providers cannot be saved',async()=>{
  const store=new Store(temporary()),controller=new Controller(store,{snapshot:()=>({})});
  const account=await controller.run('account.save',{blogId:'geminitest'});
  await controller.run('item.save',{accountId:account.id,category:'기본',keyword:'주제'});
  const providers={main:'gemini',research:'gemini',writer:'codex',image:'codex'};
  await controller.run('preferences.save',{agentProviders:providers,geminiModel:'flash',geminiCmdPath:'C:\\Gemini\\gemini.cmd'});
  await controller.run('preferences.save',{geminiApiKey:'secret-gemini-key'});
  const reopened=new Store(store.root);assert.deepEqual(reopened.data.preferences.agentProviders,providers);
  const form=controller.itemForms(account.id,store.data.preferences)[0];
  assert.equal(form.geminiModel,'flash');assert.equal(form.geminiApiKey,undefined);assert.deepEqual(form.agentProviders,providers);
  const snapshot=controller.snapshot();assert.equal(snapshot.preferences.geminiApiKey,'');assert.equal(snapshot.preferences.geminiApiKeyStored,true);
  assert.equal(providerFor(form,'humanizer'),'codex');assert.equal(providerFor(form,'imageStyle'),'codex');
  await assert.rejects(controller.run('preferences.save',{agentProviders:{writer:'unknown'}}),/CLI/);
  await assert.rejects(controller.run('preferences.save',{agentProviders:{image:'gemini'}}),/이미지/);
  assert.deepEqual(store.data.preferences.agentProviders,providers);
});

test('actual task dispatcher routes writer and humanizer to Gemini without a Codex process',async t=>{
  const calls=[];t.mock.method(gemini,'runTask',async args=>{calls.push(args.agent);return {article:'본문',tokenUsage:{total:3}};});
  const options={agentProviders:{writer:'gemini'}};
  for(const agent of ['writer','humanizer'])assert.equal((await runCodexTask({options,agent,prompt:'text'})).article,'본문');
  assert.deepEqual(calls,['writer','humanizer']);assert.equal(providerFor({},'writer'),'codex');
});

test('Gemini JSON response is saved and usage offsets are preserved',async()=>{
  const jobDir=temporary();let usage;
  const result=await gemini.runTask({options:{jobDir,geminiModel:'flash',geminiApiKey:'test-key',onTokenUsage:u=>usage=u},agent:'writer',prompt:'Write JSON.',promptFileName:'prompt.txt',resultFileName:'writer.json',tokenOffset:50},async request=>{
    assert.equal(request.model,'flash');assert.match(request.prompt,/Return JSON only/);
    return {response:'```json\n{"article":"본문"}\n```',stats:{models:{flash:{tokens:{input:20,candidates:10}}}}};
  });
  assert.equal(result.article,'본문');assert.equal(usage.total,80);assert.equal(JSON.parse(fs.readFileSync(path.join(jobDir,'writer.json'))).article,'본문');
});

test('Gemini headless protocol sends prompts over stdin and handles authentication errors',async()=>{
  let sent='';
  function spawnFake(_file,args){
    assert.deepEqual(args.slice(0,4),['--model','auto','--output-format','json']);
    const child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{};
    child.stdin.on('data',chunk=>sent+=chunk);
    queueMicrotask(()=>{child.stdout.end(JSON.stringify({error:{type:'FatalAuthenticationError'}}));child.emit('close',41);});return child;
  }
  await assert.rejects(gemini.request({custom:__filename,apiKey:'test-key',prompt:'private content'},spawnFake),/API 키 인증/);
  assert.equal(sent,'private content');
});

test('Gemini headless requests trust only the temporary job workspace',async()=>{
  let options;
  function spawnFake(_file,_args,spawnOptions){
    options=spawnOptions;const child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{};
    queueMicrotask(()=>{child.stdout.end(JSON.stringify({response:'OK'}));child.emit('close',0);});return child;
  }
  await gemini.request({custom:__filename,apiKey:'test-key',prompt:'OK'},spawnFake);
  assert.equal(options.env.GEMINI_CLI_TRUST_WORKSPACE,'true');
  assert.equal(options.env.GEMINI_API_KEY,'test-key');assert.equal(options.env.GEMINI_DEFAULT_AUTH_TYPE,'gemini-api-key');
});

test('Windows npm bundle is launched through Node without a command shell',async()=>{
  const root=temporary(),commandPath=path.join(root,'gemini.cmd'),bundle=path.join(root,'node_modules','@google','gemini-cli','bundle','gemini.js');
  fs.writeFileSync(commandPath,'');fs.mkdirSync(path.dirname(bundle),{recursive:true});fs.writeFileSync(bundle,'');
  function spawnFake(executable,args,options){
    assert.equal(executable,process.execPath);assert.equal(args[0],bundle);assert.ok(args.includes('--skip-trust'));assert.equal(options.shell,false);
    const child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{};
    queueMicrotask(()=>{child.stdout.end(JSON.stringify({response:'OK'}));child.emit('close',0);});return child;
  }
  await gemini.request({custom:commandPath,apiKey:'test-key',prompt:'OK'},spawnFake);
});

test('cancelling a running Gemini request terminates the child and reports cancellation',async()=>{
  const aborter=new AbortController();let killed=false;
  function spawnFake(){const child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{killed=true;};return child;}
  const result=gemini.request({custom:__filename,apiKey:'test-key',prompt:'OK',signal:aborter.signal},spawnFake);
  aborter.abort(new Error('사용자가 중지했습니다.'));
  await assert.rejects(result,/중지/);assert.equal(killed,true);
});

test('API key verification uses a short model-list request without sending a prompt',async()=>{
  let requestOptions;
  function requestFake(options,callback){
    requestOptions=options;const request=new EventEmitter();request.setTimeout=()=>{};request.destroy=()=>{};
    request.end=()=>queueMicrotask(()=>{const response=new EventEmitter();response.statusCode=200;callback(response);response.emit('data',JSON.stringify({models:[{name:'models/test'}]}));response.emit('end');});return request;
  }
  const result=await gemini.verifyApiKey('test-key',requestFake);
  assert.equal(result.models[0].name,'models/test');assert.equal(requestOptions.path,'/v1beta/models?pageSize=1');assert.equal(requestOptions.headers['x-goog-api-key'],'test-key');
});

test('missing Gemini and unsupported images give explicit errors',async()=>{
  const state=await gemini.status({geminiCmdPath:path.join(temporary(),'missing.exe')});assert.equal(state.status,'not_installed');
  assert.throws(()=>gemini.request({custom:__filename,prompt:'OK'}),/API 키/);
  await assert.rejects(gemini.runTask({options:{},agent:'image'}),/이미지 생성/);
});
