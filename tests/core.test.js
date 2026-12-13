const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const os=require('node:os');
const {Store}=require('../engine/store');const {Scheduler,SchedulerPool}=require('../engine/scheduler');const {Controller}=require('../engine/controller');const {Decoder,encode}=require('../engine/native-protocol');
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'blogauto-next-test-'));
const bridge={snapshot:()=>({connected:false}),revoke:()=>{},cancelAccount:()=>{}};
test('job list deletion hides one or all jobs while preserving saved articles',async()=>{
  const store=new Store(temp()),controller=new Controller(store,bridge);
  const first=await controller.run('account.save',{blogId:'job_list_one'});
  const second=await controller.run('account.save',{blogId:'job_list_two'});
  const a=store.addJob({accountId:first.id,blogId:first.blogId,keyword:'A'});
  const b=store.addJob({accountId:first.id,blogId:first.blogId,keyword:'B'});
  const other=store.addJob({accountId:second.id,blogId:second.blogId,keyword:'C'});
  store.patchJob(a.id,{status:'done',result:{title:'A',article:'저장된 본문',publishable:true}});
  store.patchJob(b.id,{status:'failed',error:'검색 오류'});
  store.patchJob(other.id,{status:'done'});
  await controller.run('job.archive',{id:a.id});
  assert.equal(controller.snapshot().jobs.some(j=>j.id===a.id && j.status!=='archived'),false);
  assert.equal(store.job(a.id).result.article,'저장된 본문');
  assert.equal((await controller.run('job.archive.all',{accountId:first.id})).count,1);
  assert.equal(store.job(b.id).status,'archived');
  assert.equal(store.job(other.id).status,'done');
});
test('publication retry is offered only for a preserved approved draft with a known failed publication',async()=>{
  const store=new Store(temp()),controller=new Controller(store,bridge);
  const account=await controller.run('account.save',{blogId:'retry_blog'});
  const job=store.addJob({accountId:account.id,blogId:account.blogId,mode:'publish'});
  store.patchJob(job.id,{status:'failed',result:{article:'검수된 본문',publishable:true},publications:{naver:{status:'failed'}}});
  let called=0;controller.scheduler.runManual=()=>{called++;return Promise.resolve();};
  assert.equal(await controller.run('job.publish.retry',{id:job.id}),true);
  assert.equal(called,1);
  store.patchJob(job.id,{publications:{naver:{status:'uncertain'}}});
  await assert.rejects(controller.run('job.publish.retry',{id:job.id}),/불확실/);
  store.patchJob(job.id,{status:'failed',publications:{},result:{article:'작성 중 원고',publishable:false}});
  await assert.rejects(controller.run('job.publish.retry',{id:job.id}),/검수가 끝난/);
  assert.equal(called,1);
});
test('image resume requires an approved checkpoint and blocks uncertain or completed publications',async()=>{
  const store=new Store(temp()),controller=new Controller(store,bridge),account=await controller.run('account.save',{blogId:'image_resume'});
  const job=store.addJob({accountId:account.id,blogId:account.blogId,mode:'generate'});
  const checkpoint={version:2,imageCheckpoint:{version:1,title:'원고',writer:{article:'검수된 본문'},review:{status:'PASS'},images:{bodyImages:[{sequence:1,path:'saved.png',summaryVerified:true}]}}};
  store.patchJob(job.id,{status:'failed',checkpoint,publications:{}});
  assert.equal((await controller.run('job.get',{id:job.id})).canResumeImages,true);
  let called=0;controller.scheduler.runManual=()=>{called++;return Promise.resolve();};
  await controller.run('job.images.resume',{id:job.id});assert.equal(called,1);assert.equal(store.job(job.id).status,'generating');
  store.patchJob(job.id,{status:'failed',publications:{naver:{status:'uncertain'}}});
  assert.equal((await controller.run('job.get',{id:job.id})).canResumeImages,false);
  await assert.rejects(controller.run('job.images.resume',{id:job.id}),/발행 상태/);
  store.patchJob(job.id,{publications:{naver:{status:'done'}}});
  await assert.rejects(controller.run('job.images.resume',{id:job.id}),/발행 상태/);
});
test('all generation failures may resume at most three times and never while the list is running',async()=>{
  const root=temp(),store=new Store(root),controller=new Controller(store,bridge),account=await controller.run('account.save',{blogId:'resume_limit'});
  const job=store.addJob({accountId:account.id,blogId:account.blogId,mode:'generate'});
  store.patchJob(job.id,{status:'failed',checkpoint:{version:2,steps:{},attemptNumber:1}});
  store.data.queues[account.id]={running:true,ids:[job.id],index:0};store.save();
  assert.equal((await controller.run('job.get',{id:job.id})).resume.available,false);
  await assert.rejects(controller.run('job.resume',{id:job.id}),/목록 실행 종료/);
  store.data.queues[account.id].running=false;
  let calls=0;controller.scheduler.runManual=()=>{calls++;return Promise.resolve();};
  for(let i=1;i<=3;i++){await controller.run('job.resume',{id:job.id});assert.equal(store.job(job.id).resumeCount,i);store.patchJob(job.id,{status:'failed'});}
  const reopened=new Store(root),again=new Controller(reopened,bridge);assert.equal((await again.run('job.get',{id:job.id})).resume.remaining,0);
  await assert.rejects(again.run('job.resume',{id:job.id}),/3회 소진/);assert.equal(calls,3);
});
test('resuming a failed job does not restart its completed queue and blocks a new list while active',async()=>{
  const store=new Store(temp()),controller=new Controller(store,bridge),account=await controller.run('account.save',{blogId:'resume_isolated'});
  const failed=store.addJob({accountId:account.id,blogId:account.blogId,mode:'generate'}),next=store.addJob({accountId:account.id,blogId:account.blogId,mode:'generate'});
  store.patchJob(failed.id,{status:'failed',checkpoint:{version:2,steps:{}}});store.patchJob(next.id,{status:'done'});
  store.data.queues[account.id]={running:false,ids:[failed.id,next.id],index:2,forms:[],reason:'완료'};store.save();
  const previousQueue=structuredClone(store.data.queues[account.id]),jobsBefore=store.data.jobs.length;let release;const gate=new Promise(resolve=>release=resolve),called=[];
  controller.execute=async id=>{called.push(id);await gate;store.patchJob(id,{status:'ready'});};
  await controller.run('job.resume',{id:failed.id});
  await until(()=>called.length===1);
  assert.equal(controller.scheduler.activeAccounts().includes(account.id),true);
  assert.throws(()=>controller.scheduler.start(account.id,[{accountId:account.id}],{}),/진행|발행/);
  assert.deepEqual(called,[failed.id]);assert.deepEqual(store.data.queues[account.id],previousQueue);assert.equal(store.data.jobs.length,jobsBefore);
  release();await until(()=>!controller.busy(account.id));
  assert.deepEqual(store.data.queues[account.id],previousQueue);assert.equal(store.job(next.id).status,'done');assert.deepEqual(called,[failed.id]);
});
async function until(condition){for(let i=0;i<100;i++){if(condition())return;await new Promise(r=>setTimeout(r,10));}throw Error('Timed out');}
test('disabled writing items stay in the list and are excluded from new runs after restart',async()=>{
  const root=temp(),store=new Store(root),controller=new Controller(store,bridge),account=await controller.run('account.save',{blogId:'enabled_test'});
  const first=await controller.run('item.save',{accountId:account.id,category:'기본',keyword:'첫 글'});
  await controller.run('item.save',{accountId:account.id,category:'기본',keyword:'둘째 글'});
  await controller.run('item.enabled',{id:first.id,accountId:account.id,enabled:false});
  const reopened=new Store(root),again=new Controller(reopened,bridge);
  assert.equal(reopened.data.items.length,2);assert.deepEqual(again.itemForms(account.id,reopened.data.preferences).map(f=>f.keyword),['둘째 글']);
  await again.run('item.enabled',{id:first.id,accountId:account.id,enabled:true});
  assert.equal(again.itemForms(account.id,reopened.data.preferences).length,2);
});
test('clearing failed resume caches retains completed jobs and original results',async()=>{
  const s=new Store(temp()),c=new Controller(s,bridge),a=await c.run('account.save',{blogId:'cache_test'});
  const failed=s.addJob({accountId:a.id}),done=s.addJob({accountId:a.id});
  s.patchJob(failed.id,{status:'failed',checkpoint:{version:2,steps:{research:{}}},result:{article:'보존'}});
  s.patchJob(done.id,{status:'done',checkpoint:{version:2},result:{article:'완료'}});
  assert.equal((await c.run('cache.clear',{accountId:a.id})).count,1);
  assert.equal(s.job(failed.id).checkpoint,undefined);assert.equal(s.job(failed.id).result.article,'보존');assert.ok(s.job(done.id).checkpoint);
});
test('restart preserves drafts, records interruption, and marks publishing uncertain',()=>{
  const root=temp(),s=new Store(root);const g=s.addJob({keyword:'test'}),p=s.addJob({keyword:'publish'}),ready=s.addJob({});
  s.patchJob(g.id,{status:'generating',checkpoint:{version:2,steps:{writer:{article:'preserve'}}}});s.patchJob(p.id,{status:'publishing',publications:{naver:{status:'running'}}});s.patchJob(ready.id,{status:'ready',result:{article:'ready draft'}});
  const reopened=new Store(root);assert.equal(reopened.job(g.id).status,'failed');assert.equal(reopened.job(g.id).checkpoint.steps.writer.article,'preserve');assert.equal(reopened.job(p.id).status,'uncertain');assert.equal(reopened.job(ready.id).result.article,'ready draft');
});
test('corrupt storage is surfaced instead of silently overwritten',()=>{const root=temp();fs.writeFileSync(path.join(root,'workspace.json'),'{bad');assert.throws(()=>new Store(root),/저장 파일/);assert.equal(fs.readFileSync(path.join(root,'workspace.json'),'utf8'),'{bad');});
test('immediate mode completes the full list then repeats without a delay',async()=>{
  const s=new Store(temp()),seen=[];let q;q=new Scheduler(s,async id=>{seen.push(s.job(id).form.keyword);s.patchJob(id,{status:'ready'});if(seen.length===4)q.stop();});
  q.start([{keyword:'A'},{keyword:'B'}],{repeatMode:'once'});await until(()=>!q.active && seen.length===4);assert.deepEqual(seen,['A','B','A','B']);assert.equal(s.data.queue.running,false);assert.equal(q.timer,null);
});
test('same category can hold independent purposes, be reordered and restored from deleted history',async()=>{
  const s=new Store(temp()),c=new Controller(s,bridge),a=await c.run('account.save',{blogId:'purpose_blog'});
  const first=await c.run('item.save',{accountId:a.id,category:'여행',categoryId:'3',keyword:'캠핑 준비',publishPurpose:'체크리스트',userWritingPrompt:'친근하게'});
  const second=await c.run('item.save',{accountId:a.id,category:'여행',categoryId:'3',keyword:'캠핑 후기',publishPurpose:'경험 공유',userWritingPrompt:'솔직하게'});
  assert.notEqual(first.id,second.id);assert.deepEqual(c.itemForms(a.id,s.data.preferences).map(f=>f.publishPurpose),['체크리스트','경험 공유']);
  await c.run('item.reorder',{accountId:a.id,ids:[second.id,first.id]});assert.deepEqual(c.itemForms(a.id,s.data.preferences).map(f=>f.keyword),['캠핑 후기','캠핑 준비']);
  await c.run('item.remove',{id:second.id});assert.equal(c.snapshot().items.find(i=>i.id===second.id).archivedAt?.length>0,true);assert.deepEqual(c.itemForms(a.id,s.data.preferences).map(f=>f.keyword),['캠핑 준비']);
  const copied=await c.run('item.save',{accountId:a.id,category:second.category,categoryId:second.categoryId,keyword:second.keyword,publishPurpose:second.publishPurpose});assert.notEqual(copied.id,second.id);
  await c.run('item.archive.delete',{accountId:a.id,id:second.id});assert.equal(c.snapshot().items.some(i=>i.id===second.id),false);
});
test('saved category settings from the previous structure become visible authoring items',()=>{
  const root=temp(),s=new Store(root);s.data.accounts.push({id:'old-account',blogId:'old_blog',categories:[{id:'c1',name:'여행',keyword:'첫 여행',publishPurpose:'안내'},{id:'c2',name:'여행',keyword:'여행 후기',publishPurpose:'경험'}]});s.data.itemsMigrated=false;s.save();
  const migrated=new Store(root);assert.deepEqual(migrated.data.items.map(i=>i.keyword),['첫 여행','여행 후기']);assert.equal(migrated.data.items[1].publishPurpose,'경험');
  const again=new Store(root);assert.equal(again.data.items.length,2);
});
test('stop completes current job and marks the rest skipped',async()=>{
  const s=new Store(temp());let release;const q=new Scheduler(s,async id=>{s.patchJob(id,{status:'generating'});await new Promise(r=>release=r);s.patchJob(id,{status:'ready'});});
  const ids=q.start([{keyword:'A'},{keyword:'B'}],{repeatMode:'repeat'});q.stop();release();await until(()=>!q.active);assert.equal(s.job(ids[0]).status,'ready');assert.equal(s.job(ids[1]).status,'skipped');assert.equal(s.data.queue.running,false);
});
test('one failed item records the cause and continues with the next item',async()=>{const s=new Store(temp()),seen=[];let q;q=new Scheduler(s,async id=>{const keyword=s.job(id).form.keyword;seen.push(keyword);if(keyword==='A')throw Error('AI 연결 실패');s.patchJob(id,{status:'ready'});q.stop();});const ids=q.start([{keyword:'A'},{keyword:'B'}],{repeatMode:'repeat'});await until(()=>!q.active&&seen.length===2);assert.deepEqual(seen,['A','B']);assert.equal(s.job(ids[0]).status,'failed');assert.match(s.job(ids[0]).error,/AI 연결 실패/);assert.equal(s.job(ids[1]).status,'ready');});
test('all failed items stop repeat automatically without a confirmation',async()=>{const s=new Store(temp()),seen=[];const q=new Scheduler(s,async id=>{seen.push(id);throw Error('인증 실패');});q.start([{},{}],{repeatMode:'once'});await until(()=>!s.data.queue.running);assert.equal(seen.length,2);assert.match(s.data.queue.reason,/모든 아이템/);assert.equal(s.data.jobs.every(j=>j.status==='failed'),true);});
test('exhausted duplicate topics are skipped and stop a repeating list without an error status',async()=>{const s=new Store(temp()),q=new Scheduler(s,async()=>{throw Object.assign(new Error('기존 소재와 중복'),{code:'NO_NEW_TOPIC'});});q.start([{keyword:'온도'}],{repeatMode:'once'});await until(()=>!s.data.queue.running);assert.equal(s.data.jobs[0].status,'skipped');assert.match(s.data.queue.reason,/새로운 소재/);});
test('no-repeat mode runs every item once and stops without scheduling another cycle',async()=>{const s=new Store(temp()),seen=[];const q=new Scheduler(s,async id=>{seen.push(s.job(id).form.keyword);s.patchJob(id,{status:'ready'});});const ids=q.start([{keyword:'A'},{keyword:'B'}],{repeatMode:'none'});await until(()=>!s.data.queue.running);assert.deepEqual(seen,['A','B']);assert.equal(s.data.queue.repeat,false);assert.equal(s.data.queue.nextRunAt,null);assert.equal(s.data.jobs.length,2);assert.equal(ids.length,2);assert.match(s.data.queue.reason,/한 번씩/);});
test('different blog queues run concurrently while a third waits for the shared limit',async()=>{
  const store=new Store(temp()),started=[],release=new Map();
  const pool=new SchedulerPool(store,async id=>{const accountId=store.job(id).form.accountId;started.push(accountId);store.patchJob(id,{status:'generating'});await new Promise(resolve=>release.set(accountId,resolve));store.patchJob(id,{status:'ready'});},2);
  for(const accountId of ['a','b','c'])pool.start(accountId,[{accountId,keyword:accountId}],{repeatMode:'none'});
  await until(()=>started.length===2);assert.deepEqual(started,['a','b']);assert.equal(pool.running,2);assert.equal(store.data.queues.c.running,true);
  pool.stop('a');assert.equal(store.data.queues.a.running,false);assert.equal(store.data.queues.b.running,true);
  release.get('a')();await until(()=>started.length===3);assert.equal(started[2],'c');
  release.get('b')();release.get('c')();await until(()=>!store.data.queues.b.running && !store.data.queues.c.running);
  assert.equal(store.data.jobs.length,3);
});
test('stopping a profile waiting for a worker never starts its queued browser job',async()=>{
  const store=new Store(temp()),started=[],release=[];
  const pool=new SchedulerPool(store,async id=>{started.push(store.job(id).form.accountId);store.patchJob(id,{status:'generating'});await new Promise(resolve=>release.push(resolve));store.patchJob(id,{status:'ready'});},2);
  pool.start('a',[{accountId:'a'}],{repeatMode:'none'});pool.start('b',[{accountId:'b'}],{repeatMode:'none'});
  const [waiting]=pool.start('c',[{accountId:'c'}],{repeatMode:'none'});
  await until(()=>started.length===2);pool.stop('c');assert.equal(store.job(waiting).status,'skipped');
  release[0]();release[1]();await until(()=>pool.running===0);
  assert.deepEqual(started,['a','b']);assert.equal(store.job(waiting).status,'skipped');
});
test('completed one-time forms are not scheduled again',async()=>{const s=new Store(temp());let q,seen=0;q=new Scheduler(s,async id=>{seen++;s.patchJob(id,{status:'done'});s.data.queue.forms=s.data.queue.forms.filter(f=>f.itemId!==s.job(id).form.itemId);s.save();});q.start([{itemId:'one-off',copySourceJobId:'source'}],{repeatMode:'once'});await until(()=>!s.data.queue.running);assert.equal(seen,1);assert.equal(s.data.jobs.length,1);assert.match(s.data.queue.reason,/일회용 아이템/);});
test('restart skips interrupted current job and keeps the queued next item',()=>{const root=temp(),s=new Store(root),a=s.addJob({keyword:'A'}),b=s.addJob({keyword:'B'});s.patchJob(a.id,{status:'generating'});s.data.queue={running:true,ids:[a.id,b.id],index:0,forms:[a.form,b.form],minutes:5,cycleFailures:0};s.save();const restarted=new Store(root);assert.equal(restarted.job(a.id).status,'failed');assert.equal(restarted.job(b.id).status,'queued');assert.equal(restarted.data.queue.index,1);assert.equal(restarted.data.queue.running,true);});
test('restarted engine automatically runs the next queued item',async()=>{const root=temp(),s=new Store(root),a=s.addJob({keyword:'A'}),b=s.addJob({keyword:'B'});s.patchJob(a.id,{status:'generating'});s.data.queue={running:true,ids:[a.id,b.id],index:0,forms:[a.form,b.form],minutes:5,cycleFailures:0};s.save();const restarted=new Store(root),seen=[];const scheduler=new Scheduler(restarted,async id=>{seen.push(restarted.job(id).form.keyword);restarted.patchJob(id,{status:'ready'});scheduler.stop();});scheduler.recover();await until(()=>seen.length===1);assert.deepEqual(seen,['B']);assert.equal(restarted.job(a.id).status,'failed');assert.equal(restarted.job(b.id).status,'ready');});
test('restarted engine does not count a completed item as a failure',()=>{const root=temp(),s=new Store(root),a=s.addJob({keyword:'A'}),b=s.addJob({keyword:'B'});s.patchJob(a.id,{status:'done'});s.data.queue={running:true,ids:[a.id,b.id],index:0,forms:[a.form,b.form],minutes:0,cycleFailures:0};s.save();const restarted=new Store(root);assert.equal(restarted.data.queue.index,1);assert.equal(restarted.data.queue.cycleFailures,0);});
test('legacy single queue migrates to its blog and resumes beside another blog queue',async()=>{
  const root=temp(),store=new Store(root),a=store.addJob({accountId:'a',keyword:'A'}),b=store.addJob({accountId:'a',keyword:'B'}),c=store.addJob({accountId:'c',keyword:'C'});
  store.patchJob(a.id,{status:'generating'});
  store.data.queue={running:true,ids:[a.id,b.id],index:0,forms:[a.form,b.form],repeat:false,minutes:0,cycleFailures:0};
  store.data.queues.c={running:true,ids:[c.id],index:0,forms:[c.form],repeat:false,minutes:0,cycleFailures:0};store.save();
  const reopened=new Store(root),seen=[],pool=new SchedulerPool(reopened,async id=>{seen.push(reopened.job(id).form.accountId);reopened.patchJob(id,{status:'ready'});});
  assert.equal(reopened.data.queue,null);assert.equal(reopened.data.queues.a.index,1);assert.equal(reopened.job(a.id).status,'failed');
  pool.recover();await until(()=>!reopened.data.queues.a.running && !reopened.data.queues.c.running);
  assert.deepEqual(new Set(seen),new Set(['a','c']));assert.equal(reopened.job(b.id).status,'ready');assert.equal(reopened.job(c.id).status,'ready');
});
test('repeat schedules from batch completion and stop clears it',async()=>{const s=new Store(temp()),q=new Scheduler(s,async id=>s.patchJob(id,{status:'ready'}));q.start([{}],{repeatMode:'repeat',repeatMinutes:5});await until(()=>Boolean(s.data.queue.nextRunAt));const wait=Date.parse(s.data.queue.nextRunAt)-Date.now();assert.ok(wait>290000&&wait<=300000);q.stop();assert.equal(s.data.queue.nextRunAt,null);});
test('item interval waits between items while full-list repeat has its own interval',async()=>{const s=new Store(temp()),q=new Scheduler(s,async id=>s.patchJob(id,{status:'ready'}));const ids=q.start([{keyword:'A'},{keyword:'B'}],{itemIntervalMinutes:2,repeatMode:'repeat',repeatMinutes:5});await until(()=>Boolean(s.data.queue.nextItemAt));assert.equal(s.data.queue.index,1);assert.equal(s.job(ids[1]).status,'queued');assert.equal(s.data.queue.nextRunAt,null);assert.equal(s.data.queue.itemMinutes,2);assert.equal(s.data.queue.minutes,5);q.stop();assert.equal(s.data.queue.nextItemAt,null);});
test('API keeps explicit one-shot and mini prompt in the immutable job form',async()=>{
  const s=new Store(temp()),c=new Controller(s,bridge);const a=await c.run('account.save',{blogId:'example',label:'Example'});const category=await c.run('category.save',{accountId:a.id,name:'여행',remoteId:'12',keyword:'캠핑'});
  const form=c.form(a,category,{...s.data.preferences,userWritingPrompt:'초보자에게 친근하게',mode:'draft'});assert.equal(form.userWritingPrompt,'초보자에게 친근하게');assert.equal(form.publishVisibility,'draft');assert.equal(form.categoryId,'12');assert.equal(form.repeatMode,'once');
  const j=s.addJob(form);category.keyword='changed';assert.equal(j.form.keyword,'캠핑');s.patchJob(j.id,{status:'uncertain'});await assert.rejects(c.run('job.resume',{id:j.id}),/실패한 작업/);await assert.rejects(c.run('job.model',{id:j.id}),/지원하지 않는/);await assert.rejects(c.run('job.verify',{id:j.id}),/지원하지 않는/);
});
test('framing handles chunk boundaries, Korean, and multiple messages',async()=>{
  const decoder=new Decoder(),rows=[];decoder.on('data',x=>rows.push(x));const wire=Buffer.concat([encode({id:1,text:'네이버'}),encode({id:2,text:'확장'})]);
  for(let i=0;i<wire.length;i+=3)decoder.write(wire.subarray(i,i+3));decoder.end();assert.deepEqual(rows,[{id:1,text:'네이버'},{id:2,text:'확장'}]);
});
test('oversized native message is rejected',async()=>{const decoder=new Decoder(),error=new Promise(resolve=>decoder.once('error',resolve));const header=Buffer.alloc(4);header.writeUInt32LE(1024*1024+1);decoder.write(header);assert.match((await error).message,/length/);});
test('category IDs remain stable while names can coincide',()=>{const {uniqueCategories}=require('../extension/categories');assert.deepEqual(uniqueCategories([{id:'0',name:'전체'},{id:'3',name:'여행'},{id:'3',name:'duplicate'},{id:'4',name:'여행'},{id:'javascript',name:'bad'}]),[{id:'3',name:'여행'},{id:'4',name:'여행'}]);});
test('keyword lanes retain structured contract and prefer less-used topics',()=>{const {keywordPlan}=require('../engine/generation');const p=keywordPlan('캠핑, 여행, 캠핑',[{topic_lane:'캠핑'}]);assert.deepEqual(p.lanes,[{index:1,phrase:'캠핑'},{index:2,phrase:'여행'}]);assert.equal(p.recommended[0].phrase,'여행');});
test('merged research sources keep stable unique IDs across search rounds',()=>{const {mergeSearchResults}=require('../engine/generation');const a={sourceId:'naver-1',url:'https://blog.naver.com/alpha/123',excerpt:'A'},b={sourceId:'naver-1',url:'https://blog.naver.com/beta/456',excerpt:'B'};const first=mergeSearchResults([a],[]),second=mergeSearchResults([b],first);assert.notEqual(second[0].sourceId,second[1].sourceId);assert.equal(second.find(s=>s.url===a.url).sourceId,first[0].sourceId);assert.equal(mergeSearchResults([a],second).length,2);});
test('partial cross-publication resumes only the unfinished platform',async()=>{const {publishSequence}=require('../vendor/blogauto/src/lib/publishSequence');let n=0,t=0;const result=await publishSequence({tistoryBlogId:'example',publishToTistoryAfterNaver:true,publications:{naver:{status:'done',published:true,url:'https://blog.naver.com/example/1'}}},{save:()=>{},naver:()=>n++,tistory:()=>{t++;return {published:true,url:'https://example.tistory.com/1'};}});assert.equal(n,0);assert.equal(t,1);assert.equal(result.publications.tistory.status,'done');});
test('uncertain publication never resubmits',async()=>{const {publishSequence}=require('../vendor/blogauto/src/lib/publishSequence');let called=false;await assert.rejects(publishSequence({publications:{naver:{status:'uncertain'}}},{save:()=>{},naver:()=>called=true}),e=>e.code==='PUBLISH_UNCERTAIN');assert.equal(called,false);});
