const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const config=require('./config');
const {profileDataDir}=require('../vendor/blogauto/src/lib/chromeLauncher');

function attachmentIds(value){
  const ids=new Set();
  for(const note of value?.writingNotes || [])for(const attachment of note.attachments || [])if(attachment.id)ids.add(attachment.id);
  for(const slot of [value?.itemImages?.title,value?.itemImages?.ending,...(value?.itemImages?.body || [])])if(slot?.attachment?.id)ids.add(slot.attachment.id);
  return ids;
}

function purgeAccount(controller,id){
  const {store,bridge,scheduler}=controller,d=store.data;
  const account=d.accounts.find(a=>a.id===id);
  if(!account)throw Error('삭제할 블로그를 찾지 못했습니다.');
  if(controller.busy(id))throw Error('이 블로그의 진행 중인 작업을 마친 뒤 삭제하세요.');
  const dependent=d.items.find(i=>i.accountId!==id && i.kind==='article_copy' && i.sourceAccountId===id);
  if(dependent)throw Error('다른 블로그에 이 블로그의 글을 복사할 일회용 아이템이 있습니다. 해당 아이템의 복사를 완료하거나 삭제한 뒤 다시 시도하세요.');
  const queued=d.jobs.find(j=>j.form?.accountId!==id && j.form?.copySourceAccountId===id && !j.result?.publishable && !['archived','failed','skipped'].includes(j.status));
  if(queued)throw Error('다른 블로그에 이 블로그의 원고를 기다리는 작업이 있습니다. 해당 작업을 마친 뒤 삭제하세요.');
  const root=path.resolve(store.root),profileRoot=path.resolve(account.profileRoot || root);
  if(profileRoot!==root && profileRoot!==path.resolve(config.legacyRoot))throw Error('전용 Chrome 프로필의 저장 위치를 확인할 수 없어 삭제를 중단했습니다.');
  const jobs=d.jobs.filter(j=>j.form?.accountId===id),jobIds=new Set(jobs.map(j=>j.id));
  if(!/^[a-zA-Z0-9_-]+$/.test(id) || jobs.some(j=>!/^[a-zA-Z0-9_-]+$/.test(j.id)))throw Error('저장된 블로그 또는 작업 ID를 확인할 수 없어 삭제를 중단했습니다.');
  const items=d.items.filter(i=>i.accountId===id);
  const remainingItems=d.items.filter(i=>i.accountId!==id),remainingJobs=d.jobs.filter(j=>j.form?.accountId!==id);
  const neededAttachments=new Set();
  for(const item of remainingItems)for(const key of attachmentIds(item))neededAttachments.add(key);
  for(const job of remainingJobs)for(const key of attachmentIds(job.form))neededAttachments.add(key);
  const removedAttachments=new Set();
  for(const item of items)for(const key of attachmentIds(item))if(!neededAttachments.has(key))removedAttachments.add(key);
  for(const job of jobs)for(const key of attachmentIds(job.form))if(!neededAttachments.has(key))removedAttachments.add(key);
  const targets=[profileDataDir(profileRoot,account),path.join(root,'account-assets',id)];
  for(const job of jobs){
    targets.push(path.join(root,'jobs',job.id));
    const imageDir=path.join(root,'image',job.id);
    if(!remainingJobs.some(other=>JSON.stringify(other.result || {}).includes(job.id)))targets.push(imageDir);
  }
  for(const key of removedAttachments){
    const meta=d.attachments?.[key];
    if(/^[a-f0-9]{64}$/.test(key) && ['png','jpg','webp'].includes(meta?.ext))targets.push(path.join(root,'attachments',`${key}.${meta.ext}`));
  }
  const staged=[];
  const restore=()=>{for(const [original,temporary] of staged.reverse())if(fs.existsSync(temporary))fs.renameSync(temporary,original);};
  try{
    for(const target of targets){
      if(!fs.existsSync(target))continue;
      if(fs.lstatSync(target).isSymbolicLink())throw Error('삭제 대상에 연결된 폴더가 있어 중단했습니다: '+target);
      const base=target.startsWith(profileRoot+path.sep) && target===profileDataDir(profileRoot,account)?profileRoot:root;
      const actualParent=fs.realpathSync(path.dirname(target)),actualBase=fs.realpathSync(base);
      if(actualParent!==actualBase && !actualParent.startsWith(actualBase+path.sep))throw Error('삭제 대상이 저장 폴더 밖을 가리켜 중단했습니다: '+target);
      const temporary=target+'.deleting-'+crypto.randomUUID();
      fs.renameSync(target,temporary);staged.push([target,temporary]);
    }
  }catch(error){restore();throw Error('블로그 파일을 삭제할 수 없습니다. 전용 Chrome 창을 닫고 다시 시도하세요. '+error.message);}
  const previous=structuredClone(d);
  try{
    d.accounts=d.accounts.filter(a=>a.id!==id);
    d.items=remainingItems;
    d.jobs=remainingJobs;
    d.history=d.history.filter(h=>h.account_id!==id && !jobIds.has(h.id));
    delete d.queues[id];
    for(const key of removedAttachments)delete d.attachments[key];
    store.save();
  }catch(error){store.data=previous;restore();throw error;}
  bridge.cancelAccount(id);scheduler.schedulers.delete(id);
  const leftovers=[];
  for(const [,temporary] of staged){try{fs.rmSync(temporary,{recursive:true,force:true,maxRetries:3,retryDelay:200});}catch{leftovers.push(temporary);}}
  return {removedJobs:jobs.length,removedItems:items.length,leftovers};
}
module.exports={purgeAccount};
