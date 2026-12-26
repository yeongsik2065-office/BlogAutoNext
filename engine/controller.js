const fs=require('node:fs');const path=require('node:path');const crypto=require('node:crypto');
const config=require('./config');const {read}=require('./store');const {SchedulerPool}=require('./scheduler');
const core=name=>require(path.join(config.core,name));
const text=(v,n=1200)=>String(v || '').trim().slice(0,n);
const {normalizeWritingPolicy,narrativeModes,evidenceModes}=core('writingPolicy');
const safeId=v=>/^[a-zA-Z0-9_-]{1,100}$/.test(String(v));
function canResumeImages(job){
  const saved=job.checkpoint?.imageCheckpoint;
  return job.status==='failed' && job.checkpoint?.version===2 && saved?.version===1 && saved.review?.status==='PASS' && Boolean(saved.title && String(saved.writer?.article || '').trim()) && !job.form?.copySourceJobId && !Object.values(job.publications || {}).some(p=>['running','uncertain','done'].includes(p.status));
}
const maxResumes=3;
function resumeInfo(job,busy){
  const count=Math.min(maxResumes,Math.max(0,Number(job.resumeCount)||0));
  const unsafe=Object.values(job.publications || {}).some(p=>['running','uncertain','done'].includes(p.status));
  const eligible=job.status==='failed' && !unsafe && count<maxResumes;
  const phase=job.failurePhase || (job.checkpoint?.imageCheckpoint?'image':'research');
  const stage=job.result?.publishable===true?'발행':({research:'자료 조사',title_duplicate:'주제 선정',writer:'본문 작성',humanizer:'문장 다듬기',main:'원고 검수',main_review:'원고 검수',imageStyle:'이미지 스타일',image:'이미지'}[phase] || '글 작성');
  return {eligible,available:eligible && !busy,count,remaining:maxResumes-count,stage,blocked:unsafe?'발행 상태가 불확실하거나 완료되어 확인이 필요합니다':count>=maxResumes?'재시도 3회 소진':busy?'목록 실행 종료 후 가능':''};
}
class Controller{
  constructor(store,bridge){this.store=store;this.bridge=bridge;this.scheduler=new SchedulerPool(store,id=>this.execute(id));this.codexAuth=new (require('./codexAuth').CodexAuth)();this.runningJobs=new Map();}
  snapshot(){
    const d=this.store.data;
    const counts=new Map(),recent=[];
    for(let index=d.jobs.length-1;index>=0;index--){const job=d.jobs[index];if(job.status==='archived')continue;const accountId=job.form?.accountId,n=counts.get(accountId) || 0;if(n>=50)continue;counts.set(accountId,n+1);recent.push(job);}
    const preferences={...d.preferences,geminiApiKey:'',geminiApiKeyStored:Boolean(d.preferences.geminiApiKey)};
    return {version:config.version,revision:this.store.revision,preferences,items:d.items,imported:d.imported,legacyAvailable:fs.existsSync(path.join(config.legacyRoot,'account-categories.json')),
      accounts:d.accounts.filter(a=>!a.archivedAt).map(a=>({...a,sampleImagePath:undefined,connection:this.bridge.snapshot(a.id)})),
      archivedAccounts:d.accounts.filter(a=>a.archivedAt).map(({id,blogId,label,platform,archivedAt})=>({id,blogId,label,platform:platform || 'naver',archivedAt})),queues:d.queues,activeAccounts:this.scheduler.activeAccounts(),active:this.scheduler.anyBusy(),
      jobs:recent.map(({id,status,title,error,createdAt,usage,form,events,publications})=>({id,status,title,error,createdAt,usage,form:{...form,geminiApiKey:''},events:(events || []).slice(-12),publications}))};
  }
  form(account,category,prefs){
    if(!category || !text(category.keyword))throw Error('선택한 카테고리의 검색 키워드를 입력하세요.');
    const length=core('articleRequirements').articleLengthRange(category);
    const writingNotes=Array.isArray(category.writingNotes)?structuredClone(category.writingNotes):[];
    const platform=account.platform || 'naver';
    const {geminiApiKey,...safePreferences}=prefs;
    const images=category.itemImages || require('./itemImages').legacyItemImages(prefs);
    if(!category.itemImages && category.imageLinks){images.title.url=category.imageLinks.title || '';for(const link of category.imageLinks.body || [])if(images.body[Number(link.sequence)-1])images.body[Number(link.sequence)-1].url=link.url;}
    return {...safePreferences,...category,accountId:account.id,platform,blogId:account.blogId,category:category.name,categoryId:category.remoteId || '',tistoryBlogId:platform==='tistory'?account.blogId:'',
      articleMinCharacters:length.min,articleMaxCharacters:length.max,writingNotes,...normalizeWritingPolicy(category),
      publishToTistoryAfterNaver:false,
      itemImages:images,userWritingPrompt:text(writingNotes.length?writingNotes.map((note,i)=>`${i+1}. ${note.text}`).join('\n'):prefs.userWritingPrompt,12000),includeTitleImage:images.title.mode!=='none',maxBodyImages:images.body.length,titleImageAspectRatio:images.title.ratio,bodyImageAspectRatio:images.body[0]?.ratio || '16:9',
      breakSentencesInBody:true,mode:['generate','draft','publish'].includes(prefs.mode)?prefs.mode:'generate',
      publishVisibility:prefs.mode==='draft'?'draft':prefs.publishVisibility || 'private'};
  }
  busy(accountId){return accountId?this.scheduler.busy(accountId):this.scheduler.anyBusy();}
  targetCategory(account,args){
    const name=text(args.targetCategory,150);
    const remote=(account.remoteCategories || []).find(c=>c.name===name);
    const saved=(account.categories || []).find(c=>c.name===name);
    const used=this.store.data.items.some(i=>i.accountId===account.id && i.category===name && !i.archivedAt);
    if(!name || (!remote && !saved && !used))throw Error('현재 블로그의 카테고리를 선택하세요. 목록에 없다면 먼저 카테고리를 새로고침하세요.');
    return {category:name,categoryId:remote?.id || saved?.remoteId || ''};
  }
  itemForms(accountId,preferences){
    return this.store.data.items.filter(i=>i.accountId===accountId && !i.archivedAt && i.enabled!==false && !i.pendingJobId && !i.blockedJobId).map(i=>{
      const account=this.store.account(i.accountId);
      return {...this.form(account,{name:i.category,remoteId:i.categoryId,keyword:i.keyword,allowRewrite:i.allowRewrite===true,preferredTone:i.preferredTone,publishPurpose:i.publishPurpose,excludedTopics:i.excludedTopics,articleMinCharacters:i.articleMinCharacters,articleMaxCharacters:i.articleMaxCharacters,writingNotes:i.writingNotes,itemImages:i.itemImages,imageLinks:i.imageLinks,searchChannel:i.searchChannel,freshnessLevel:i.freshnessLevel,trustBlogAsSource:i.trustBlogAsSource,narrativeMode:i.narrativeMode,evidenceMode:i.evidenceMode},{...preferences,userWritingPrompt:i.userWritingPrompt}),itemId:i.id,...(i.kind==='article_copy'?{copySourceJobId:i.sourceJobId,copySourceAccountId:i.sourceAccountId}: {})};
    });
  }
  finishCopyItem(job,remove){
    if(!job.form.copySourceJobId)return;
    const item=this.store.data.items.find(i=>i.id===job.form.itemId && i.accountId===job.form.accountId && i.kind==='article_copy');
    if(item){if(remove)this.store.data.items=this.store.data.items.filter(i=>i!==item);else item.pendingJobId=job.id;}
    const q=this.store.data.queues?.[job.form.accountId];
    if(q?.forms)q.forms=q.forms.filter(f=>f.itemId!==job.form.itemId);
    this.store.save();
  }
  releaseCopyItem(job,uncertain=false){
    if(!job.form.copySourceJobId)return;
    const item=this.store.data.items.find(i=>i.id===job.form.itemId && i.kind==='article_copy');
    if(item){if(item.pendingJobId===job.id)delete item.pendingJobId;if(uncertain)item.blockedJobId=job.id;}
    this.store.save();
  }
  async execute(id){
    const job=this.store.job(id);
    const aborter=new AbortController();this.runningJobs.set(job.form.accountId,aborter);
    this.store.patchJob(id,{status:'generating',error:''});
    try{
      if(job.form.copySourceJobId){
        const source=this.store.job(job.form.copySourceJobId);
        if(source.form.accountId!==job.form.copySourceAccountId || !source.result?.publishable || !source.result.article?.trim())throw Error('불러온 원고의 출처를 확인할 수 없습니다.');
        this.store.patchJob(id,{result:structuredClone(source.result),title:source.title || source.result.title,status:'ready',copiedFromJobId:source.id});
      }else if(!job.result || job.result.publishable===false){
        const result=await require('./generation').generate(this.store,job,aborter.signal);
        aborter.signal.throwIfAborted();
        this.store.patchJob(id,{result,title:result.title,status:result.publishable?'ready':'failed'});
      }
      if(job.result.publishable===false){const reason=(job.result.notes || []).join('\n') || '이미지 확인에 실패했습니다.';this.store.patchJob(id,{status:'failed',error:reason});throw Error(reason);}
      this.store.patchJob(id,{status:'ready'});
      if(job.form.mode!=='generate')await this.publish(job);
      else if(job.form.copySourceJobId)this.finishCopyItem(job,false);
      this.record(job);
    }catch(error){
      const reason=[error.message,error.codexExecutionDetail].filter(Boolean).join('\n').slice(0,4000);
      if(job.status!=='uncertain')this.store.patchJob(id,{status:error.code==='PUBLISH_UNCERTAIN'?'uncertain':error.code==='NO_NEW_TOPIC'?'skipped':'failed',error:reason,failurePhase:error.failurePhase || (job.checkpoint?.imageCheckpoint?'image':'research')});
      if(job.form.copySourceJobId){
        const q=this.store.data.queues?.[job.form.accountId];if(q?.forms)q.forms=q.forms.filter(f=>f.itemId!==job.form.itemId);
        this.releaseCopyItem(job,job.status==='uncertain');
      }
      this.store.event(id,reason,error.code==='NO_NEW_TOPIC'?'warn':'error');throw error;
    }finally{if(this.runningJobs.get(job.form.accountId)===aborter)this.runningJobs.delete(job.form.accountId);}
  }
  record(job){
    const row={id:job.id,account_id:job.form.accountId,platform:job.form.platform || 'naver',blog_id:job.form.blogId,title:job.title,category:job.form.category,status:job.status==='done'?(job.form.mode==='draft'?'draft_saved':'success'):'generated',create_at:job.createdAt,topic_thesis:job.research?.topicThesis || '',topic_lane:job.research?.topicLane || ''};
    const i=this.store.data.history.findIndex(h=>h.id===job.id);if(i<0)this.store.data.history.push(row);else this.store.data.history[i]=row;this.store.save();
  }
  async publish(job){
    if(!job.result?.publishable)throw Error('검수가 완료된 원고만 발행할 수 있습니다.');
    if(job.status==='uncertain' || Object.values(job.publications).some(p=>['running','uncertain'].includes(p.status)))throw Error('이 원고의 이전 발행 결과가 불확실하여 중복 발행을 막았습니다.');
    const account=this.store.account(job.form.accountId);
    if(account.blogId!==job.form.blogId)throw Error('원고의 블로그 ID와 현재 계정이 다릅니다.');
    const platform=job.form.platform || account.platform || 'naver';
    if(platform==='tistory' && job.form.mode==='draft')throw Error('티스토리 임시저장은 지원하지 않습니다. 원고 확인 또는 발행을 선택하세요.');
    const session=platform==='tistory'
      ?await core('tistoryPublisher').checkTistorySession({tistoryBlogId:account.blogId,category:job.form.category,interactiveLogin:false})
      :await core('naverPublisher').checkNaverSession({accountId:account.id,blogId:account.blogId,interactiveLogin:false});
    if(session.status!=='valid')throw Error(session.reason || '해당 계정 Chrome의 로그인을 확인하세요.');
    const images=job.form.itemImages;
    const hasLinks=[images?.title,images?.ending,...(images?.body || [])].some(slot=>slot?.url) || job.form.imageLinks?.title || job.form.imageLinks?.body?.some(link=>link.url);
    if(['attach','generate'].includes(images?.ending?.mode) && !job.result.endingImagePath){
      if(images.ending.mode==='generate')throw Error('마무리 이미지 생성 결과가 없습니다. 이미지 단계를 확인하세요.');
      const {file}=require('./attachments').fileFor(this.store,images.ending.attachment?.id);
      this.store.patchJob(job.id,{result:{...job.result,endingImagePath:file}});
    }
    if(job.result.endingImagePath){
      if(!session.imageSlotsSupported)throw Error('현재 블로그의 Chrome 확장에서 마무리 이미지 지원을 확인하지 못했습니다. 원고는 보존했습니다. 해당 창에서 확장 프로그램을 새로고침하고 다시 연결한 뒤 이어하기를 눌러 주세요.');
      this.store.event(job.id,'마무리 이미지 1장을 포함해 편집기로 전달합니다.','info');
    }
    if(platform==='naver' && hasLinks && !session.imageSlotsSupported)this.store.event(job.id,'이 확장에서는 이미지 링크가 적용되지 않을 수 있습니다. 글과 이미지를 계속 등록합니다.','warn');
    if(platform==='tistory' && hasLinks)this.store.event(job.id,'티스토리는 이미지 링크를 제외하고 이미지를 첨부합니다.','info');
    this.store.patchJob(job.id,{status:'publishing'});
    try{
      const draft={...job.form,...job.result,accountId:account.id,blogId:account.blogId,platform,category:job.form.category,categoryId:job.form.categoryId,publications:job.publications};
      await core('publishSequence').publishSequence(draft,{
        save:state=>{this.store.patchJob(job.id,{publications:state.publications});},
        naver:state=>core('naverPublisher').publishToNaver({...state,log:m=>this.store.event(job.id,m)}),
        tistory:state=>core('tistoryPublisher').publishToTistory({...state,log:m=>this.store.event(job.id,m)}),log:m=>this.store.event(job.id,m)
      });
      this.store.patchJob(job.id,{status:'done'});this.finishCopyItem(job,true);this.record(job);
    }catch(error){this.store.patchJob(job.id,{status:error.code==='PUBLISH_UNCERTAIN'?'uncertain':'failed',error:error.message});throw error;}
  }
  async run(action,args={}){
    const d=this.store.data;
    if(action==='snapshot')return this.snapshot();
    if(action==='job.get'){const job=this.store.job(args.id);return {...job,canResumeImages:canResumeImages(job),resume:resumeInfo(job,this.busy(job.form?.accountId))};}
    if(action==='job.library'){
      this.store.account(args.accountId);const source=this.store.account(args.sourceAccountId);
      if(source.id===args.accountId)throw Error('다른 블로그를 선택하세요.');
      return d.jobs.filter(j=>j.form?.accountId===source.id && j.result?.publishable && typeof j.result.article==='string' && j.result.article.trim()).reverse().map(j=>({id:j.id,title:j.title || j.result.title || '제목 없음',blogId:j.form.blogId,category:j.form.category,keyword:j.form.keyword || '',itemId:j.form.itemId || '',createdAt:j.createdAt,status:j.status}));
    }
    if(action==='item.import' || action==='item.importArticle'){
      if(this.busy(args.accountId))throw Error('이 블로그의 현재 작업이 끝난 뒤 아이템을 불러오세요.');
      const account=this.store.account(args.accountId),sourceAccount=this.store.account(args.sourceAccountId);
      if(account.id===sourceAccount.id)throw Error('다른 블로그를 선택하세요.');
      const sourceItem=d.items.find(i=>i.id===args.sourceItemId && i.accountId===sourceAccount.id && i.kind!=='article_copy');
      if(!sourceItem || (args.sourceCategory && sourceItem.category!==args.sourceCategory))throw Error('출처 카테고리와 작성 아이템을 확인하세요.');
      const target=this.targetCategory(account,args);
      let item;
      if(action==='item.importArticle'){
        const sourceJob=this.store.job(args.sourceJobId);
        if(sourceJob.form.accountId!==sourceAccount.id || (sourceJob.form.itemId?sourceJob.form.itemId!==sourceItem.id:sourceJob.form.category!==sourceItem.category || sourceJob.form.keyword!==sourceItem.keyword))throw Error('선택한 글이 출처 작성 아이템에 속하지 않습니다.');
        if(!sourceJob.result?.publishable || !sourceJob.result.article?.trim())throw Error('완성된 원고만 불러올 수 있습니다.');
        item={id:crypto.randomUUID(),accountId:account.id,...target,keyword:sourceJob.title || sourceJob.result.title || sourceItem.keyword,kind:'article_copy',sourceAccountId:sourceAccount.id,sourceItemId:sourceItem.id,sourceJobId:sourceJob.id,sourceTitle:sourceJob.title || sourceJob.result.title || '제목 없음',updatedAt:new Date().toISOString()};
      }else{
        const {id,accountId,category,categoryId,archivedAt,updatedAt,...settings}=sourceItem;
        item={...structuredClone(settings),id:crypto.randomUUID(),accountId:account.id,...target,updatedAt:new Date().toISOString()};
      }
      d.items.push(item);this.store.save();return item;
    }
    if(action==='job.copy'){
      const account=this.store.account(args.accountId),source=this.store.job(args.sourceJobId);
      if(source.form.accountId===account.id)throw Error('다른 블로그의 원고를 선택하세요.');
      if(source.form.accountId!==args.sourceAccountId)throw Error('출처 블로그와 원고가 일치하지 않습니다.');
      if(!source.result?.publishable || !source.result.article?.trim())throw Error('완성된 원고만 불러올 수 있습니다.');
      const items=d.items.filter(i=>i.accountId===account.id && !i.archivedAt),index=items.findIndex(i=>i.id===args.itemId);
      if(index<0)throw Error('대상 블로그의 작성 아이템을 선택하세요.');
      const prefs={...d.preferences,...account.runPreferences,...args.preferences,mode:'generate'},form=this.itemForms(account.id,prefs)[index];
      const job=this.store.addJob(form);
      this.store.patchJob(job.id,{status:'ready',title:source.title || source.result.title,result:structuredClone(source.result),copiedFromJobId:source.id});
      return {id:job.id};
    }
    if(action==='job.edit'){
      const job=this.store.job(args.id);
      if(job.form.copySourceJobId)throw Error('일회용 글 복사 원고는 수정할 수 없습니다.');
      if(!job.copiedFromJobId || job.status!=='ready')throw Error('불러온 발행 대기 원고만 수정할 수 있습니다.');
      const title=text(args.title,200),article=String(args.article || '').trim();
      if(!title || !article)throw Error('제목과 본문을 입력하세요.');
      if(article.length>100000)throw Error('본문이 너무 깁니다.');
      const issue=core('articleRequirements').articleLengthIssue({article},job.form);
      if(issue)throw Error(issue);
      this.store.patchJob(job.id,{title,result:{...job.result,title,article}});return true;
    }
    if(action==='preferences.save'){
      const {accountId,...changes}=args,p={...d.preferences,...(accountId?this.store.account(accountId).runPreferences:{}),...changes};p.repeatMode=['none','once','repeat'].includes(p.repeatMode)?p.repeatMode:'once';p.repeatMinutes=Math.max(1,Number(p.repeatMinutes)||60);p.itemIntervalMinutes=Math.min(10080,Math.max(0,Math.floor(Number(p.itemIntervalMinutes)||0)));p.userWritingPrompt=text(p.userWritingPrompt);
      p.reserveAfterHours=Math.max(1,Number(p.reserveAfterHours)||3);
      require('./aiProviders').validate(p);
      if(accountId){const a=this.store.account(accountId);a.runPreferences=Object.fromEntries(['mode','repeatMode','repeatMinutes','itemIntervalMinutes','includeTitleImage','maxBodyImages','publishVisibility','publishScheduleMode','reserveAfterHours','titleImageAspectRatio','bodyImageAspectRatio'].map(key=>[key,p[key]]));}
      else d.preferences=p;
      this.store.save();return p;
    }
    if(action==='account.save'){
      const platform=args.platform==='tistory'?'tistory':'naver';
      const blogId=platform==='tistory'?core('tistoryTarget').normalizeTistoryBlogId(args.blogId):text(args.blogId,100);
      if(!safeId(blogId))throw Error('블로그 주소의 ID를 확인하세요.');
      const old=args.id?this.store.account(args.id):d.accounts.find(a=>(a.platform || 'naver')===platform && a.blogId===blogId);
      if(old && this.busy(old.id))throw Error('이 블로그의 진행 중인 작업을 마친 뒤 계정을 수정하세요.');
      if(d.accounts.some(a=>(a.platform || 'naver')===platform && a.blogId===blogId && a.id!==old?.id))throw Error('이미 등록된 블로그입니다.');
      if(old && (old.blogId!==blogId || (old.platform || 'naver')!==platform))throw Error('블로그 주소와 플랫폼은 변경할 수 없습니다. 다른 블로그는 새 계정으로 추가해 주세요.');
      const a={...old,id:old?.id || (platform==='tistory'?core('tistoryTarget').tistoryAccount(blogId).id:crypto.randomUUID()),platform,blogId,label:text(args.label,80)||old?.label||blogId,categories:old?.categories || []};
      delete a.archivedAt;
      const launcher=core('chromeLauncher');
      fs.mkdirSync(launcher.profileDataDir(a.profileRoot || this.store.root,a),{recursive:true});
      if(old){Object.assign(old,a);delete old.archivedAt;}else d.accounts.push(a);
      this.store.save();return a;
    }
    if(action==='account.delete'){
      if(this.busy(args.id))throw Error('이 블로그의 진행 중인 작업을 먼저 마쳐 주세요.');const a=this.store.account(args.id);a.archivedAt=new Date().toISOString();this.bridge.cancelAccount(a.id);this.store.save();return true;
    }
    if(action==='account.purge')return require('./accountRemoval').purgeAccount(this,args.id);
    if(action==='account.restore'){
      if(this.busy(args.id))throw Error('이 블로그의 진행 중인 작업을 먼저 마쳐 주세요.');const a=d.accounts.find(a=>a.id===args.id && a.archivedAt);if(!a)throw Error('복원할 블로그를 찾지 못했습니다.');
      delete a.archivedAt;this.store.save();return a;
    }
    if(action==='attachment.upload')return require('./attachments').upload(this.store,args.data,args.name);
    if(action==='item.save'){
      if(this.busy(args.accountId))throw Error('이 블로그의 현재 작업이 끝난 뒤 작성 아이템을 변경하세요.');
      const a=this.store.account(args.accountId),prior=args.id?d.items.find(i=>i.id===args.id && i.accountId===a.id && !i.archivedAt):null;
      if(args.id && (!prior || prior.kind==='article_copy'))throw Error('이 작성 아이템은 수정할 수 없습니다.');
      const category=text(args.category,150),keyword=text(args.keyword);
      if(!category || !keyword)throw Error('카테고리와 글의 주제·검색 키워드를 입력하세요.');
      const articleMinCharacters=Number(args.articleMinCharacters ?? 1800),articleMaxCharacters=Number(args.articleMaxCharacters ?? 3000);
      if(!Number.isInteger(articleMinCharacters) || !Number.isInteger(articleMaxCharacters) || articleMinCharacters<500 || articleMaxCharacters>10000 || articleMinCharacters>=articleMaxCharacters)throw Error('본문 글자수는 500~10000자 안에서 최소값보다 큰 최대값을 입력하세요.');
      if(args.narrativeMode!==undefined && !narrativeModes.includes(args.narrativeMode))throw Error('서술 방식을 선택하세요.');
      if(args.evidenceMode!==undefined && !evidenceModes.includes(args.evidenceMode))throw Error('근거 기준을 선택하세요.');
      const choice={...prior,...args};
      if(args.evidenceMode===undefined && args.trustBlogAsSource!==undefined)delete choice.evidenceMode;
      const writingPolicy=normalizeWritingPolicy(choice);
      const rawNotes=Array.isArray(args.writingNotes)?args.writingNotes:(args.userWritingPrompt?[{text:args.userWritingPrompt,attachments:[]}]:[]);
      if(rawNotes.length>8)throw Error('추가 요청은 최대 8개까지 저장할 수 있습니다.');
      const writingNotes=rawNotes.map(note=>{
        const content=text(note.text,1200),ids=Array.isArray(note.attachments)?note.attachments.map(x=>String(x.id || x)):[];
        if(ids.length>3 || new Set(ids).size!==ids.length)throw Error('요청 한 개에 이미지는 최대 3개까지 첨부할 수 있습니다.');
        if(ids.length && !content)throw Error('첨부 이미지의 활용 방법을 내용란에 적어 주세요.');
        const attachments=ids.map(id=>require('./attachments').fileFor(this.store,id).meta).map(({id,name,mime})=>({id,name,mime}));
        return {text:content,attachments};
      }).filter(note=>note.text || note.attachments.length);
      if(writingNotes.reduce((n,note)=>n+note.attachments.length,0)>12)throw Error('한 아이템에 이미지는 최대 12개까지 첨부할 수 있습니다.');
      const userWritingPrompt=writingNotes.map((note,i)=>`${i+1}. ${note.text}`).join('\n').slice(0,12000);
      const imageLinks=require('./imageLinks').normalizeImageLinks(args.imageLinks ?? prior?.imageLinks);
      const itemImages=args.itemImages?require('./itemImages').normalizeItemImages(this.store,args.itemImages):prior?.itemImages;
      const item={id:prior?.id || crypto.randomUUID(),accountId:a.id,category,categoryId:/^\d+$/.test(String(args.categoryId || ''))?String(args.categoryId):'',keyword,allowRewrite:args.allowRewrite===true,publishPurpose:text(args.publishPurpose),preferredTone:text(args.preferredTone),excludedTopics:text(args.excludedTopics),userWritingPrompt,writingNotes,imageLinks,itemImages,articleMinCharacters,articleMaxCharacters,searchChannel:['blog','web','news'].includes(args.searchChannel)?args.searchChannel:'blog',freshnessLevel:['auto','low','medium','high'].includes(args.freshnessLevel)?args.freshnessLevel:'auto',...writingPolicy,updatedAt:new Date().toISOString()};
      if(prior)Object.assign(prior,item);else d.items.push(item);this.store.save();return item;
    }
    if(action==='item.enabled'){const item=d.items.find(i=>i.id===args.id && i.accountId===args.accountId && !i.archivedAt);if(!item)throw Error('작성 아이템을 찾지 못했습니다.');if(this.busy(item.accountId))throw Error('이 블로그의 작업이 끝난 뒤 변경하세요.');item.enabled=args.enabled===true;this.store.save();return true;}
    if(action==='item.remove'){
      const item=d.items.find(i=>i.id===args.id && !i.archivedAt);if(!item)throw Error('작성 아이템을 찾지 못했습니다.');if(this.busy(item.accountId))throw Error('이 블로그의 현재 작업이 끝난 뒤 아이템을 삭제하세요.');
      if(item.kind==='article_copy')d.items=d.items.filter(i=>i!==item);else item.archivedAt=new Date().toISOString();this.store.save();return true;
    }
    if(action==='item.reorder'){
      if(this.busy(args.accountId))throw Error('이 블로그의 현재 작업이 끝난 뒤 순서를 바꾸세요.');this.store.account(args.accountId);
      const slots=d.items.map((item,index)=>({item,index})).filter(x=>x.item.accountId===args.accountId && !x.item.archivedAt);
      const ids=args.ids || [];if(ids.length!==slots.length || new Set(ids).size!==slots.length || ids.some(id=>!slots.some(x=>x.item.id===id)))throw Error('아이템 목록이 변경됐습니다. 새로고침 후 다시 시도하세요.');
      const values=ids.map(id=>slots.find(x=>x.item.id===id).item);slots.forEach((x,n)=>d.items[x.index]=values[n]);this.store.save();return true;
    }
    if(action==='item.archive.delete' || action==='item.archive.clear'){
      if(this.busy(args.accountId))throw Error('이 블로그의 현재 작업이 끝난 뒤 기록을 정리하세요.');this.store.account(args.accountId);
      d.items=d.items.filter(i=>!i.archivedAt || i.accountId!==args.accountId || (action==='item.archive.delete' && i.id!==args.id));this.store.save();return true;
    }
    if(action==='category.save'){
      const a=this.store.account(args.accountId);if(this.busy(a.id))throw Error('이 블로그의 진행 중인 작업을 마친 뒤 카테고리를 수정하세요.');
      if(!text(args.name,150))throw Error('카테고리를 선택하세요.');
      const prior=a.categories.find(c=>c.id===args.id || (args.remoteId && c.remoteId===args.remoteId));
      const c={id:prior?.id || crypto.randomUUID(),name:text(args.name,150),remoteId:/^\d+$/.test(args.remoteId || '')?args.remoteId:'',keyword:text(args.keyword),preferredTone:text(args.preferredTone),publishPurpose:text(args.publishPurpose),excludedTopics:text(args.excludedTopics),searchChannel:['web','blog','news'].includes(args.searchChannel)?args.searchChannel:'blog',freshnessLevel:args.freshnessLevel || 'auto',primarySearchProvider:args.primarySearchProvider || 'naver',fallbackSearchProvider:args.fallbackSearchProvider || 'google',trustBlogAsSource:args.trustBlogAsSource===true,checked:args.checked!==false};
      if(prior)Object.assign(prior,c);else a.categories.push(c);this.store.save();return c;
    }
    if(action==='category.delete'){if(this.busy(args.accountId))throw Error('이 블로그의 작업 종료 후 삭제하세요.');const a=this.store.account(args.accountId);a.categories=a.categories.filter(c=>c.id!==args.id);this.store.save();return true;}
    if(action==='account.bind'){
      const a=this.store.account(args.id);
      return this.bridge.pairCode(a.id,a.blogId,a.label,a.platform || 'naver');
    }
    if(action==='account.session')return this.bridge.request(args.id,'session',{interactive:true},60000);
    if(action==='account.categories'){
      const a=this.store.account(args.id);const result=await this.bridge.request(a.id,'categories',{interactive:false},60000);
      if(result.blogId!==a.blogId || !Array.isArray(result.categories))throw Error('카테고리 조회 대상이 다릅니다.');
      a.remoteCategories=result.categories;a.categoriesUpdatedAt=new Date().toISOString();this.store.save();return result;
    }
    if(action==='account.disconnect'){this.bridge.revoke(args.id);return true;}
    if(action==='account.cancel'){this.bridge.cancelAccount(args.id);return true;}
    if(action==='account.open'){
      const a=this.store.account(args.id);
      const launcher=core('chromeLauncher');
      return launcher.openAccountChromeProcess(launcher.launchSpec(a.profileRoot || this.store.root,a));
    }
    if(action==='sample.set'){
      const a=this.store.account(args.id);const match=/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(args.data || '');if(!match)throw Error('PNG, JPEG, WEBP 이미지를 선택하세요.');
      const bytes=Buffer.from(match[2],'base64');if(bytes.length>8*1024*1024)throw Error('샘플 이미지는 8MB 이하로 선택하세요.');
      const dir=path.join(this.store.root,'account-assets',a.id);fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,'sample.'+match[1]);fs.writeFileSync(file,bytes);
      Object.assign(a,{sampleImagePath:file,sampleImageHash:crypto.createHash('sha256').update(bytes).digest('hex'),imageStylePromptStatus:'stale',sampleImageUpdatedAt:new Date().toISOString()});this.store.save();return true;
    }
    if(action==='sample.clear'){const a=this.store.account(args.id);for(const k of ['sampleImagePath','sampleImageHash','imageStylePrompt','imageStylePromptSourceImageHash'])a[k]='';a.imageStylePromptStatus='missing';this.store.save();return true;}
    if(action==='queue.start'){
      const ids=Array.isArray(args.accountIds) && args.accountIds.length?args.accountIds:[args.accountId];
      if(ids.length!==1)throw Error('한 번에 한 블로그의 작성 목록만 실행할 수 있습니다.');
      const account=this.store.account(ids[0]),p={...d.preferences,...account.runPreferences,...args.preferences};
      if(account.platform==='tistory' && p.mode==='draft')throw Error('티스토리 임시저장은 지원하지 않습니다. 원고 확인 또는 발행을 선택하세요.');
      const forms=this.itemForms(account.id,p);
      return {ids:this.scheduler.start(account.id,forms,p)};
    }
    if(action==='queue.stop'){this.store.account(args.accountId);this.scheduler.stop(args.accountId);return true;}
    if(action==='queue.stop.now'){
      const account=this.store.account(args.accountId);this.scheduler.stop(account.id);
      const current=this.runningJobs.get(account.id);if(current)current.abort(Object.assign(new Error('사용자가 작업을 즉시 중지했습니다.'),{code:'JOB_CANCELLED'}));
      this.bridge.cancelAccount(account.id);return true;
    }
    if(action==='cache.clear'){
      const account=this.store.account(args.accountId);if(this.busy(account.id))throw Error('이 블로그의 작업이 끝난 뒤 캐시를 삭제하세요.');
      let count=0;
      for(const job of d.jobs){if(job.form?.accountId!==account.id || job.status!=='failed' || !job.checkpoint || Object.values(job.publications || {}).some(p=>['running','uncertain','done'].includes(p.status)))continue;delete job.checkpoint;delete job.imageProgress;count++;}
      this.store.save();return {count};
    }
    if(action==='job.publish'){
      const j=this.store.job(args.id);if(this.busy(j.form.accountId))throw Error('이 블로그의 현재 작업이 끝난 뒤 발행하세요.');if(j.status!=='ready')throw Error('발행 대기 원고를 선택하세요.');
      if((j.form.platform || 'naver')==='tistory' && args.mode==='draft')throw Error('티스토리 임시저장은 지원하지 않습니다. 원고 확인 또는 발행을 선택하세요.');
      j.form={...j.form,mode:args.mode==='draft'?'draft':'publish',publishVisibility:args.mode==='draft'?'draft':j.form.publishVisibility==='draft'?'private':j.form.publishVisibility};this.store.save();
      this.scheduler.runManual(j.form.accountId,()=>this.publish(j)).catch(e=>{this.store.patchJob(j.id,{status:e.code==='PUBLISH_UNCERTAIN'?'uncertain':'failed',error:e.message});this.releaseCopyItem(j,e.code==='PUBLISH_UNCERTAIN');this.store.event(j.id,e.message,'error');});return true;
    }
    if(action==='job.resume' || action==='job.images.resume' || action==='job.publish.retry'){
      const job=this.store.job(args.id);
      const info=resumeInfo(job,this.busy(job.form.accountId));
      if(!info.available)throw Error(info.blocked || '실패한 작업만 이어서 시도할 수 있습니다.');
      if(action==='job.images.resume' && !canResumeImages(job))throw Error('검수된 원고와 이미지 재개 기록을 확인하세요.');
      if(action==='job.publish.retry' && (!job.result?.publishable || !String(job.result.article || '').trim()))throw Error('검수가 끝난 원고의 발행 실패 작업만 이어서 시도할 수 있습니다.');
      this.store.account(job.form.accountId);
      if(info.stage==='발행' && !['publish','draft'].includes(job.form.mode))throw Error('발행 설정을 확인하세요.');
      this.store.patchJob(job.id,{status:info.stage==='발행'?'ready':'generating',error:'',resumeCount:info.count+1});
      this.store.event(job.id,`이어하기 ${info.count+1}/${maxResumes} · ${info.stage} 단계부터 다시 시도합니다.`,'info');
      this.scheduler.runManual(job.form.accountId,()=>info.stage==='발행'?this.publish(job):this.execute(job.id)).catch(error=>{if(info.stage==='발행'){this.store.patchJob(job.id,{status:error.code==='PUBLISH_UNCERTAIN'?'uncertain':'failed',error:error.message});this.store.event(job.id,error.message,'error');}});
      return true;
    }
    if(action==='job.archive'){const job=this.store.job(args.id);if(this.busy(job.form.accountId))throw Error('이 블로그의 작업 종료 후 보관하세요.');this.store.patchJob(args.id,{status:'archived'});this.releaseCopyItem(job);return true;}
    if(action==='job.archive.all'){
      const account=this.store.account(args.accountId);
      if(this.busy(account.id))throw Error('이 블로그의 작업이 끝난 뒤 목록을 삭제하세요.');
      let count=0;
      for(const job of d.jobs.filter(j=>j.form?.accountId===account.id && j.status!=='archived')){
        job.status='archived';job.updatedAt=new Date().toISOString();this.releaseCopyItem(job);count++;
      }
      this.store.save();return {count};
    }
    if(action==='codex.models')return core('codexModels').getCodexCatalog(core('codexPlatform').resolveCodexCmdPath(d.preferences.codexCmdPath));
    if(action==='codex.auth.status')return this.codexAuth.status(d.preferences.codexCmdPath);
    if(action==='codex.auth.start')return this.codexAuth.start(d.preferences.codexCmdPath);
    if(action==='codex.usage')return core('codexRunner').fetchCodexUsageSnapshot();
    if(action==='gemini.models')return {models:require('./gemini').models,source:'aliases'};
    if(action==='gemini.auth.status')return require('./gemini').status(d.preferences);
    if(action==='legacy.import')return this.importLegacy();
    throw Error('지원하지 않는 요청입니다: '+action);
  }
  importLegacy(){
    if(this.busy() || this.store.data.imported)throw Error('기존 설정은 작업이 없을 때 한 번만 가져올 수 있습니다.');
    const root=config.legacyRoot;const original=read(path.join(root,'account-categories.json'),{accounts:[]});const prefs=read(path.join(root,'user-settings.json'),{});
    for(const source of original.accounts){if(this.store.data.accounts.some(a=>(a.platform || 'naver')==='naver' && a.blogId===source.blogId))continue;
      const a={...source,profileRoot:root};if(a.sampleImagePath && fs.existsSync(a.sampleImagePath)){const dir=path.join(this.store.root,'account-assets',a.id);fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,path.basename(a.sampleImagePath));fs.copyFileSync(a.sampleImagePath,file);a.sampleImagePath=file;}this.store.data.accounts.push(a);
      for(const c of a.categories || [])if(c.keyword)this.store.data.items.push({id:crypto.randomUUID(),accountId:a.id,category:c.name,categoryId:c.remoteId || '',keyword:c.keyword,publishPurpose:c.publishPurpose || '',preferredTone:c.preferredTone || '',excludedTopics:c.excludedTopics || '',userWritingPrompt:'',searchChannel:c.searchChannel || 'blog',freshnessLevel:c.freshnessLevel || 'auto',trustBlogAsSource:c.trustBlogAsSource===true});
    }
    this.store.migrateTistoryAccounts();
    for(const key of Object.keys(this.store.data.preferences))if(prefs[key]!==undefined)this.store.data.preferences[key]=prefs[key];
    this.store.data.preferences.repeatMode='once';this.store.data.preferences.mode='generate';
    const historyFile=path.join(root,'blog_history.jsonl');if(fs.existsSync(historyFile))this.store.data.history.push(...fs.readFileSync(historyFile,'utf8').split(/\r?\n/).filter(Boolean).flatMap(line=>{try{return [JSON.parse(line)];}catch{return [];}}));
    this.store.data.imported=true;this.store.save();return {accounts:original.accounts.length,message:'설정·이력을 가져왔습니다. 기존 로그인 창은 재사용하며 새 확장을 한 번 연결하세요. 기존 앱의 진행 중 원고는 기존 앱에서 마무리해 주세요.'};
  }
}
module.exports={Controller};
