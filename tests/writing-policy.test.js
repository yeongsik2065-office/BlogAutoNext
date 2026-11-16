const test=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
const {Store}=require('../engine/store');const {Controller}=require('../engine/controller');
const {normalizeWritingPolicy,narrativeModes,evidenceModes}=require('../vendor/blogauto/src/lib/writingPolicy');
const prompts=require('../vendor/blogauto/src/lib/generationPrompts');
const {evidenceIssue}=require('../vendor/blogauto/src/lib/generationPipeline');
const bridge={snapshot:()=>({connected:false}),revoke:()=>{}};
test('writing choices survive persistence, archive/import and generation forms',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'blogauto-writing-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const store=new Store(root),c=new Controller(store,bridge);
  const source=await c.run('account.save',{blogId:'source'}),target=await c.run('account.save',{blogId:'target'});
  target.remoteCategories=[{id:'7',name:'대상'}];
  for(const narrativeMode of narrativeModes)for(const evidenceMode of evidenceModes){
    const item=await c.run('item.save',{accountId:source.id,category:'원본',keyword:'창문 관리',narrativeMode,evidenceMode});
    const form=c.itemForms(source.id,store.data.preferences).find(f=>f.itemId===item.id);
    assert.equal(form.narrativeMode,narrativeMode);assert.equal(form.evidenceMode,evidenceMode);assert.equal(form.trustBlogAsSource,evidenceMode==='source');
    await c.run('item.remove',{id:item.id});
    const imported=await c.run('item.import',{accountId:target.id,sourceAccountId:source.id,sourceItemId:item.id,targetCategory:'대상'});
    assert.equal(imported.narrativeMode,narrativeMode);assert.equal(imported.evidenceMode,evidenceMode);
  }
  const reread=new Store(root);assert.equal(reread.data.items.length,24);
  assert.equal(reread.data.items.at(-1).narrativeMode,'fiction');assert.equal(reread.data.items.at(-1).evidenceMode,'source');
  await assert.rejects(c.run('item.save',{accountId:source.id,category:'원본',keyword:'주제',narrativeMode:'invalid'}),/서술 방식/);
  await assert.rejects(c.run('item.save',{accountId:source.id,category:'원본',keyword:'주제',evidenceMode:'invalid'}),/근거 기준/);
});
test('legacy source-only settings migrate and explicit choices override the old checkbox',async t=>{
  assert.deepEqual(normalizeWritingPolicy({}),{narrativeMode:'explain',evidenceMode:'standard',trustBlogAsSource:false});
  assert.equal(normalizeWritingPolicy({trustBlogAsSource:true}).evidenceMode,'source');
  assert.equal(normalizeWritingPolicy({evidenceMode:'strict',trustBlogAsSource:true}).trustBlogAsSource,false);
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'blogauto-writing-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const s=new Store(root);s.data.items=[{id:'legacy',trustBlogAsSource:true,archivedAt:'2026-01-01'}];s.save();
  const migrated=new Store(root).data.items[0];assert.equal(migrated.evidenceMode,'source');assert.equal(migrated.narrativeMode,'explain');assert.ok(migrated.archivedAt);
});
test('all twelve selections reach research, writer and reviewer consistently',()=>{
  for(const narrativeMode of narrativeModes)for(const evidenceMode of evidenceModes){
    const options={jobDir:'.',narrativeMode,evidenceMode,includeTitleImage:false,maxBodyImages:0,writerResult:{article:'본문'},userWritingPrompt:'초보자의 관점'};
    for(const build of [prompts.researchPrompt,prompts.writerPrompt,prompts.reviewPrompt]){
      const prompt=build(options);assert.ok(prompt.includes(`선택된 작성 설정: ${narrativeMode} / ${evidenceMode}`));
      assert.equal(prompt.includes('USER-SELECTED SOURCE-ONLY MODE'),evidenceMode==='source');
      if(narrativeMode==='fiction')assert.ok(prompt.includes('가상 장면 자체를 실제 경험의 근거 부족으로 반려하거나 검색하지 않는다'));
    }
  }
});
test('flexible narrative does not bypass factual evidence validation',()=>{
  const research={searchNeed:'normal',factBased:true,factChecks:[{essential:true,supported:false,sourceIds:['s1'],claim:'효과'}]};
  const sources=[{sourceId:'s1',excerpt:'원문'}];
  assert.match(evidenceIssue(research,sources,{narrativeMode:'fiction',evidenceMode:'practical'}),/핵심 주장/);
  assert.equal(evidenceIssue(research,sources,{evidenceMode:'source'}),'');
  assert.match(evidenceIssue(research,[],{evidenceMode:'source'}),/원문/);
});
