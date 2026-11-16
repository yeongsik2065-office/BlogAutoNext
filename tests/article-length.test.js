const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {articleCharacterCount,articleLengthIssue,articleLengthInstruction,articleLengthRange}=require('../vendor/blogauto/src/lib/articleRequirements');
const {generate,reconcileMechanicalReview}=require('../vendor/blogauto/src/lib/generationPipeline');
const {Store}=require('../engine/store');
const {Controller}=require('../engine/controller');
const {writerPrompt,reviewPrompt}=require('../vendor/blogauto/src/lib/generationPrompts');

test('article count excludes references, markers, whitespace and link addresses',()=>{
  const article='[SECTION - 준비]\n하나 둘 [공식 안내](https://example.com/path) https://example.com/raw\n[IMAGE INSERT - 1]\n\n[SECTION - 참고자료]\n참고 1: 긴 자료 설명\nhttps://example.com/reference';
  assert.equal(articleCharacterCount(article),[...'준비하나둘공식안내'].length);
  assert.equal(articleCharacterCount('😀 가'),2);
});

test('default and custom article ranges are used by prompts and validation',()=>{
  assert.deepEqual(articleLengthRange(),{min:1800,max:3000});
  assert.match(articleLengthInstruction(),/2400자 안팎/);
  assert.match(articleLengthIssue({article:'가'.repeat(1688)}),/1800~3000자.*1688자/);
  assert.equal(articleLengthIssue({article:'가'.repeat(2200)}),'');
  const custom={articleMinCharacters:1200,articleMaxCharacters:1800};
  assert.match(articleLengthInstruction(custom),/1200~1800자.*1500자 안팎/);
  assert.equal(articleLengthIssue({article:'가'.repeat(1500)},custom),'');
  assert.match(articleLengthIssue({article:'가'.repeat(1900)},custom),/1200~1800자.*1900자/);
  assert.match(writerPrompt({jobDir:'.',maxBodyImages:0,includeTitleImage:false,...custom}),/1200~1800자로 작성한다/);
  assert.match(reviewPrompt({jobDir:'.',...custom}),/only mandatory length range is 1200~1800/);
});

test('review cannot turn a valid length target or blog-only references into a failure',()=>{
  const shared={status:'REVISION',articleAnswersTitle:true,topicPreserved:true,factualityPass:true,riskExpressionPass:true,publishable:false};
  const lengthReview={...shared,sourceUsePass:true,failureReason:'본문 글자 수가 1,814자로 최소치에 지나치게 가깝고 2,400자 목표에 미달합니다.',issues:['본문 분량이 최소 경계에 가깝습니다.']};
  const valid={article:'가'.repeat(1814),citations:[]};
  assert.equal(reconcileMechanicalReview(lengthReview,valid).review.status,'PASS');
  assert.equal(reconcileMechanicalReview(lengthReview,{...valid,article:'가'.repeat(1799)}).review.status,'REVISION');
  const sourceReview={...shared,sourceUsePass:false,failureReason:'본문 하단에 [SECTION - 참고자료]와 출처 URL이 없습니다.',issues:['참고자료 URL 목록이 없습니다.']};
  const blog={article:'가'.repeat(2200),citations:[{sourceKind:'blog',url:'https://blog.naver.com/example/123'}]};
  assert.equal(reconcileMechanicalReview(sourceReview,blog).review.status,'PASS');
  assert.equal(reconcileMechanicalReview(sourceReview,{...blog,citations:[{sourceKind:'web',url:'https://example.com/source'}]}).review.status,'REVISION');
});

test('authoring items persist distinct length ranges and reject invalid ranges',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'blogauto-length-item-'));
  const bridge={snapshot:()=>({connected:false}),revoke:()=>{}};
  const store=new Store(root),controller=new Controller(store,bridge);
  const account=await controller.run('account.save',{blogId:'length_blog'});
  const short=await controller.run('item.save',{accountId:account.id,category:'여행',keyword:'짧은 글',articleMinCharacters:900,articleMaxCharacters:1500});
  const normal=await controller.run('item.save',{accountId:account.id,category:'여행',keyword:'기본 글'});
  assert.deepEqual(controller.itemForms(account.id,store.data.preferences).map(f=>[f.articleMinCharacters,f.articleMaxCharacters]),[[900,1500],[1800,3000]]);
  assert.equal(short.articleMinCharacters,900);assert.equal(normal.articleMaxCharacters,3000);
  await assert.rejects(controller.run('item.save',{accountId:account.id,category:'여행',keyword:'잘못된 글',articleMinCharacters:3000,articleMaxCharacters:1800}),/본문 글자수/);
});

test('a third Writer call is reserved for measured length failure',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'blogauto-length-run-'));
  let writers=0;
  const lengths=[1680,1688,2200];
  const deps={
    bodyImageLimit:()=>0,researchPrompt:()=>'',writerPrompt:()=>'',writerRetry:()=>'',reviewPrompt:()=>'',
    writerIssue:articleLengthIssue,imagePromptIssue:()=>'',reviewIssue:()=>'',
    runTask:async({agent})=>{
      if(agent==='research')return {status:'PASS',finalTitle:'검증 주제',searchNeed:'skip',factBased:false};
      if(agent==='writer')return {status:'success',title:'검증 주제',article:'가'.repeat(lengths[writers++]),bodyImages:[],citations:[]};
      if(agent==='humanizer')return {status:'success',edits:[]};
      if(agent==='main')return {status:'PASS',articleAnswersTitle:true,topicPreserved:true,factualityPass:true,sourceUsePass:true,riskExpressionPass:true,publishable:true,humanizerDecisions:[]};
      throw Error('unexpected agent '+agent);
    }
  };
  const result=await generate({jobDir:root,topicMode:'manual',keyword:'검증',includeTitleImage:false,maxBodyImages:0,articleMinCharacters:1800,articleMaxCharacters:3000},()=>{},deps);
  assert.equal(result.status,'success',result.failureReason);assert.equal(writers,3);assert.equal(articleCharacterCount(result.article),2200);
});

test('one more measured-length repair can save a draft still short after three Writer calls',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'blogauto-length-fourth-'));
  const lengths=[1396,1694,1723,2200];let writers=0;
  const deps={bodyImageLimit:()=>0,researchPrompt:()=>'',writerPrompt:()=>'',writerRetry:()=>'',reviewPrompt:()=>'',writerIssue:articleLengthIssue,imagePromptIssue:()=>'',reviewIssue:()=>'',runTask:async({agent})=>{
    if(agent==='research')return {status:'PASS',finalTitle:'검증 주제',searchNeed:'skip',factBased:false};
    if(agent==='writer')return {status:'success',title:'검증 주제',article:'가'.repeat(lengths[writers++]),bodyImages:[],citations:[]};
    if(agent==='humanizer')return {status:'success',edits:[]};
    if(agent==='main')return {status:'PASS',articleAnswersTitle:true,topicPreserved:true,factualityPass:true,sourceUsePass:true,riskExpressionPass:true,publishable:true,humanizerDecisions:[]};
    throw Error('unexpected agent '+agent);
  }};
  const result=await generate({jobDir:root,topicMode:'manual',includeTitleImage:false,maxBodyImages:0},()=>{},deps);
  assert.equal(result.status,'success',result.failureReason);assert.equal(writers,4);assert.equal(articleCharacterCount(result.article),2200);
});

test('automatic research tries a different subject after a duplicate instead of stopping at one candidate',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'blogauto-novelty-retry-'));let researchCalls=0;
  const deps={bodyImageLimit:()=>0,researchPrompt:()=>'',writerPrompt:()=>'',writerRetry:()=>'',reviewPrompt:()=>'',writerIssue:()=>'',imagePromptIssue:()=>'',reviewIssue:()=>'',runTask:async({agent})=>{
    if(agent==='research')return ++researchCalls===1?{status:'REVISION',finalTitle:'기존 주제',novelty:{duplicate:true,reason:'이미 발행됨'},searchNeed:'skip'}:{status:'PASS',finalTitle:'새 주제',novelty:{duplicate:false,reason:'다른 관점'},searchNeed:'skip',factBased:false};
    if(agent==='writer')return {status:'success',title:'새 주제',article:'가'.repeat(2200),bodyImages:[],citations:[]};
    if(agent==='humanizer')return {status:'success',edits:[]};
    if(agent==='main')return {status:'PASS',articleAnswersTitle:true,topicPreserved:true,factualityPass:true,sourceUsePass:true,riskExpressionPass:true,publishable:true,humanizerDecisions:[]};
    throw Error('unexpected agent '+agent);
  }};
  const result=await generate({jobDir:root,topicMode:'auto',includeTitleImage:false,maxBodyImages:0},()=>{},deps);
  assert.equal(result.status,'success',result.failureReason);assert.equal(researchCalls,2);assert.equal(result.attempts[0].status,'duplicate_retry');
});

test('humanizer shortening below the minimum retains the valid Writer draft',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'blogauto-length-humanizer-'));
  const article='가'.repeat(2200);
  let reviewCalls=0;
  const deps={bodyImageLimit:()=>0,researchPrompt:()=>'',writerPrompt:()=>'',writerRetry:()=>'',reviewPrompt:()=>'',writerIssue:articleLengthIssue,imagePromptIssue:()=>'',reviewIssue:()=>'',runTask:async({agent})=>{
    if(agent==='research')return {status:'PASS',finalTitle:'검증 주제',searchNeed:'skip',factBased:false};
    if(agent==='writer')return {status:'success',title:'검증 주제',article,bodyImages:[]};
    if(agent==='humanizer')return {status:'success',edits:[{id:'b0',text:'가'.repeat(1600)}]};
    if(agent==='main'){reviewCalls++;return {status:'PASS',humanizerDecisions:[]};}
    throw Error('unexpected agent '+agent);
  }};
  const result=await generate({jobDir:root,topicMode:'manual',includeTitleImage:false,maxBodyImages:0},()=>{},deps);
  assert.equal(result.status,'success',result.failureReason);assert.equal(result.article,article);assert.equal(reviewCalls,1);
});
