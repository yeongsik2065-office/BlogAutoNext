const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=name=>fs.readFileSync(path.join(__dirname,'../extension',name),'utf8');
const background=source('background.js'),app=source('app.js');

function fixture({panel='old',worker='old',installed='old'}={}){
  const build={id:installed,active:false},calls=[];
  const context=vm.createContext({
    EXTENSION_BUILD_ID:worker,engineRequest:async route=>{calls.push(route);return build;},
    chrome:{runtime:{getManifest:()=>({version:'1.0.16'}),reload:()=>calls.push('reload')}},
    busy:false,updateReloading:false,stored:async()=>({}),setTimeout:fn=>fn()
  });
  vm.runInContext(background.slice(background.indexOf('async function checkExtensionUpdate('),background.indexOf('// Remove the periodic check')),context);
  const connection={dataset:{}},notice={hidden:true,closest:()=>connection};
  const elements={'extension-update':notice,'engine-status':{removeAttribute(){}},'import-panel':{hidden:true},'app-update':{hidden:false}};
  const snapshot={version:'1.0.16',active:false,accounts:[{connection:{busy:false}}]};
  const timers=[],records={};
  const ui=vm.createContext({
    chrome:{runtime:{getManifest:context.chrome.runtime.getManifest,reload:()=>calls.push('panel-reload')},
      storage:{local:{get:async()=>records}}},
    setTimeout:fn=>timers.push(fn),clearTimeout:()=>{},itemDirty:false,savingItem:false,startingQueue:false,uploadsPending:()=>false,toast:()=>{},
    EXTENSION_BUILD_ID:panel,state:null,detailId:'',local:null,appRelease:null,
    $:id=>elements[id]??={},rpc:async()=>({...snapshot}),
    send:async(type,args)=>{
      if(type==='next.local')return {};
      if(type==='next.checkUpdate')return context.checkExtensionUpdate(args);
      if(type==='next.extensionStatus')return context.extensionUpdateStatus(args);
      throw Error('Unexpected message '+type);
    }
  });
  for(const fn of ['renderAccounts','renderConnection','renderItems','renderImportAccounts','renderImportTargetCategories',
    'renderArchived','renderArchivedAccounts','renderJobs','loadPreferences'])ui[fn]=()=>{};
  vm.runInContext(app.slice(app.indexOf('let extensionStatus='),app.indexOf('async function refreshAppRelease')),ui);
  return {build,calls,notice,connection,ui,snapshot,elements,context,timers,records,
    apply:()=>context.checkExtensionUpdate({panelBuild:panel,appVersion:snapshot.version})};
}

test('helper restart updates the notice without a reload or polling during ordinary refreshes',async()=>{
  const {ui,build,calls,notice,connection,snapshot,elements,apply}=fixture();
  await ui.refresh(true);
  assert.equal(notice.hidden,true);
  build.id='new';
  await ui.refresh(false,true);
  assert.equal(notice.hidden,false);
  assert.match(notice.textContent,/다시 연결/);
  assert.equal(connection.dataset.update,'pending');
  assert.equal(elements['engine-status'].textContent,'PC 실행 도우미 연결됨');
  snapshot.active=true;
  await ui.refresh();
  assert.match(notice.textContent,/작업이 끝나면/);
  snapshot.active=false;
  await ui.refresh();
  assert.equal(connection.dataset.update,'pending');
  assert.doesNotMatch(notice.textContent,/작업이 끝나면/);
  assert.deepEqual(calls,['/ui/extension-build','/ui/extension-build']);
  assert.equal(await apply(),'reloading');
  assert.equal(calls.at(-1),'reload');
  const after=fixture({worker:'new',panel:'new',installed:'new'});
  await after.ui.refresh(true);
  assert.equal(after.notice.hidden,true);
});

test('version change replaces the download banner with the extension notice, even with an already updated worker',async()=>{
  const {ui,build,notice,snapshot,elements}=fixture();
  await ui.refresh(true);
  elements['app-update'].hidden=false;
  snapshot.version='1.0.17';build.id='new';
  await ui.refresh();
  assert.equal(elements['app-update'].hidden,true);
  assert.equal(notice.hidden,false);
  const stale=fixture({worker:'new',installed:'new'});
  await stale.ui.refresh(true);
  assert.match(stale.notice.textContent,/다시 연결/);
  stale.ui.resetExtensionNotice();
  assert.equal(stale.notice.hidden,true);
});

test('development builds do not repeatedly ask to reload an unrelated folder',async()=>{
  const {ui,notice,calls,snapshot,apply}=fixture({panel:'development',worker:'development',installed:'packaged'});
  await ui.refresh(true);
  assert.equal(notice.hidden,true);
  assert.equal(await apply(),'current');
  snapshot.version='1.0.17';
  await ui.refresh();
  assert.match(notice.textContent,/설치 폴더/);
  assert.equal(await apply(),'development');
  assert.ok(!calls.includes('reload'));
});

test('a new panel detects a stale Chrome manifest even with up-to-date script files',async()=>{
  const f=fixture();
  f.snapshot.version='1.0.17';
  await f.ui.refresh(true);
  assert.match(f.notice.textContent,/다시 연결/);
  assert.ok(!f.calls.includes('reload'));
  await f.ui.applyExtensionUpdate();
  assert.equal(f.calls.filter(s=>s==='reload').length,1);
  await f.timers.shift()();
  assert.equal(f.calls.filter(s=>s==='panel-reload').length,1);
  await f.timers.shift()();
  assert.match(f.notice.textContent,/확장 프로그램 관리/);
  assert.equal(f.timers.length,0);
});

test('old worker reporting busy without an active job can be recovered by the panel',async()=>{
  const f=fixture();
  f.snapshot.version='1.0.17';
  f.ui.send=async type=>{
    if(type==='next.extensionStatus')throw Error('old worker');
    if(type==='next.checkUpdate')return 'busy';
    return {};
  };
  await f.ui.refresh(true);
  assert.match(f.notice.textContent,/다시 연결/);
  await f.ui.applyExtensionUpdate();
  assert.deepEqual(f.calls,['panel-reload']);
  assert.doesNotMatch(f.notice.textContent,/작업이 끝나면/);
});

test('recovery checks the latest job, bridge, storage and unsaved state before trying to reload',async()=>{
  for(const [change,reason] of [
    [f=>{f.snapshot.active=true;},/작업이 끝나면/],
    [f=>{f.snapshot.accounts[0].connection.busy=true;},/연결 상태/],
    [f=>{f.records.pendingResult={id:'outbox'};},/작업 기록/],
    [f=>{f.records.activeTask={id:'writing'};},/작업 기록/],
    [f=>{f.ui.itemDirty=true;},/저장한 뒤/]
  ]){
    const f=fixture();
    f.snapshot.version='1.0.17';
    await f.ui.refresh(true);
    f.ui.send=async()=> 'busy';
    change(f);
    await f.ui.applyExtensionUpdate();
    assert.match(f.notice.textContent,reason);
    assert.ok(!f.calls.includes('panel-reload'));
    assert.ok(!f.calls.includes('reload'));
  }
});

test('a refused reload releases the worker lock and a real task continues to block reload',async()=>{
  const f=fixture({installed:'new'});
  f.context.chrome.runtime.reload=()=>{throw Error('reload refused');};
  await f.apply();
  assert.equal(f.context.updateReloading,false);
  f.build.active=true;
  assert.equal(await f.apply(),'busy');
  f.build.active=false;
  f.context.updateReloading=true;
  assert.equal(await f.apply(),'checking');
});
