const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {core}=require('./config');
const {runCodexGeneration}=require(path.join(core,'codexRunner'));
const {resolveCodexCmdPath}=require(path.join(core,'codexPlatform'));
const {normalizeWritingPolicy}=require(path.join(core,'writingPolicy'));
const {retrieveResearch}=require(path.join(core,'researchRetrieval'));
const {createRetrievalContext,summarizeSourceQuality,fetchExplicitBlogSources}=require(path.join(core,'search'));
const {canonicalUrl}=require(path.join(core,'evidenceText'));
const {normalizeAgentResult}=require(path.join(core,'imageAssets'));
const {publishedTopics}=require(path.join(core,'topicHistory'));
const {saveStyleResult}=require(path.join(core,'accountImageStyle'));
function prepareReferenceImages(store,jobDir,writingNotes=[]){
  const references=[];
  for(const [noteIndex,note] of writingNotes.entries())for(const attachment of note.attachments || []){
    const {file,meta}=require('./attachments').fileFor(store,attachment.id);
    const directory=path.join(jobDir,'reference-images');fs.mkdirSync(directory,{recursive:true});
    const copy=path.join(directory,meta.id+'.'+meta.ext);if(!fs.existsSync(copy))fs.copyFileSync(file,copy);
    references.push({noteIndex:noteIndex+1,noteText:note.text,name:meta.name,path:copy});
  }
  return references;
}
function mergeSearchResults(fresh=[],previous=[]){
  const unique=new Map();
  for(const source of [...previous,...fresh])unique.set(canonicalUrl(source.url),source);
  return [...unique.values()].map(source=>({...source,sourceId:'source-'+crypto.createHash('sha256').update(canonicalUrl(source.url)).digest('hex').slice(0,16)}));
}
function abortable(promise,signal){
  if(!signal)return promise;
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{const abort=()=>{cleanup();reject(signal.reason);};const cleanup=()=>signal.removeEventListener('abort',abort);signal.addEventListener('abort',abort,{once:true});if(signal.aborted)return abort();Promise.resolve(promise).then(value=>{cleanup();resolve(value);},error=>{cleanup();reject(error);});});
}

async function generate(store,job,signal){
  const account=store.account(job.form.accountId),form={...job.form,...normalizeWritingPolicy(job.form)};
  if(account.blogId!==form.blogId)throw Error('작업 생성 후 블로그 ID가 변경되었습니다. 새 작업을 만들어 주세요.');
  const jobDir=path.join(store.root,'jobs',job.id);fs.mkdirSync(jobDir,{recursive:true});
  const referenceImages=prepareReferenceImages(store,jobDir,form.writingNotes || []);
  const itemImages=structuredClone(form.itemImages || {});
  for(const [index,slot] of [itemImages.title,itemImages.ending,...(itemImages.body || [])].entries())if(slot?.mode==='attach'){
    const {file,meta}=require('./attachments').fileFor(store,slot.attachment?.id);const dir=path.join(jobDir,'item-images');fs.mkdirSync(dir,{recursive:true});slot.path=path.join(dir,`${index}-${meta.id}.${meta.ext}`);if(!fs.existsSync(slot.path))fs.copyFileSync(file,slot.path);
  }
  const log=(message,level='info',agent='main')=>store.event(job.id,message,level,agent);
  log(`작성 설정 · ${{explain:'설명형',persona:'역할 화자형',fiction:'가상 사례형'}[form.narrativeMode]} · 근거 ${{practical:'실용',standard:'표준',strict:'엄격',source:'원문 중심'}[form.evidenceMode]}`);
  const slots=[['대표',itemImages.title],...(itemImages.body || []).map((slot,i)=>['본문 '+(i+1),slot]),['마무리',itemImages.ending]];
  for(const [label,slot] of slots)if(slot?.linkSkipped)log(`${label} 이미지 링크 주소 형식이 잘못되어 링크만 제외했습니다.`,'warn');
  if(!itemImages.legacyAuto)log(`이미지 설정 · 마무리 ${({attach:'직접 첨부',generate:'AI 생성'})[itemImages.ending?.mode] || '사용 안 함'} · 링크 ${slots.filter(([,slot])=>slot?.url).length}개`);
  const context=createRetrievalContext();
  const directSources=mergeSearchResults(await abortable(fetchExplicitBlogSources(form,log,{context}),signal),[]);
  const history=store.data.history.filter(h=>h.account_id===account.id || (!h.account_id && (account.platform || 'naver')==='naver' && h.blog_id===account.blogId));
  signal?.throwIfAborted();
  const options={...form,itemImages,signal,geminiApiKey:store.data.preferences.geminiApiKey,referenceImages,jobDir,runtimeRoot:store.root,topicMode:'auto',topic:form.keyword,
    codexCmdPath:resolveCodexCmdPath(form.codexCmdPath || ''),generationCheckpoint:job.checkpoint || null,
    currentDateLabel:new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date()),
    keywordLanes:keywordPlan(form.keyword,history).lanes,recommendedKeywordLanes:keywordPlan(form.keyword,history).recommended,
    searchResults:directSources,sourceQuality:directSources.length?summarizeSourceQuality(directSources,'auto',form):{status:'not_requested'},publishedTopics:form.allowRewrite?[]:publishedTopics(history),historyTitles:form.allowRewrite?[]:history.map(h=>h.title),
    accountImageStyle:account,getAccountImageStyle:()=>store.account(account.id),
    onAccountImageStylePrompt:(result,source)=>{saveStyleResult(account,source,result);store.save();},
    onGenerationCheckpoint:checkpoint=>{store.patchJob(job.id,{checkpoint});},
    onImageProgress:checkpoint=>{
      const images=checkpoint.images || {},previewDir=path.join(jobDir,'image-previews');
      const preview=(source,name)=>{try{const file=fs.realpathSync(source),ext=path.extname(file).toLowerCase();if(!['.png','.jpg','.jpeg','.webp'].includes(ext) || fs.statSync(file).size>30*1024*1024)return '';fs.mkdirSync(previewDir,{recursive:true});const target=path.join(previewDir,name+ext);if(file!==target)fs.copyFileSync(file,target);return target;}catch{return '';}};
      const titleImagePath=images.titleImageVerified?preview(images.titleImagePath,'title'):'';
      const bodyImages=(images.bodyImages || []).filter(image=>image.summaryVerified && image.path).map(image=>({sequence:Number(image.sequence),path:preview(image.path,`body-${Number(image.sequence)}`)})).filter(image=>image.path);
      const endingImagePath=images.endingImagePath?preview(images.endingImagePath,'ending'):'';
      const expected=Number(checkpoint.imageOptions.includeTitleImage)+(checkpoint.writer.bodyImages || []).length+Number(Boolean(checkpoint.imageOptions.includeEndingImage));
      store.patchJob(job.id,{imageProgress:{expected,titleImagePath,bodyImages,endingImagePath}});
    },
    onArticleReady:preview=>{store.patchJob(job.id,{preview});},
    onResearchTitle:r=>{store.patchJob(job.id,{title:r.finalTitle || '',research:r});},
    onTokenUsage:usage=>{store.patchJob(job.id,{usage});},
    onFinalTitleCandidate:title=>({duplicate:history.some(h=>String(h.title).trim()===title.trim()),reason:'이미 생성한 제목입니다.'}),
    onSearchNeeded:async(research,searchContext)=>{
      const searchOptions={...form,topic:research.finalTitle || research.topicThesis || form.keyword,
        researchGuidance:[form.userWritingPrompt,research.topicThesis,...(research.mustCover || [])].filter(Boolean).join(' '),
        currentDate:options.currentDateLabel,primaryProvider:form.primarySearchProvider || 'naver',fallbackProvider:form.fallbackSearchProvider || 'google',
        searchQueries:research.searchQueries || [],verificationQueries:research.verificationQueries || [],evidenceRequests:research.evidenceRequests || [],searchNeed:research.searchNeed};
      signal?.throwIfAborted();const fresh=await abortable(retrieveResearch(searchOptions,log,{context}),signal);signal?.throwIfAborted();
      const searchResults=mergeSearchResults(fresh,searchContext.previousSearchResults || []);
      return {searchResults,sourceQuality:summarizeSourceQuality(searchResults,'auto',searchOptions)};
    }
  };
  const result=await runCodexGeneration(options,log);signal?.throwIfAborted();
  if(result.status!=='success')throw Object.assign(new Error(result.failureReason || '글 생성 조건을 충족하지 못했습니다.'),{failurePhase:result.failurePhase},result.status==='duplicate_retry'?{code:'NO_NEW_TOPIC'}:{});
  const normalized=normalizeAgentResult({runtimeRoot:store.root,jobDir,topic:result.title,result,includeTitleImage:form.includeTitleImage,maxBodyImages:form.maxBodyImages});
  if(result.publishable!==false && itemImages.ending && itemImages.ending.mode!=='none' && !result.endingImagePath)throw Error('마무리 이미지가 원고에서 누락되었습니다. 이미지 단계부터 다시 시도하세요.');
  let endingImagePath='';if(result.endingImagePath){const source=path.resolve(result.endingImagePath),ext=path.extname(source).toLowerCase();if(!['.png','.jpg','.jpeg','.webp'].includes(ext) || !fs.existsSync(source))throw Error('마무리 이미지 파일을 확인하지 못했습니다.');const directory=path.join(jobDir,'final-images');fs.mkdirSync(directory,{recursive:true});endingImagePath=path.join(directory,'ending'+ext);if(source!==endingImagePath)fs.copyFileSync(source,endingImagePath);}
  return {...result,...normalized,endingImagePath,publishable:result.publishable!==false && !normalized.imageWarnings?.length};
}
function keywordPlan(keyword,history=[]){
  const phrases=[...new Set(String(keyword || '').split(/[,\n]/).map(s=>s.replace(/\s+/g,' ').trim()).filter(Boolean))];
  const lanes=phrases.map((phrase,i)=>({index:i+1,phrase}));
  const count=phrase=>history.filter(h=>h.topic_lane===phrase).length;
  return {lanes,recommended:[...lanes].sort((a,b)=>count(a.phrase)-count(b.phrase))};
}
module.exports={generate,keywordPlan,prepareReferenceImages,mergeSearchResults};
