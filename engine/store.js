const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
function atomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive:true});
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), {encoding:'utf8',flush:true,mode:0o600});
  fs.renameSync(tmp, file);
}
function read(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
  catch(error) { if(error.code==='ENOENT') return structuredClone(fallback); throw new Error('저장 파일을 읽지 못했습니다: '+path.basename(file)+' · '+error.message); }
}
const defaults = {mode:'generate',repeatMode:'once',repeatMinutes:60,itemIntervalMinutes:0,userWritingPrompt:'',includeTitleImage:true,maxBodyImages:10,titleImageAspectRatio:'16:9',bodyImageAspectRatio:'16:9',publishVisibility:'private',publishScheduleMode:'now',reserveAfterHours:3,geminiModel:'auto',geminiCmdPath:'',geminiApiKey:'',agentProviders:{main:'codex',research:'codex',writer:'codex',image:'codex'},codexModel:'',codexCmdPath:'',agentModels:{main:'high',research:'high',writer:'high',image:'medium'}};
class Store {
  constructor(root) {
    this.revision=Date.now();this.changeListeners=new Set();
    this.root=root;
    this.file=path.join(root,'workspace.json');
    this.data=read(this.file,{version:1,accounts:[],items:[],preferences:defaults,jobs:[],queue:null,history:[],imported:false});
    this.data.items ||= [];this.data.attachments ||= {};this.data.queues ||= {};
    this.data.preferences={...defaults,...this.data.preferences};
    delete this.data.preferences.crossToTistory;
    if(!this.data.itemsMigrated){
      for(const account of this.data.accounts)for(const category of account.categories || [])if(category.keyword && !this.data.items.some(i=>i.accountId===account.id && i.category===category.name && i.keyword===category.keyword)){
        this.data.items.push({id:crypto.randomUUID(),accountId:account.id,category:category.name,categoryId:category.remoteId || '',keyword:category.keyword,publishPurpose:category.publishPurpose || '',preferredTone:category.preferredTone || '',excludedTopics:category.excludedTopics || '',userWritingPrompt:'',searchChannel:category.searchChannel || 'blog',freshnessLevel:category.freshnessLevel || 'auto',trustBlogAsSource:category.trustBlogAsSource===true});
      }
      this.data.itemsMigrated=true;
    }
    this.migrateTistoryAccounts();
    for(const item of this.data.items){delete item.tistoryCategory;Object.assign(item,require('../vendor/blogauto/src/lib/writingPolicy').normalizeWritingPolicy(item));}
    if(this.data.version!==1)throw Error('지원하지 않는 데이터 버전입니다.');
    const legacy=this.data.queue;
    const legacyAccountId=legacy?.forms?.[0]?.accountId || this.data.jobs.find(j=>j.id===legacy?.ids?.[0])?.form?.accountId;
    if(legacy && legacyAccountId){this.data.queues[legacyAccountId] ||= legacy;this.data.queue=null;}
    const queues=[...Object.values(this.data.queues),...(this.data.queue?[this.data.queue]:[])];
    for(const job of this.data.jobs) {
      if(job.form)delete job.form.geminiApiKey;
      if(job.status==='publishing') {job.status='uncertain';job.error='PC 엔진이 종료되어 발행 결과를 확인하지 못했습니다. 자동 재발행하지 않습니다.';}
      else if(['generating','waiting_model','paused','image_pending'].includes(job.status)) {job.status='failed';job.error=[job.error || job.modelError?.detail,'PC 엔진이 종료되어 이 작업을 중단했습니다. 다음 아이템으로 진행합니다.'].filter(Boolean).join('\n');}
      else if(job.status==='queued' && !queues.some(q=>q?.running && q.ids?.includes(job.id))){job.status='skipped';job.error='실행되지 않은 이전 대기 작업입니다.';}
    }
    for(const q of queues){
      const current=q?.ids?.[q.index];if(!q?.running || !current || this.job(current).status==='queued')continue;
      const interrupted=this.job(current);
      q.index++;if(['failed','uncertain'].includes(interrupted.status))q.cycleFailures=(q.cycleFailures || 0)+1;
      q.reason='엔진 재시작 · 이전 아이템 결과를 기록하고 다음 작업으로 진행';
    }
    this.save();
  }
  save(){atomic(this.file,this.data);this.revision=Math.max(this.revision+1,Date.now());for(const listener of this.changeListeners)listener(this.revision);}
  subscribe(listener){this.changeListeners.add(listener);return ()=>this.changeListeners.delete(listener);}
  migrateTistoryAccounts(){
    const {tistoryAccount}=require('../vendor/blogauto/src/lib/tistoryTarget');
    for(const source of [...this.data.accounts]){
      if(!source.tistoryBlogId)continue;
      const target=tistoryAccount(source.tistoryBlogId);
      let account=this.data.accounts.find(a=>a.id===target.id);
      if(!account){account={...target,categories:[],...(source.archivedAt?{archivedAt:source.archivedAt}:{})};this.data.accounts.push(account);}
      for(const item of this.data.items.filter(i=>i.accountId===source.id)){
        this.data.items.push({...structuredClone(item),id:crypto.randomUUID(),accountId:account.id,category:item.tistoryCategory || item.category,categoryId:''});
      }
      delete source.tistoryBlogId;
    }
  }
  account(id){const a=this.data.accounts.find(a=>a.id===id && !a.archivedAt);if(!a)throw Error('사용 중인 블로그 계정을 선택하세요. 삭제한 계정은 먼저 복원하세요.');return a;}
  job(id){const j=this.data.jobs.find(j=>j.id===id);if(!j)throw Error('작업을 찾을 수 없습니다.');return j;}
  patchJob(id,changes){Object.assign(this.job(id),changes,{updatedAt:new Date().toISOString()});this.save();return this.job(id);}
  event(id,message,level='info',agent='main'){
    const job=this.job(id);job.events ||= [];job.events.push({at:new Date().toISOString(),message:String(message),level,agent});job.events=job.events.slice(-160);this.save();
  }
  addJob(form){const job={id:crypto.randomUUID(),form:structuredClone(form),status:'queued',createdAt:new Date().toISOString(),events:[],publications:{}};this.data.jobs.push(job);this.save();return job;}
}
module.exports={Store,atomic,read,defaults};
