const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {generate}=require('../vendor/blogauto/src/lib/generationPipeline');
const { _private: images }=require('../vendor/blogauto/src/lib/codexRunner');

test('three images report a plan and checkpoint each verified image separately',async()=>{
  const jobDir=fs.mkdtempSync(path.join(os.tmpdir(),'blogauto-image-progress-'));
  const files=[0,1,2].map(index=>{const file=path.join(jobDir,`image-${index}.png`);fs.writeFileSync(file,Buffer.from('89504e470d0a1a0a','hex'));return file;});
  const writer={status:'success',title:'이미지 진행 점검',article:'가'.repeat(2200),titleImagePrompt:'대표 장면',titleImageText:['이미지 진행'],bodyImages:[{sequence:1,sectionHeading:'첫 단계',prompt:'첫 장면'},{sequence:2,sectionHeading:'둘째 단계',prompt:'둘째 장면'}]};
  const outputs=[{status:'success',titleImagePath:files[0],titleImageVerified:true,bodyImages:[]},
    {status:'success',bodyImages:[{sequence:1,sectionHeading:'첫 단계',path:files[1],summaryVerified:true}]},
    {status:'success',bodyImages:[{sequence:2,sectionHeading:'둘째 단계',path:files[2],summaryVerified:true}]}];
  const logs=[],checkpoints=[],requests=[];
  const deps={bodyImageLimit:()=>2,researchPrompt:()=>'',writerPrompt:()=>'',reviewPrompt:()=>'',writerIssue:()=>'',imagePromptIssue:()=>'',reviewIssue:()=>'',imagePrompt:args=>{requests.push(args);return '';},pendingImages:images.pendingImageWriterResult,mergeImages:images.mergeImageWorkerAttempts,imageIssue:images.imageWorkerContractIssueReason,applyImages:result=>result,
    runTask:async({agent})=>agent==='research'?{status:'PASS',finalTitle:'이미지 진행 점검',searchNeed:'skip',factBased:false,novelty:{duplicate:false,reason:'새 주제'}}:agent==='writer'?writer:agent==='main'?{status:'PASS',publishable:true,articleAnswersTitle:true,topicPreserved:true,factualityPass:true,sourceUsePass:true,riskExpressionPass:true,humanizerDecisions:[]}:agent==='humanizer'?{status:'success',edits:[]}:outputs.shift()};
  const result=await generate({jobDir,topicMode:'manual',includeTitleImage:true,maxBodyImages:2,searchResults:[],onImageProgress:checkpoint=>checkpoints.push(checkpoint)},message=>logs.push(message),deps);
  assert.equal(result.status,'success',result.failureReason);
  assert.equal(result.publishable,true);
  assert.match(logs.join('\n'),/총 3장 \(대표 1장 · 본문 2장\)/);
  assert.equal(requests.length,3);
  assert.deepEqual(requests.map(request=>request.resultFileName),['image-worker-result-1-title.json','image-worker-result-1-body-1.json','image-worker-result-1-body-2.json']);
  assert.equal(checkpoints.length,4);
  assert.deepEqual(checkpoints.map(checkpoint=>Number(Boolean(checkpoint.images?.titleImagePath))+(checkpoint.images?.bodyImages || []).length),[0,1,2,3]);
});

test('attached slots bypass generation while a middle and ending image are generated',async t=>{
  const jobDir=fs.mkdtempSync(path.join(os.tmpdir(),'ban-item-images-'));t.after(()=>fs.rmSync(jobDir,{recursive:true,force:true}));
  const file=name=>{const f=path.join(jobDir,name);fs.writeFileSync(f,Buffer.from('89504e470d0a1a0a','hex'));return f;};
  const title=file('attached-title.png'),middle=file('middle.png'),ending=file('ending.png');
  const writer={status:'success',title:'사진',article:'가'.repeat(2200),titleImagePrompt:'제목',titleImageText:[],bodyImages:[{sequence:1,sectionHeading:'첫째',prompt:'장면'}]};const requested=[];
  const deps={bodyImageLimit:n=>n,researchPrompt:()=>'',writerPrompt:()=>'',reviewPrompt:()=>'',writerIssue:()=>'',imagePromptIssue:()=>'',reviewIssue:()=>'',imagePrompt:args=>{requested.push(args);return '';},pendingImages:images.pendingImageWriterResult,mergeImages:images.mergeImageWorkerAttempts,imageIssue:images.imageWorkerContractIssueReason,applyImages:images.mergeImageWorkerAttempts,
    runTask:async({agent,resultFileName})=>agent==='research'?{status:'PASS',finalTitle:'사진',searchNeed:'skip',factBased:false,novelty:{duplicate:false}}:agent==='writer'?writer:agent==='main'?{status:'PASS',publishable:true,articleAnswersTitle:true,topicPreserved:true,factualityPass:true,sourceUsePass:true,riskExpressionPass:true,humanizerDecisions:[]}:agent==='humanizer'?{status:'success',edits:[]}:resultFileName.includes('ending')?{status:'success',titleImagePath:ending,titleImageVerified:true,bodyImages:[]}:{status:'success',bodyImages:[{sequence:1,sectionHeading:'첫째',path:middle,summaryVerified:true}]}};
  const options={jobDir,topicMode:'manual',includeTitleImage:true,maxBodyImages:1,searchResults:[],itemImages:{title:{mode:'attach',path:title},body:[{mode:'generate',ratio:'1:1'}],ending:{mode:'generate',ratio:'4:3'}}};
  const result=await generate(options,()=>{},deps);assert.equal(result.publishable,true);assert.equal(result.titleImagePath,title);assert.equal(result.endingImagePath,ending);assert.equal(result.bodyImages[0].path,middle);assert.equal(requested.length,2);assert.equal(requested[0].bodyImageAspectRatio,'1:1');assert.equal(requested[1].titleImageAspectRatio,'4:3');
});
