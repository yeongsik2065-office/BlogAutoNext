// The queue belongs to the engine, never to a browser view.
class Scheduler {
  constructor(store,execute,accountId=null){this.store=store;this.execute=execute;this.accountId=accountId;this.active=false;this.timer=null;}
  queue(){return this.accountId?this.store.data.queues?.[this.accountId]:this.store.data.queue;}
  setQueue(queue){if(this.accountId){this.store.data.queues ||= {};this.store.data.queues[this.accountId]=queue;}else this.store.data.queue=queue;}
  start(forms,preferences={}){
    if(this.active || this.queue()?.running)throw Error('이 블로그에서 진행 중인 작업이 있습니다. 현재 작업을 마친 뒤 시작하세요.');
    if(!forms.length)throw Error('작성 아이템을 먼저 추가하세요.');
    if(this.accountId && forms.some(form=>form.accountId!==this.accountId))throw Error('다른 블로그의 아이템은 이 대기열에 넣을 수 없습니다.');
    const ids=forms.map(f=>this.store.addJob(f).id);
    this.setQueue({running:true,ids,index:0,forms:structuredClone(forms),repeat:preferences.repeatMode!=='none',minutes:preferences.repeatMode==='repeat'?Math.min(10080,Math.max(1,Number(preferences.repeatMinutes)||60)):0,itemMinutes:Math.min(10080,Math.max(0,Math.floor(Number(preferences.itemIntervalMinutes)||0))),nextItemAt:null,nextRunAt:null,cycleFailures:0,cycleNoTopic:0});this.store.save();
    this.tick();return ids;
  }
  skipRemaining(q){for(const id of q.ids.slice(q.index)){const j=this.store.job(id);if(j.status==='queued')this.store.patchJob(id,{status:'skipped',error:'대기열이 중지되어 실행하지 않았습니다.'});}}
  stop(){clearTimeout(this.timer);const q=this.queue();if(q){q.running=false;q.nextItemAt=null;q.nextRunAt=null;q.reason='현재 작업 완료 후 종료';this.skipRemaining(q);this.store.save();}}
  recover(){
    const q=this.queue();if(!q?.running)return;
    const due=q.nextRunAt || q.nextItemAt;
    const delay=due?Math.max(0,Date.parse(due)-Date.now()):300;
    this.timer=setTimeout(()=>{
      if(!q.running)return;
      if(q.nextRunAt){q.ids=q.forms.map(f=>this.store.addJob(f).id);q.index=0;q.cycleFailures=0;q.cycleNoTopic=0;q.nextRunAt=null;this.store.save();}
      q.nextItemAt=null;
      this.tick();
    },Number.isFinite(delay)?delay:300);
  }
  async tick(){
    const q=this.queue();if(this.active || !q?.running)return;
    if(q.nextItemAt && Date.parse(q.nextItemAt)>Date.now())return;
    q.nextItemAt=null;
    if(q.index>=q.ids.length){
      if((q.cycleFailures || 0)>=q.ids.length){q.running=false;q.nextRunAt=null;q.reason=(q.cycleNoTopic || 0)>=q.ids.length?'모든 아이템에서 새로운 소재를 찾지 못해 반복을 중지했습니다.':'이번 목록의 모든 아이템에 오류가 발생해 반복을 중지했습니다.';this.store.save();return;}
      if(q.repeat===false){q.running=false;q.nextItemAt=null;q.nextRunAt=null;q.reason='전체 아이템을 한 번씩 실행했습니다.';this.store.save();return;}
      if(!q.forms.length){q.running=false;q.nextRunAt=null;q.reason='일회용 아이템 작업이 완료되어 목록을 종료했습니다.';this.store.save();return;}
      if(q.minutes===0){q.ids=q.forms.map(f=>this.store.addJob(f).id);q.index=0;q.cycleFailures=0;q.cycleNoTopic=0;q.nextRunAt=null;this.store.save();setImmediate(()=>this.tick());return;}
      q.nextRunAt=new Date(Date.now()+q.minutes*60000).toISOString();this.store.save();
      this.timer=setTimeout(()=>{if(!q.running)return;q.ids=q.forms.map(f=>this.store.addJob(f).id);q.index=0;q.cycleFailures=0;q.cycleNoTopic=0;q.nextRunAt=null;this.tick();},q.minutes*60000);return;
    }
    this.active=true;
    try {await this.execute(q.ids[q.index]);}
    catch(error){q.cycleFailures=(q.cycleFailures || 0)+1;const noTopic=error.code==='NO_NEW_TOPIC';if(noTopic)q.cycleNoTopic=(q.cycleNoTopic || 0)+1;const job=this.store.job(q.ids[q.index]);if(!['failed','uncertain','skipped'].includes(job.status))this.store.patchJob(job.id,{status:noTopic?'skipped':'failed',error:error.message});this.store.event(job.id,noTopic?'새로운 소재가 없어 이 아이템을 건너뛰고 다음 아이템으로 진행합니다.':'이 아이템은 오류로 종료했습니다. 다음 아이템으로 진행합니다.',noTopic?'warn':'error');}
    finally{this.active=false;q.index++;this.store.save();}
    if(q.running && q.index<q.ids.length && q.itemMinutes>0){
      q.nextItemAt=new Date(Date.now()+q.itemMinutes*60000).toISOString();this.store.save();
      this.timer=setTimeout(()=>this.tick(),q.itemMinutes*60000);
    }else if(q.running)queueMicrotask(()=>this.tick());
  }
}
class SchedulerPool {
  constructor(store,execute,maxConcurrent=2){this.store=store;this.execute=execute;this.maxConcurrent=maxConcurrent;this.schedulers=new Map();this.manual=new Set();this.running=0;this.waiters=[];}
  scheduler(accountId){
    if(!accountId)throw Error('블로그 계정을 선택하세요.');
    if(!this.schedulers.has(accountId))this.schedulers.set(accountId,new Scheduler(this.store,id=>this.withSlot(()=>this.store.data.queues?.[accountId]?.running?this.execute(id):undefined),accountId));
    return this.schedulers.get(accountId);
  }
  acquire(){if(this.running<this.maxConcurrent){this.running++;return Promise.resolve();}return new Promise(resolve=>this.waiters.push(resolve));}
  release(){const next=this.waiters.shift();if(next)next();else this.running--;}
  async withSlot(action){await this.acquire();try{return await action();}finally{this.release();}}
  start(accountId,forms,preferences){if(this.manual.has(accountId))throw Error('이 블로그에서 발행 중인 원고가 있습니다.');return this.scheduler(accountId).start(forms,preferences);}
  stop(accountId){this.scheduler(accountId).stop();}
  recover(){for(const [accountId,q] of Object.entries(this.store.data.queues || {}))if(q?.running)this.scheduler(accountId).recover();}
  busy(accountId){return this.manual.has(accountId) || Boolean(this.store.data.queues?.[accountId]?.running) || Boolean(this.schedulers.get(accountId)?.active);}
  anyBusy(){return this.manual.size>0 || [...this.schedulers.values()].some(s=>s.active) || Object.values(this.store.data.queues || {}).some(q=>q?.running);}
  activeAccounts(){return [...new Set([...this.manual,...[...this.schedulers.entries()].filter(([,s])=>s.active).map(([id])=>id)])];}
  runManual(accountId,action){if(this.busy(accountId))throw Error('이 블로그에서 진행 중인 작업이 있습니다.');this.manual.add(accountId);return this.withSlot(action).finally(()=>{this.manual.delete(accountId);this.store.save();});}
}
module.exports={Scheduler,SchedulerPool};
