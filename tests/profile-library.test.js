const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {EventEmitter}=require('node:events');
const {Store}=require('../engine/store');
const {Controller}=require('../engine/controller');
const {launchSpec,profileDataDir,openAccountChromeProcess}=require('../vendor/blogauto/src/lib/chromeLauncher');
const {tistoryAccount}=require('../vendor/blogauto/src/lib/tistoryTarget');

const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'blogauto-profile-'));
const bridge={snapshot:()=>({connected:false}),cancelAccount:()=>{},request:()=>{},pairCode:()=>{}};

test('Naver and Tistory reopen their own persistent Chrome data folders',()=>{
  const root=temp(),chrome='C:\\Chrome\\chrome.exe';
  const naver={id:'account-1',blogId:'myblog'};
  const first=launchSpec(root,naver,'win32',chrome);
  const again=launchSpec(root,naver,'win32',chrome);
  const other=launchSpec(root,{id:'account-2',blogId:'otherblog'},'win32',chrome);
  const tistory=launchSpec(root,tistoryAccount('myblog.tistory.com'),'win32',chrome);
  assert.equal(first.dataDir,again.dataDir);
  assert.notEqual(first.dataDir,other.dataDir);
  assert.notEqual(first.dataDir,tistory.dataDir);
  assert.ok(tistory.args[0].startsWith('--user-data-dir='));
  assert.equal(tistory.dataDir,launchSpec(root,tistoryAccount('myblog'),'win32',chrome).dataDir);
});

test('opening an account starts Chrome as a visible interactive window',async()=>{
  const root=temp(),spec=launchSpec(root,{id:'visible-account',blogId:'visibleblog'},'win32','C:\\Chrome\\chrome.exe');
  let options;
  const fakeSpawn=(_command,_args,provided)=>{options=provided;const child=new EventEmitter();child.unref=()=>{};queueMicrotask(()=>child.emit('spawn'));return child;};
  assert.deepEqual(await openAccountChromeProcess(spec,fakeSpawn),{opened:true});
  assert.equal(options.windowsHide,false);
  assert.equal(fs.existsSync(spec.dataDir),true);
});

test('removing and restoring a blog retains its ID, profile, and writing items',async()=>{
  const root=temp(),store=new Store(root),controller=new Controller(store,bridge);
  const account=await controller.run('account.save',{blogId:'savedblog',label:'내 블로그'});
  assert.equal(fs.existsSync(profileDataDir(root,account)),true);
  const item=await controller.run('item.save',{accountId:account.id,category:'여행',keyword:'캠핑'});
  await controller.run('account.delete',{id:account.id});
  assert.equal(controller.snapshot().accounts.length,0);
  assert.equal(controller.snapshot().archivedAccounts[0].id,account.id);
  const restored=await controller.run('account.restore',{id:account.id});
  assert.equal(restored.id,account.id);
  assert.equal(controller.snapshot().items.find(i=>i.id===item.id).accountId,account.id);
  await controller.run('account.delete',{id:account.id});
  const savedAgain=await controller.run('account.save',{blogId:'savedblog'});
  assert.equal(savedAgain.id,account.id);
  assert.equal(controller.itemForms(account.id,store.data.preferences)[0].keyword,'캠핑');
  await assert.rejects(controller.run('account.save',{id:account.id,blogId:'different'}),/변경할 수 없습니다/);
  const reopened=new Store(root);
  assert.equal(reopened.account(account.id).blogId,'savedblog');
  assert.equal(reopened.data.items.find(i=>i.id===item.id).keyword,'캠핑');
});

test('permanent deletion removes only the selected blog and keeps shared data in another blog',async()=>{
  const root=temp(),store=new Store(root),controller=new Controller(store,bridge);
  const source=await controller.run('account.save',{blogId:'remove-me'});
  const other=await controller.run('account.save',{blogId:'keep-me'});
  const attachmentId='a'.repeat(64),attachmentFile=path.join(root,'attachments',attachmentId+'.png');
  fs.mkdirSync(path.dirname(attachmentFile),{recursive:true});fs.writeFileSync(attachmentFile,'image');
  store.data.attachments[attachmentId]={id:attachmentId,ext:'png'};
  const notes=[{text:'사진 활용',attachments:[{id:attachmentId}]}];
  store.data.items.push({id:'source-item',accountId:source.id,writingNotes:notes},{id:'other-item',accountId:other.id,writingNotes:notes});
  const job=store.addJob({accountId:source.id,blogId:source.blogId,writingNotes:notes});
  store.data.history.push({id:job.id,account_id:source.id});
  const jobDir=path.join(root,'jobs',job.id),imageDir=path.join(root,'image',job.id);
  for(const dir of [jobDir,imageDir]){fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'file.png'),'image');}
  fs.writeFileSync(path.join(profileDataDir(root,source),'profile-marker'),'profile');
  const kept=store.addJob({accountId:other.id,blogId:other.blogId});
  store.patchJob(kept.id,{result:{article:'원고',titleImagePath:path.join(imageDir,'file.png')}});
  store.save();
  const result=await controller.run('account.purge',{id:source.id});
  assert.equal(result.removedJobs,1);
  assert.equal(fs.existsSync(profileDataDir(root,source)),false);
  assert.equal(fs.existsSync(jobDir),false);
  assert.equal(fs.existsSync(imageDir),true);
  assert.equal(fs.existsSync(attachmentFile),true);
  assert.equal(fs.existsSync(profileDataDir(root,other)),true);
  const reopened=new Store(root);
  assert.deepEqual(reopened.data.accounts.map(a=>a.id),[other.id]);
  assert.deepEqual(reopened.data.items.map(i=>i.id),['other-item']);
  assert.deepEqual(reopened.data.jobs.map(j=>j.id),[kept.id]);
  assert.equal(reopened.data.history.length,0);
});

test('permanent deletion blocks a pending cross-blog copy',async()=>{
  const store=new Store(temp()),controller=new Controller(store,bridge);
  const source=await controller.run('account.save',{blogId:'original'});
  const other=await controller.run('account.save',{blogId:'copy-target'});
  store.data.items.push({id:'pending-copy',accountId:other.id,kind:'article_copy',sourceAccountId:source.id});
  store.save();
  await assert.rejects(controller.run('account.purge',{id:source.id}),/일회용 아이템/);
  assert.equal(fs.existsSync(profileDataDir(store.root,source)),true);
  assert.equal(store.data.accounts.length,2);
});

test('permanent deletion clears archived blogs and their private files',async()=>{
  const root=temp(),store=new Store(root),controller=new Controller(store,bridge);
  const account=await controller.run('account.save',{blogId:'old-archive'});
  const attachmentId='b'.repeat(64),attachmentFile=path.join(root,'attachments',attachmentId+'.png');
  fs.mkdirSync(path.dirname(attachmentFile),{recursive:true});fs.writeFileSync(attachmentFile,'image');
  store.data.attachments[attachmentId]={id:attachmentId,ext:'png'};
  store.data.items.push({id:'old-item',accountId:account.id,archivedAt:'2026-01-01',writingNotes:[{text:'첨부',attachments:[{id:attachmentId}]}]});
  store.save();
  await controller.run('account.delete',{id:account.id});
  await controller.run('account.purge',{id:account.id});
  assert.equal(controller.snapshot().archivedAccounts.length,0);
  assert.equal(fs.existsSync(attachmentFile),false);
  assert.equal(fs.existsSync(profileDataDir(root,account)),false);
  assert.equal(new Store(root).data.items.length,0);
});

test('a finished article can be copied to another blog item and edited without changing the source',async()=>{
  const store=new Store(temp()),controller=new Controller(store,bridge);
  const sourceAccount=await controller.run('account.save',{blogId:'sourceblog'});
  const targetAccount=await controller.run('account.save',{blogId:'targetblog'});
  const targetItem=await controller.run('item.save',{accountId:targetAccount.id,category:'새 카테고리',keyword:'새 주제'});
  const source=store.addJob({accountId:sourceAccount.id,blogId:sourceAccount.blogId,category:'옛 카테고리'});
  const article='가'.repeat(1900);
  store.patchJob(source.id,{status:'done',title:'원본 제목',result:{article,publishable:true,bodyImages:[]}});
  assert.equal((await controller.run('job.library',{accountId:targetAccount.id,sourceAccountId:sourceAccount.id}))[0].id,source.id);
  const copied=await controller.run('job.copy',{accountId:targetAccount.id,sourceAccountId:sourceAccount.id,sourceJobId:source.id,itemId:targetItem.id});
  const job=store.job(copied.id);
  assert.equal(job.form.blogId,'targetblog');
  assert.equal(job.form.category,'새 카테고리');
  assert.equal(job.status,'ready');
  assert.equal(job.result.article,article);
  await controller.run('job.edit',{id:job.id,title:'수정 제목',article:'나'.repeat(1900)});
  assert.equal(store.job(job.id).result.article,'나'.repeat(1900));
  assert.equal(store.job(source.id).result.article,article);
  await assert.rejects(controller.run('job.edit',{id:source.id,title:'변경',article}),/불러온 발행 대기/);
  const unrelated=await controller.run('account.save',{blogId:'thirdblog'});
  assert.deepEqual(await controller.run('job.library',{accountId:targetAccount.id,sourceAccountId:unrelated.id}),[]);
  await assert.rejects(controller.run('job.copy',{accountId:targetAccount.id,sourceAccountId:unrelated.id,sourceJobId:source.id,itemId:targetItem.id}),/출처 블로그/);
});

test('importing another blog item creates independent settings in the selected target category',async()=>{
  const store=new Store(temp()),controller=new Controller(store,bridge);
  const sourceAccount=await controller.run('account.save',{blogId:'source'});
  const targetAccount=await controller.run('account.save',{blogId:'target'});
  targetAccount.remoteCategories=[{id:'91',name:'대상 카테고리'}];
  const sourceItem=await controller.run('item.save',{accountId:sourceAccount.id,category:'원본 카테고리',keyword:'여름 청소',articleMinCharacters:900,articleMaxCharacters:1700,writingNotes:[{text:'필터 점검',attachments:[]}]});
  const imported=await controller.run('item.import',{accountId:targetAccount.id,sourceAccountId:sourceAccount.id,sourceCategory:'원본 카테고리',sourceItemId:sourceItem.id,targetCategory:'대상 카테고리'});
  assert.notEqual(imported.id,sourceItem.id);
  assert.equal(imported.categoryId,'91');
  assert.equal(imported.category,'대상 카테고리');
  assert.equal(imported.articleMinCharacters,900);
  assert.deepEqual(imported.writingNotes,sourceItem.writingNotes);
  await controller.run('item.save',{id:imported.id,accountId:targetAccount.id,category:'대상 카테고리',keyword:'새 주제'});
  assert.equal(sourceItem.keyword,'여름 청소');
  await assert.rejects(controller.run('item.import',{accountId:targetAccount.id,sourceAccountId:sourceAccount.id,sourceCategory:'원본 카테고리',sourceItemId:sourceItem.id,targetCategory:'없는 카테고리'}),/현재 블로그의 카테고리/);
});

test('a one-time article item reuses the exact article, stays read-only, and leaves the repeat queue after completion',async()=>{
  const store=new Store(temp()),controller=new Controller(store,bridge);
  const sourceAccount=await controller.run('account.save',{blogId:'source'});
  const targetAccount=await controller.run('account.save',{blogId:'target'});
  targetAccount.remoteCategories=[{id:'7',name:'복사 카테고리'}];
  const sourceItem=await controller.run('item.save',{accountId:sourceAccount.id,category:'원본',keyword:'에어컨 청소'});
  const source=store.addJob({accountId:sourceAccount.id,blogId:sourceAccount.blogId,itemId:sourceItem.id,category:'원본',keyword:'에어컨 청소'});
  const article='그대로 복사할 본문',result={article,publishable:true,bodyImages:[{path:'source.png'}]};
  store.patchJob(source.id,{status:'done',title:'원본 제목',result});
  const imported=await controller.run('item.importArticle',{accountId:targetAccount.id,sourceAccountId:sourceAccount.id,sourceCategory:'원본',sourceItemId:sourceItem.id,sourceJobId:source.id,targetCategory:'복사 카테고리'});
  assert.equal(imported.kind,'article_copy');
  assert.equal(imported.categoryId,'7');
  await assert.rejects(controller.run('item.save',{id:imported.id,accountId:targetAccount.id,category:'복사 카테고리',keyword:'수정'}),/수정할 수 없습니다/);
  const form=controller.itemForms(targetAccount.id,{...store.data.preferences,mode:'generate'})[0];
  assert.equal(form.copySourceJobId,source.id);
  assert.equal(form.category,'복사 카테고리');
  const job=store.addJob(form);await controller.execute(job.id);
  assert.deepEqual(store.job(job.id).result,result);
  assert.equal(store.job(job.id).status,'ready');
  await assert.rejects(controller.run('job.edit',{id:job.id,title:'변경',article:'다른 본문'}),/수정할 수 없습니다/);
  assert.equal(store.data.items.find(i=>i.id===imported.id).pendingJobId,job.id);
  assert.equal(controller.itemForms(targetAccount.id,store.data.preferences).length,0);
  controller.finishCopyItem(job,true);
  assert.equal(store.data.items.some(i=>i.id===imported.id),false);
  assert.deepEqual(store.job(source.id).result,result);
  await assert.rejects(controller.run('item.importArticle',{accountId:targetAccount.id,sourceAccountId:sourceAccount.id,sourceCategory:'원본',sourceItemId:sourceItem.id,sourceJobId:'missing',targetCategory:'복사 카테고리'}),/작업을 찾을 수 없습니다/);
});

test('older Naver plus Tistory settings migrate to two blog accounts once',()=>{
  const root=temp(),store=new Store(root);
  store.data.accounts.push({id:'old-naver',blogId:'naverblog',label:'네이버',tistoryBlogId:'separate.tistory.com',categories:[]});
  store.data.items.push({id:'old-item',accountId:'old-naver',category:'네이버 카테고리',tistoryCategory:'티스토리 카테고리',keyword:'주제'});
  store.save();
  const migrated=new Store(root),tistory=migrated.account(tistoryAccount('separate').id);
  assert.equal(tistory.platform,'tistory');
  assert.equal(migrated.account('old-naver').tistoryBlogId,undefined);
  assert.equal(migrated.data.items.find(i=>i.accountId===tistory.id).category,'티스토리 카테고리');
  assert.equal(new Store(root).data.items.length,2);
});

test('publishing preferences belong to each blog and a queue cannot span blogs',async()=>{
  const store=new Store(temp()),controller=new Controller(store,bridge);
  const naver=await controller.run('account.save',{platform:'naver',blogId:'first'});
  const tistory=await controller.run('account.save',{platform:'tistory',blogId:'second'});
  await controller.run('preferences.save',{accountId:naver.id,publishVisibility:'public',repeatMinutes:30});
  await controller.run('preferences.save',{accountId:tistory.id,publishVisibility:'private',repeatMinutes:90});
  await controller.run('preferences.save',{accountId:naver.id,repeatMode:'none'});
  assert.equal(store.account(naver.id).runPreferences.repeatMode,'none');
  assert.equal(store.account(naver.id).runPreferences.publishVisibility,'public');
  assert.equal(store.account(tistory.id).runPreferences.publishVisibility,'private');
  assert.equal(store.data.preferences.publishVisibility,'private');
  await assert.rejects(controller.run('queue.start',{accountIds:[naver.id,tistory.id]}),/한 번에 한 블로그/);
  await assert.rejects(controller.run('queue.start',{accountIds:[tistory.id],preferences:{mode:'draft'}}),/티스토리 임시저장/);
});

test('each profile starts and stops its own queue without affecting another blog',async()=>{
  const store=new Store(temp()),controller=new Controller(store,bridge),release=new Map(),seen=[];
  const first=await controller.run('account.save',{blogId:'first_profile'}),second=await controller.run('account.save',{blogId:'second_profile'});
  await controller.run('item.save',{accountId:first.id,category:'일상',keyword:'첫 글'});
  await controller.run('item.save',{accountId:second.id,category:'일상',keyword:'둘째 글'});
  controller.execute=async id=>{const accountId=store.job(id).form.accountId;seen.push(accountId);store.patchJob(id,{status:'generating'});await new Promise(resolve=>release.set(accountId,resolve));store.patchJob(id,{status:'ready'});};
  await controller.run('queue.start',{accountId:first.id,preferences:{repeatMode:'none'}});
  await controller.run('queue.start',{accountId:second.id,preferences:{repeatMode:'none'}});
  for(let i=0;i<100 && seen.length<2;i++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.deepEqual(new Set(seen),new Set([first.id,second.id]));
  assert.equal(controller.snapshot().queues[first.id].running,true);assert.equal(controller.snapshot().queues[second.id].running,true);
  await assert.rejects(controller.run('queue.start',{accountId:first.id}),/이 블로그에서 진행 중인 작업/);
  await controller.run('queue.stop',{accountId:first.id});assert.equal(controller.snapshot().queues[first.id].running,false);assert.equal(controller.snapshot().queues[second.id].running,true);
  release.get(first.id)();release.get(second.id)();
});
