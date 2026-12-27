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
  const snapshot={version:'1.0.16',active:false};
  const ui=vm.createContext({
    EXTENSION_BUILD_ID:panel,state:null,detailId:'',local:null,appRelease:null,
    $:id=>elements[id]??={},rpc:async()=>({...snapshot}),
    send:async(type,args)=>{
      if(type==='next.local')return {};
      if(type==='next.extensionStatus')return context.extensionUpdateStatus(args);
      throw Error('Unexpected message '+type);
    }
  });
  for(const fn of ['renderAccounts','renderConnection','renderItems','renderImportAccounts','renderImportTargetCategories',
    'renderArchived','renderArchivedAccounts','renderJobs','loadPreferences'])ui[fn]=()=>{};
  vm.runInContext(app.slice(app.indexOf('let extensionStatus='),app.indexOf('async function refreshAppRelease')),ui);
  return {build,calls,notice,connection,ui,snapshot,elements,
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
