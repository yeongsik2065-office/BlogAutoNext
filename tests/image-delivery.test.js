const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),os=require('node:os');
const {Store}=require('../engine/store'),{Controller}=require('../engine/controller'),base='../vendor/blogauto/src/lib/';
const pipeline=require(base+'generationPipeline'),original=pipeline.generate,bridgeLib=require(base+'extensionBridge');
const title='controlled test',bodyImages=[1,2,3].map(sequence=>({sequence,sectionHeading:'part'+sequence,prompt:'image'}));
const article=Array.from({length:28},(_,i)=>[4,10,17].includes(i)?'[SECTION - part'+([4,10,17].indexOf(i)+1)+']':[5,11,18].includes(i)?'[IMAGE INSERT - '+([5,11,18].indexOf(i)+1)+']':'words '.repeat(10)+i).join('\n');
const writer={status:'success',title,article,titleImagePrompt:'banner',titleImageText:['test'],bodyImages};

async function writeDraft(payload){
  const dir=path.join(__dirname,'../extension/automation');
  const bg=fs.readFileSync(path.join(dir,'background.js'),'utf8');
  const log=[],links=[],snap={title:'',blocks:[]};
  let checked=0,draft=false;
  const ctx=vm.createContext({
    ...require(dir+'/article-plan'),...require(dir+'/writer'),API:'http://test',AbortSignal,
    stored:async()=>({connection:{token:'mock'}}),chrome:{storage:{local:{set:async()=>{}}}},
    fetch:async url=>{
      const i=Number(new URL(url).searchParams.get('index'));
      const name=i===payload.titleImageIndex?payload.titleImageName:i===payload.endingImageIndex?payload.endingImageName:payload.bodyImages.find(x=>x.index===i).name;
      return {ok:true,json:async()=>({name})};
    },
    api:async(route,v)=>route==='/task/status'?{state:'running'}:log.push(v.message),
    command:async(_,key,args)=>{
      if(key==='snapshot')return structuredClone(snap);
      if(key==='title')snap.title=args.text;
      if(['paragraph','quote','image'].includes(key))snap.blocks.push({...args,id:snap.blocks.length+1,type:key});
      if(key==='imageLink'){
        links.push(args);
        if(links.length===1)throw Error('link failure');
      }
      if(key==='verify')checked=args.imageCount;
    },
    saveNaverDraft:()=>{draft=true}
  });
  vm.runInContext(bg.slice(bg.indexOf('async function publish(task)'),bg.indexOf('async function prepareFreshNaver(')),ctx);
  await ctx.publish({payload});
  return {log:log.join('\n'),links,snap,checked,draft};
}

test('a saved attached ending is the fifth image and a failed title link does not prevent linking the ending or saving',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ban-delivery-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const pic=fs.readFileSync(path.join(__dirname,'../extension/icons/icon-256.png'));
  t.mock.method(pipeline,'generate',(opts,log,deps)=>original(opts,log,{
    ...deps,writerIssue:()=>'',reviewIssue:()=>'',imagePromptIssue:()=>'',
    runTask:async({agent,options,imageRequest})=>{
      if(agent==='research')return {status:'PASS',finalTitle:title,searchNeed:'skip',factBased:false,novelty:{duplicate:false}};
      if(agent==='writer')return structuredClone(writer);
      if(agent==='main')return {status:'PASS',publishable:true,articleAnswersTitle:true,topicPreserved:true,factualityPass:true,sourceUsePass:true,riskExpressionPass:true,humanizerDecisions:[]};
      if(agent==='humanizer')return {status:'success',edits:[]};
      const b=imageRequest.bodyImages[0],file=path.join(options.jobDir,(b?.sequence||'banner')+'.png');fs.writeFileSync(file,pic);
      return b?{status:'success',bodyImages:[{...b,path:file,summaryVerified:true}]}:{status:'success',titleImagePath:file,titleImageVerified:true,bodyImages:[]};
    }
  }));
  const bridge=bridgeLib.configureBridge(root);
  bridge.snapshot=()=>({connected:true});
  let taskPayload,compatible=true;
  bridge.request=async(id,kind,payload)=>{
    if(kind==='session')return {status:'valid',editorBuild:'20261007.2',imageSlotsSupported:compatible};
    taskPayload=structuredClone(bridge.publicPayload({payload}));
    return {published:false,saved:true,verification:'draft-list',cleanupComplete:true,title,savedAt:'mock'};
  };
  const store=new Store(root),c=new Controller(store,bridge),a=await c.run('account.save',{blogId:'testonly'});
  const form={accountId:a.id,category:'test',keyword:'test',articleMinCharacters:800,articleMaxCharacters:1600};
  const slot={mode:'generate'},itemImages={title:{...slot,url:'tel:01012345678'},body:[slot,slot,slot],ending:{mode:'none'}};
  const it=await c.run('item.save',{...form,itemImages});
  const attachment=await c.run('attachment.upload',{name:'end.PNG',data:'data:image/png;base64,'+pic.toString('base64')});
  const change={id:it.id,...form,itemImages:{...itemImages,ending:{mode:'attach',attachment,url:'https://example.org/'}}};
  await c.run('item.save',change);
  const ctrl=new Controller(new Store(root),bridge),opts={accountId:a.id,preferences:{mode:'draft',repeatMode:'none'}};

  const form2=ctrl.itemForms(a.id,opts.preferences)[0];
  const j=ctrl.store.addJob({...form2,mode:'draft',publishVisibility:'draft'});
  await ctrl.execute(j.id);
  assert.equal(j.status,'done');
  assert.equal(j.imageProgress.expected,5);
  assert.equal(j.imageProgress.bodyImages.length,3);
  assert.ok(j.imageProgress.titleImagePath);
  for(const file of [j.imageProgress.endingImagePath,j.result.endingImagePath])assert.deepEqual(fs.readFileSync(file),pic);
  assert.match(j.events.map(e=>e.message).join('\n'),/총 5장 .*생성 4장 · 첨부 1장/);
  assert.equal(taskPayload.endingImageIndex,4);
  const {log,links,snap,checked,draft}=await writeDraft(taskPayload);
  assert.equal(snap.blocks.at(-1).name,taskPayload.endingImageName);
  assert.equal(snap.blocks.filter(b=>b.type==='image').length,5);
  assert.equal(checked,5);
  assert.equal(draft,true);
  assert.deepEqual(links.map(l=>l.url),['tel:01012345678','https://example.org/']);
  assert.match(log,/32\/32 · 마무리 이미지 입력 확인 완료/);
  assert.match(log,/대표 이미지 링크 적용 미확인.*link failure/);
  assert.match(log,/마무리 이미지 링크 설정 확인 완료/);
  await assert.rejects(writeDraft({...taskPayload,endingImageIndex:null}),/마무리 이미지가 전달되지/);
  compatible=false;
  const retry=ctrl.store.addJob(j.form);
  ctrl.store.patchJob(retry.id,{result:j.result,status:'ready'});
  await assert.rejects(ctrl.publish(retry),/마무리 이미지 지원/);
  assert.equal(retry.status,'ready');
});
