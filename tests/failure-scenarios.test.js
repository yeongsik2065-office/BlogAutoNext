const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {generate}=require('../vendor/blogauto/src/lib/generationPipeline');
const {articleCharacterCount}=require('../vendor/blogauto/src/lib/articleRequirements');
const {writerOutputIssueReason,mainReviewPassIssueReason}=require('../vendor/blogauto/src/lib/codexRunner')._private;

const blog={sourceId:'source-blog',url:'https://blog.naver.com/example/123456789',title:'현장 기록',excerpt:'창문과 습도 상태를 비교한 기록입니다. '.repeat(20)};
const web={sourceId:'source-web',url:'https://example.org/guide',title:'관리 안내',excerpt:'상황별 점검 순서를 설명한 안내입니다. '.repeat(20)};
const research=(overrides={})=>({status:'PASS',finalTitle:'모의 점검 글',searchNeed:'skip',factBased:false,novelty:{duplicate:false,reason:'새 주제'},...overrides});
const writer=(article='가'.repeat(2200),citations=[],overrides={})=>({status:'success',title:'모의 점검 글',article,citations,bodyImages:[],...overrides});
const review=(overrides={})=>({status:'PASS',failureReason:'',articleAnswersTitle:true,topicPreserved:true,factualityPass:true,sourceUsePass:true,riskExpressionPass:true,publishable:true,humanizerDecisions:[],issues:[],revisionInstructions:[],...overrides});

test('writer image numbering is repaired before the structural validation stage',async()=>{
  const {normalizeImagePlan}=require('../vendor/blogauto/src/lib/imagePlanRepair');
  const {writerImageContractIssueReason}=require('../vendor/blogauto/src/lib/codexRunner')._private;
  const article='[SECTION - 준비]\n  [image insert- 1]\n'+('가'.repeat(1000))+'\n[SECTION - 관리]\n[IMAGE INSERT - 1]\n'+('나'.repeat(1000));
  const written=writer(article,[],{bodyImages:[{sequence:1,sectionHeading:'준비',prompt:'준비 이미지'},{sequence:1,sectionHeading:'관리',prompt:'관리 이미지'}]});
  let writers=0;
  const deps={bodyImageLimit:()=>0,researchPrompt:()=>'',writerPrompt:()=>'',writerRetry:()=>'',reviewPrompt:()=>'',writerIssue:()=>'',imagePromptIssue:writerImageContractIssueReason,normalizeImagePlan,reviewIssue:()=>'',runTask:async({agent})=>{
    if(agent==='research')return research();if(agent==='writer'){writers++;return written;}if(agent==='humanizer')return {status:'success',edits:[]};if(agent==='main')return review();throw Error('unexpected');
  }};
  const result=await generate({jobDir:fs.mkdtempSync(path.join(os.tmpdir(),'image-repair-')),topicMode:'manual',includeTitleImage:false,maxBodyImages:10,searchResults:[]},()=>{},deps);
  assert.equal(result.status,'success',result.failureReason);assert.equal(writers,1);assert.deepEqual(result.bodyImages.map(x=>x.sequence),[1,2]);
});

test('resume reuses research after a writer crash and calls the failed writer again',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'blogauto-resume-stages-'));let saved,crash=true;const calls={research:0,writer:0};
  const deps={bodyImageLimit:()=>0,researchPrompt:()=>'',writerPrompt:()=>'',writerRetry:()=>'',reviewPrompt:()=>'',writerIssue:()=>'',imagePromptIssue:()=>'',reviewIssue:()=>'',runTask:async({agent})=>{
    if(agent==='research'){calls.research++;return research();}
    if(agent==='writer'){calls.writer++;if(crash)throw Error('writer crash');return writer();}
    if(agent==='humanizer')return {status:'success',edits:[]};
    if(agent==='main')return review();
    throw Error('unexpected agent');
  }};
  const options={jobDir:root,topicMode:'manual',includeTitleImage:false,maxBodyImages:0,searchResults:[],onGenerationCheckpoint:value=>{saved=value;}};
  await assert.rejects(generate(options,()=>{},deps),/writer crash/);assert.equal(calls.research,1);
  crash=false;const result=await generate({...options,generationCheckpoint:saved},()=>{},deps);
  assert.equal(result.status,'success',result.failureReason);assert.equal(calls.research,1);assert.equal(calls.writer,2);
});

async function simulate({researchRows=[research()],writerRows=[writer()],reviewRows=[review()],sources=[],search,options={},imageFailure,humanizerFailure}={}){
  const calls={research:0,writer:0,main:0,search:0,image:0};
  const logs=[];
  const next=(agent,rows)=>{const index=calls[agent]++;if(index>=rows.length)throw Error(`${agent} mock response exhausted`);return structuredClone(rows[index]);};
  const deps={
    bodyImageLimit:()=>0,researchPrompt:()=>'',researchRetry:()=>'',writerPrompt:()=>'',writerRetry:()=>'',reviewPrompt:()=>'',
    writerIssue:writerOutputIssueReason,imagePromptIssue:()=>'',reviewIssue:mainReviewPassIssueReason,
    imageIssue:()=> '이미지 생성 필요',imagePrompt:()=>'',pendingImages:result=>result,mergeImages:(_old,fresh)=>fresh,applyImages:result=>result,
    runTask:async({agent})=>{
      if(agent==='research')return next('research',researchRows);
      if(agent==='writer')return next('writer',writerRows);
      if(agent==='main')return next('main',reviewRows);
      if(agent==='humanizer'){if(humanizerFailure)throw humanizerFailure;return {status:'success',edits:[]};}
      if(agent==='image'){calls.image++;throw imageFailure || Error('Unexpected image request');}
      throw Error(`Unexpected agent ${agent}`);
    }
  };
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'blogauto-failure-scenario-'));
  const result=await generate({jobDir:root,topicMode:'manual',includeTitleImage:false,maxBodyImages:0,searchResults:sources,
    onSearchNeeded:search?async(...args)=>{calls.search++;return search(...args)}:undefined,...options},message=>logs.push(message),deps);
  return {result,calls,logs};
}

test('mock 1: a valid 1814-character draft survives a midpoint-only review rejection',async()=>{
  const {result,calls}=await simulate({writerRows:[writer('가'.repeat(1814))],reviewRows:[review({status:'REVISION',failureReason:'본문 글자 수가 최소치에 가까워 2,400자 목표에 미달합니다.',publishable:false,issues:['본문 분량이 목표에 가깝지 않습니다.']})]});
  assert.equal(result.status,'success',result.failureReason);assert.equal(calls.writer,1);assert.equal(articleCharacterCount(result.article),1814);
});

test('mock 2: blog-only citations do not require a public references section',async()=>{
  const {result,calls}=await simulate({sources:[blog],researchRows:[research({factBased:true,factChecks:[{claim:'관찰 기록',sourceIds:[blog.sourceId],essential:true,supported:true}]})],
    writerRows:[writer('가'.repeat(2200),[{sourceId:blog.sourceId,url:blog.url,sourceKind:'blog'}])],
    reviewRows:[review({status:'REVISION',sourceUsePass:false,publishable:false,failureReason:'본문 하단에 [SECTION - 참고자료]와 출처 URL이 없습니다.',issues:['참고자료 URL 목록이 없습니다.']})]});
  assert.equal(result.status,'success',result.failureReason);assert.equal(calls.writer,1);assert.ok(!result.article.includes('[SECTION - 참고자료]'));
});

test('mock 3: three short drafts receive a fourth measured-length repair',async()=>{
  const lengths=[1396,1694,1723,2200];
  const {result,calls}=await simulate({writerRows:lengths.map(n=>writer('가'.repeat(n)))});
  assert.equal(result.status,'success',result.failureReason);assert.equal(calls.writer,4);assert.equal(articleCharacterCount(result.article),2200);
});

test('mock 4: duplicate first subject is replaced by a distinct subject',async()=>{
  const {result,calls}=await simulate({researchRows:[research({status:'REVISION',novelty:{duplicate:true,reason:'기존 글과 같음'}}),research({finalTitle:'새로운 점검 글'})],options:{topicMode:'auto'}});
  assert.equal(result.status,'success',result.failureReason);assert.equal(calls.research,2);assert.equal(calls.writer,1);
});

test('mock 5: three duplicate subjects stop without creating an article',async()=>{
  const duplicate=()=>research({status:'REVISION',novelty:{duplicate:true,reason:'기존 글과 같음'}});
  const {result,calls}=await simulate({researchRows:[duplicate(),duplicate(),duplicate()],options:{topicMode:'auto'}});
  assert.equal(result.status,'duplicate_retry');assert.equal(calls.research,3);assert.equal(calls.writer,0);
});

test('rewrite permission lets the same subject and title reach the writer',async()=>{
  const {result,calls}=await simulate({researchRows:[research({novelty:{duplicate:true,reason:'기존 글과 같음'}})],options:{allowRewrite:true,publishedTopics:[{title:'모의 점검 글'}],onFinalTitleCandidate:()=>({duplicate:true})}});
  assert.equal(result.status,'success',result.failureReason);assert.equal(calls.writer,1);
});

test('mock 6: a wrong source ID is repaired before review',async()=>{
  const cite=(sourceId)=>[{sourceId,url:web.url,sourceKind:'web'}];
  const article='가'.repeat(2200)+'\n[SECTION - 참고자료]\n참고 1: 관리 안내\n'+web.url;
  const {result,calls}=await simulate({sources:[web],researchRows:[research({factBased:true,factChecks:[{claim:'점검 순서',sourceIds:[web.sourceId],essential:true,supported:true}]})],
    writerRows:[writer(article,cite('wrong-id')),writer(article,cite(web.sourceId))]});
  assert.equal(result.status,'success',result.failureReason);assert.equal(calls.writer,2);assert.equal(calls.main,1);
});

test('mock 7: a missing non-blog reference URL is repaired before review',async()=>{
  const citations=[{sourceId:web.sourceId,url:web.url,sourceKind:'web'}];
  const {result,calls}=await simulate({sources:[web],researchRows:[research({factBased:true,factChecks:[{claim:'점검 순서',sourceIds:[web.sourceId],essential:true,supported:true}]})],
    writerRows:[writer('가'.repeat(2200),citations),writer('가'.repeat(2200)+'\n[SECTION - 참고자료]\n참고 1: 관리 안내\n'+web.url,citations)]});
  assert.equal(result.status,'success',result.failureReason);assert.equal(calls.writer,2);assert.ok(result.article.includes(web.url));
});

test('mock 8: missing research evidence is retrieved and then used',async()=>{
  const {result,calls}=await simulate({researchRows:[research({status:'REVISION',searchNeed:'normal',searchQueries:['창틀 결로 원인'],factBased:true}),
    research({factBased:true,factChecks:[{claim:'점검 순서',sourceIds:[web.sourceId],essential:true,supported:true}]})],
    search:async()=>({searchResults:[web],sourceQuality:{status:'available'}}),
    writerRows:[writer('가'.repeat(2200)+'\n[SECTION - 참고자료]\n참고 1: 관리 안내\n'+web.url,[{sourceId:web.sourceId,url:web.url,sourceKind:'web'}])]});
  assert.equal(result.status,'success',result.failureReason);assert.equal(calls.search,1);assert.equal(calls.research,2);
});

test('mock 9: no new readable evidence stops boundedly without writing',async()=>{
  const {result,calls}=await simulate({researchRows:[research({status:'REVISION',searchNeed:'normal',searchQueries:['읽을 수 없는 근거'],factBased:true})],
    search:async()=>({searchResults:[],sourceQuality:{status:'insufficient'}})});
  assert.equal(result.status,'failed');assert.equal(result.retrievalStopped,true);assert.equal(calls.search,1);assert.equal(calls.writer,0);
});

test('mock 10: factual contradiction remains a hard review failure',async()=>{
  const {result,calls}=await simulate({reviewRows:[review({status:'BLOCK',failureReason:'원문과 반대되는 핵심 주장입니다.',factualityPass:false,publishable:false})]});
  assert.equal(result.status,'failed');assert.equal(result.failurePhase,'main_review');assert.equal(calls.writer,1);
});

test('mock 11: image quota failure preserves the draft and prevents publishing',async()=>{
  const {result,calls}=await simulate({options:{includeTitleImage:true},writerRows:[writer('가'.repeat(2200),[],{titleImagePrompt:'창틀 점검 장면'})],
    imageFailure:Object.assign(new Error('Codex 사용량 한도에 도달했습니다.'),{code:'CODEX_USAGE_LIMIT'})});
  assert.equal(result.status,'success');assert.equal(result.publishable,false);assert.equal(calls.image,1);assert.equal(articleCharacterCount(result.article),2200);
  assert.match(result.notes.join(' '),/사용량 한도/);
});

test('mock 12: a short first draft can receive a later factual wording correction',async()=>{
  const {result,calls}=await simulate({
    writerRows:[writer('가'.repeat(1594)),writer('고객에게 반복해서 들었습니다. '+'가'.repeat(1970)),writer('가'.repeat(2200))],
    reviewRows:[review({status:'REVISION',failureReason:'실제 고객 경험을 근거 없이 주장합니다.',factualityPass:false,publishable:false,
      issues:['제공되지 않은 고객 경험입니다.'],revisionInstructions:['경험을 주장하지 않는 업체 소개 문장으로 바꾸세요.']}),review()]
  });
  assert.equal(result.status,'success',result.failureReason);assert.equal(calls.writer,3);assert.equal(calls.main,2);
});

test('mock 13: an optional humanizer failure keeps the Writer draft and continues review',async()=>{
  const article='가'.repeat(2200);
  const {result,calls,logs}=await simulate({writerRows:[writer(article)],humanizerFailure:Error('윤문 중 문단 경계가 변경되었습니다.')});
  assert.equal(result.status,'success',result.failureReason);
  assert.equal(result.article,article);
  assert.equal(calls.main,1);
  assert.ok(logs.some(message=>message.includes('원본 보존')));
});
