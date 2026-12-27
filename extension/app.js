const $=id=>document.getElementById(id);
const esc=value=>String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let state=null,local=null,profileTarget=null,libraryRows=[],librarySourceId='',libraryRefreshedAt=0,editingItemId='',lastAccount='',detailId='',watchGeneration=0,dragging=false,settingsInitialized=false,toastTimer,noteRows=[];
let appRelease=null,itemImages=null,itemDirty=false,savingItem=false,startingQueue=false;
function setItemDirty(dirty){
  itemDirty=dirty;
  $('start').textContent=itemDirty?'저장 후 목록 실행':'목록 실행';
}
function uploadsPending(){
  return noteRows.some(note=>uploadingNotes.has(note)) || (itemImages && [itemImages.title,itemImages.ending,...itemImages.body].some(s=>s.mode==='attach' && uploadingImages.has(s)));
}
function updateItemButtons(){
  const pending=!$('item-form').hidden && uploadsPending();
  const accountId=$('write-account').value;
  $('save-item').disabled=Boolean(pending || savingItem || startingQueue);
  $('start').disabled=Boolean(pending || savingItem || startingQueue || state?.activeAccounts?.includes(accountId) || state?.queues?.[accountId]?.running);
}
const statusNames={queued:'대기',generating:'글 생성 중',ready:'원고 확인 가능',publishing:'브라우저 작성 중',done:'완료',failed:'오류 기록',uncertain:'발행 결과 불확실',skipped:'실행 안 함',archived:'보관'};
async function send(type,extra={}){const response=await chrome.runtime.sendMessage({type,...extra});if(response?.error)throw Error(response.error);return response?.result;}
const rpc=(action,args={})=>send('next.rpc',{action,args});
function toast(message,error=false){clearTimeout(toastTimer);$('toast').textContent=message;$('toast').className=error?'error':'';$('toast').hidden=false;toastTimer=setTimeout(()=>$('toast').hidden=true,error?10000:5000);}
function tab(name){document.querySelectorAll('[data-page]').forEach(el=>el.hidden=el.dataset.page!==name);document.querySelectorAll('[data-tab]').forEach(el=>el.classList.toggle('selected',el.dataset.tab===name));}
function bind(id,fn){$(id).addEventListener('click',async()=>{const b=$(id);b.disabled=true;try{await fn();}catch(e){toast(e.message,true);}finally{b.disabled=false;}});}
function account(){const a=state?.accounts.find(a=>a.id===$('write-account').value);if(!a)throw Error('설정에서 블로그를 추가하고 선택하세요.');return a;}
function settingsAccount(){const a=state?.accounts.find(a=>a.id===$('settings-account').value);if(!a)throw Error('저장된 블로그를 선택하세요.');return a;}
function connectionText(a){if(!a.connection?.connected)return '이 블로그의 Chrome 확장이 연결되지 않았습니다.';const names={valid:'로그인 확인됨',expired:'로그인이 필요합니다',account_mismatch:'로그인 계정 확인 필요',unknown:'로그인 확인 대기',security_check:'네이버 보안 확인 필요',waiting_login:'Chrome에서 로그인해 주세요',checking:'로그인 확인 중'};return names[a.connection.status] || '확장 연결됨';}
function option(value,name){return `<option value="${esc(value)}">${esc(name)}</option>`;}
function renderAccounts(){
  const connection=local?.connection;
  const own=state.accounts.find(a=>a.id===connection?.accountId);
  const detected=state.accounts.find(a=>(a.platform || 'naver')===profileTarget?.platform && a.blogId===profileTarget?.blogId);
  const current=own?.id || $('write-account').value || detected?.id || localStorage.getItem('account') || state.accounts[0]?.id || '';
  $('write-account').innerHTML=state.accounts.length?state.accounts.map(a=>option(a.id,`${a.platform==='tistory'?'티스토리':'네이버'} · ${a.label || a.blogId}`)).join(''):option('','설정에서 블로그를 추가하세요');
  $('write-account').value=state.accounts.some(a=>a.id===current)?current:state.accounts[0]?.id || '';
  $('write-account').disabled=Boolean(connection && own);
  const setting=settingsInitialized?$('settings-account').value:$('write-account').value;settingsInitialized=true;$('settings-account').innerHTML=option('','새 블로그 추가')+state.accounts.map(a=>option(a.id,`${a.platform==='tistory'?'티스토리':'네이버'} · ${a.label || a.blogId}`)).join('');$('settings-account').value=setting;
  if(lastAccount!==$('write-account').value)loadAccount();
}
function loadAccount(){
  lastAccount=$('write-account').value;localStorage.setItem('account',lastAccount);editingItemId='';detailId='';$('job-detail').hidden=true;$('item-form').hidden=true;setItemDirty(false);
  const a=state.accounts.find(a=>a.id===lastAccount);if(!a)return;
  renderCategories();renderItems();renderConnection();renderImportAccounts();renderImportTargetCategories();loadPreferences();if(!$('import-panel').hidden)loadLibrary().catch(e=>toast(e.message,true));
}
function renderConnection(){
  const a=state?.accounts.find(a=>a.id===$('write-account').value);
  $('account-status').textContent=a?connectionText(a):'설정에서 블로그를 추가하세요.';
  $('bind-current').textContent=local?.connection?.accountId===a?.id?'이 Chrome 연결 갱신':'이 Chrome과 연결';
  $('bind-current').disabled=false;
}
function renderCategories(preferred){
  const a=account(),previous=preferred || $('category-select').value;
  const remote=a.remoteCategories || [],rows=remote.map(c=>({key:'remote:'+c.id,name:c.name}));
  for(const c of a.categories || [])if(!remote.some(r=>r.id===c.remoteId || r.name===c.name))rows.push({key:'saved:'+c.id,name:c.name});
  for(const item of state.items || [])if(item.accountId===a.id && !rows.some(r=>r.name===item.category))rows.push({key:'item:'+item.category,name:item.category});
  $('category-select').innerHTML=option('','카테고리 선택')+rows.map(c=>option(c.key,c.name)).join('')+option('manual','직접 입력');
  $('category-select').value=rows.some(r=>r.key===previous)?previous:rows[0]?.key || 'manual';loadCategory();
}
function loadCategory(){
  const a=account(),v=$('category-select').value;
  const remote=v.startsWith('remote:')?(a.remoteCategories || []).find(c=>'remote:'+c.id===v):null;
  const saved=a.categories.find(c=>'saved:'+c.id===v);
  const item=(state.items || []).find(i=>i.accountId===a.id && 'item:'+i.category===v);
  $('manual-category').hidden=v!=='manual';if(v!=='manual')$('category-name').value=remote?.name || saved?.name || item?.category || '';
}
function preferences(){return {...state.preferences,mode:$('mode').value,repeatMode:$('repeat').value,repeatMinutes:Number($('interval').value),itemIntervalMinutes:Number($('item-interval').value),publishVisibility:$('visibility').value,publishScheduleMode:$('schedule').value,reserveAfterHours:Number($('reserve-hours').value)};}
function loadPreferences(){const a=state?.accounts.find(a=>a.id===$('write-account').value),p={...state.preferences,...a?.runPreferences};$('mode').value=p.mode;$('repeat').value=p.repeatMode;$('interval').value=p.repeatMinutes;$('item-interval').value=p.itemIntervalMinutes || 0;$('visibility').value=p.publishVisibility==='public'?'public':'private';$('schedule').value=p.publishScheduleMode;$('reserve-hours').value=p.reserveAfterHours;$('codex-path').value=p.codexCmdPath || '';if(p.codexModel){$('codex-model').innerHTML=option('','Codex 기본 모델')+option(p.codexModel,p.codexModel);$('codex-model').value=p.codexModel;}for(const role of ['main','research','writer','image'])$('agent-'+role).value=p.agentModels?.[role] || 'high';loadAISettings(p);toggleOptions();}
function toggleOptions(){const tistory=state?.accounts.find(a=>a.id===$('write-account').value)?.platform==='tistory';$('mode').querySelector('[value="draft"]').disabled=tistory;if(tistory && $('mode').value==='draft')$('mode').value='generate';$('publish-options').hidden=$('mode').value!=='publish';$('reserve-field').hidden=$('schedule').value!=='reserve';$('interval-field').hidden=$('repeat').value!=='repeat';const cycleText={none:'전체 목록 한 번 실행',once:'전체 목록 바로 반복',repeat:'전체 목록 대기 후 반복'};$('run-hint').textContent=`실행 가능 아이템 ${runnableItems().length}개 · ${cycleText[$('repeat').value] || cycleText.once}`;}
function activeItems(){return (state?.items || []).filter(i=>i.accountId===$('write-account').value&&!i.archivedAt);}
function runnableItems(){return activeItems().filter(i=>i.enabled!==false&&!i.pendingJobId&&!i.blockedJobId);}
function renderItems(){
  if(dragging)return;const items=activeItems();$('new-item').disabled=$('import-open').disabled=!state?.accounts?.some(a=>a.id===$('write-account').value);$('item-list').innerHTML=items.length?items.map((i,n)=>{const copy=i.kind==='article_copy',source=state.accounts.find(a=>a.id===i.sourceAccountId);return `<article class="item-card${copy?' article-copy':''}${i.enabled===false?' item-disabled':''}" draggable="true" data-item="${esc(i.id)}"><span class="drag-handle" title="끌어서 순서 변경">⠿</span><div class="item-copy"><b>${n+1}. ${copy?'<span class="copy-badge">글 복사 · 1회</span>':''}${esc(i.category)}</b><span>${esc(copy?i.sourceTitle || i.keyword:i.keyword)}</span><small>${esc(copy?`${source?.label || source?.blogId || '다른 블로그'}에서 불러옴${i.pendingJobId?' · 원고 확인 대기':i.blockedJobId?' · 발행 결과 확인 필요':''}`:i.publishPurpose || i.userWritingPrompt || '추가 목적 없음')}</small>${copy?'':`<small>${esc(narrativeLabels[i.narrativeMode] || narrativeLabels.explain)} · ${esc(evidenceLabels[i.evidenceMode] || (i.trustBlogAsSource?evidenceLabels.source:evidenceLabels.standard))} · 본문 ${esc(i.articleMinCharacters ?? 1800)}~${esc(i.articleMaxCharacters ?? 3000)}자</small>`}</div>${copy?'':`<button data-edit="${esc(i.id)}" title="수정">수정</button>`}<button data-remove="${esc(i.id)}" class="minus" title="목록에서 삭제" aria-label="삭제">−</button></article>`;}).join(''):'<p class="muted">작성 아이템이 없습니다. ＋ 신규 작성 또는 ＋ 불러오기로 추가하세요.</p>';
  toggleOptions();renderLoadItems();
}
function renderImportTargetCategories(){const a=state?.accounts.find(a=>a.id===$('write-account').value),previous=$('import-target-category').value,names=new Set();for(const c of a?.remoteCategories || [])names.add(c.name);for(const c of a?.categories || [])names.add(c.name);for(const i of activeItems())names.add(i.category);$('import-target-category').innerHTML=option('','카테고리를 선택하세요')+[...names].filter(Boolean).map(name=>option(name,name)).join('');if(names.has(previous))$('import-target-category').value=previous;}
function renderImportAccounts(){const current=$('import-account').value,rows=state.accounts.filter(a=>a.id!==$('write-account').value);$('import-account').innerHTML=option('','출처 블로그 선택')+rows.map(a=>option(a.id,`${a.platform==='tistory'?'티스토리':'네이버'} · ${a.label || a.blogId}`)).join('');if(rows.some(a=>a.id===current))$('import-account').value=current;else{libraryRows=[];librarySourceId='';}renderImportCategories();}
function renderImportCategories(){const source=state.accounts.find(a=>a.id===$('import-account').value),previous=$('import-category').value,names=new Set();for(const i of state.items || [])if(i.accountId===source?.id && i.kind!=='article_copy')names.add(i.category);$('import-category').innerHTML=option('','카테고리를 선택하세요')+[...names].filter(Boolean).map(name=>option(name,name)).join('');if(names.has(previous))$('import-category').value=previous;renderImportItems();}
function renderImportItems(){const sourceId=$('import-account').value,category=$('import-category').value,previous=$('import-item').value,rows=state.items.filter(i=>i.accountId===sourceId && i.kind!=='article_copy' && category && i.category===category);$('import-item').innerHTML=option('','아이템을 선택하세요')+rows.map(i=>option(i.id,`${i.archivedAt?'삭제 기록 · ':''}${i.keyword}`)).join('');if(rows.some(i=>i.id===previous))$('import-item').value=previous;renderImportArticles();}
function renderImportArticles(){const item=state.items.find(i=>i.id===$('import-item').value),previous=$('source-article').value,rows=libraryRows.filter(j=>item && (j.itemId?j.itemId===item.id:j.category===item.category && j.keyword===item.keyword));$('source-article').innerHTML=option('','작성된 글을 선택하세요')+rows.map(j=>option(j.id,`${j.title} · ${new Date(j.createdAt).toLocaleDateString('ko-KR')}`)).join('');if(rows.some(j=>j.id===previous))$('source-article').value=previous;}
async function loadLibrary(){const a=state?.accounts.find(a=>a.id===$('write-account').value),sourceId=$('import-account').value;if(!a || !sourceId){libraryRows=[];librarySourceId='';renderImportCategories();return;}const rows=await rpc('job.library',{accountId:a.id,sourceAccountId:sourceId});if($('import-account').value!==sourceId)return;libraryRows=rows;librarySourceId=sourceId;libraryRefreshedAt=Date.now();renderImportCategories();}
function renderLoadItems(){const previous=$('load-item').value,a=$('write-account').value;const rows=(state?.items || []).filter(i=>i.accountId===a && i.kind!=='article_copy');$('load-item').innerHTML=option('','빈 작성란으로 시작')+rows.map(i=>option(i.id,`${i.archivedAt?'삭제 기록':'현재 등록'} · ${i.category} · ${i.keyword}`)).join('');if(rows.some(i=>i.id===previous))$('load-item').value=previous;}
function syncNotes(){document.querySelectorAll('#notes-list [data-note-row]').forEach((row,index)=>{if(noteRows[index])noteRows[index].text=row.querySelector('textarea').value;});}
function renderNotes(){
  $('notes-list').innerHTML=noteRows.map((note,index)=>`<div class="note-card" data-note-row="${index}"><div class="label-row"><b>화자·상황 ${index+1}</b><button type="button" class="link" data-note-remove="${index}" ${noteRows.length===1?'disabled':''}>− 삭제</button></div><textarea data-note-text maxlength="1200" rows="4" aria-label="화자·상황 ${index+1}" placeholder="예: 초보 사육자의 눈높이로, 처음 사육장을 꾸미는 상황을 친근하게 설명해 주세요. 첨부한 사진은 사육장 배치를 보여 주는 본문 이미지의 참고로 사용해 주세요.">${esc(note.text)}</textarea><div class="row wrap"><button type="button" data-note-attach="${index}">📎 이미지 첨부</button><input type="file" data-note-file="${index}" accept="image/png,image/jpeg,image/webp" multiple hidden></div><div class="note-attachments">${note.attachments.map((file,n)=>`<div class="note-attachment"><img data-attachment-preview="${esc(file.id)}" alt="${esc(file.name)}"><span>${esc(file.name)}</span><button type="button" class="minus" data-attachment-remove="${index}:${n}" aria-label="첨부 제거">−</button></div>`).join('')}</div></div>`).join('');
  $('notes-list').querySelectorAll('[data-attachment-preview]').forEach(img=>send('next.attachment',{id:img.dataset.attachmentPreview}).then(src=>{if(img.isConnected)img.src=src;}).catch(()=>{}));
}
const narrativeLabels={explain:'설명형',persona:'역할 화자형',fiction:'가상 사례형'};
const evidenceLabels={practical:'실용',standard:'표준',strict:'엄격',source:'원문 중심'};
function writingSettingsHint(){
  $('narrative-hint').textContent={explain:'질문에 직접 답하는 안내문을 씁니다.',persona:'화자·상황에 적은 역할의 관점과 말투로 씁니다.',fiction:'가상 인물·장면으로 설명하며, 도입에 가상 사례임을 짧게 밝힙니다.'}[$('narrative-mode').value];
  $('evidence-hint').textContent={practical:'핵심 결론·수치·안전을 확인하고 부족한 부가 정보는 제외합니다.',standard:'핵심 사실과 원문을 연결해 조건과 의미를 확인합니다.',strict:'판단에 영향을 주는 세부 사실·수치·조건·시점까지 대조합니다.',source:'제공된 원문을 요약·리뷰하며 독립적인 사실 확인은 하지 않습니다.'}[$('evidence-mode').value];
}
$('narrative-mode').addEventListener('change',writingSettingsHint);
$('evidence-mode').addEventListener('change',writingSettingsHint);
const newImageSlot=mode=>({mode,ratio:'16:9',url:''});
function defaultItemImages(item){const p={...state.preferences,...account().runPreferences},old=item && !item.itemImages;const count=old?(p.maxBodyImages===0?0:10):3;return {title:{...newImageSlot(old && p.includeTitleImage===false?'none':'generate'),ratio:p.titleImageAspectRatio || '16:9',url:item?.imageLinks?.title || ''},ending:newImageSlot('none'),body:Array.from({length:count},(_,i)=>({...newImageSlot('generate'),ratio:p.bodyImageAspectRatio || '16:9',url:item?.imageLinks?.body?.find(link=>Number(link.sequence)===i+1)?.url || ''}))};}
function syncItemImages(){if(!itemImages)return;for(const row of document.querySelectorAll('[data-image-slot]')){const key=row.dataset.imageSlot,slot=key==='title'||key==='ending'?itemImages[key]:itemImages.body[Number(key)];if(!slot)continue;slot.mode=row.querySelector('[data-image-mode]').value;slot.ratio=row.querySelector('[data-image-ratio]').value;slot.url=row.querySelector('[data-image-url]').value.trim();}}
const uploadingImages=new WeakMap(),uploadingNotes=new WeakSet();
function imageSlot(key){return key==='title'||key==='ending'?itemImages[key]:itemImages.body[Number(key)];}
function showItemFile(row,slot,preview){
  const wrap=row.querySelector('[data-file-wrap]'),file=slot.attachment;
  wrap.hidden=slot.mode!=='attach';
  if(wrap.hidden)return;
  const pending=uploadingImages.has(slot),name=wrap.querySelector('[data-image-name]'),img=wrap.querySelector('img');
  wrap.querySelector('button').disabled=pending;
  name.textContent=pending?uploadingImages.get(slot)+' · 준비 중…':file?.name || '선택된 파일 없음';
  name.title=name.textContent;
  img.hidden=true;
  if(!file || pending)return;
  if(preview){img.src=preview;img.hidden=false;return;}
  send('next.attachment',{id:file.id}).then(src=>{
    if(img.isConnected && slot.attachment===file && !uploadingImages.has(slot) && src){
      img.src=src;img.hidden=false;
    }
  }).catch(()=>{if(img.isConnected && slot.attachment===file)img.hidden=true;});
}
function renderItemImages(){
  const ratios=['16:9','1:1','4:3','3:4','9:16'];
  const render=(key,label,slot,off)=>`<div class="note-card" data-image-slot="${key}"><b>${label}</b>
    <label>사용 방식<select data-image-mode>${(off?['none','generate','attach']:['generate','attach']).map(v=>option(v,{none:'사용 안 함',generate:'AI 이미지 생성',attach:'이미지 첨부'}[v])).join('')}</select></label>
    <label data-ratio-wrap>생성 이미지 비율<select data-image-ratio>${ratios.map(v=>option(v,v)).join('')}</select></label>
    <div data-file-wrap hidden><input type="file" hidden data-image-file accept="image/png,image/jpeg,image/webp">
      <button type="button" data-image-pick aria-label="${label} 파일 선택">파일 선택</button>
      <span data-image-name aria-live="polite"></span><img hidden width="52" height="52" alt="${label} 미리보기">
    </div>
    <label>이미지 링크<input data-image-url placeholder="https://... 또는 tel:전화번호" value="${esc(slot.url || '')}"></label></div>`;
  $('item-images').innerHTML=render('title','대표 이미지',itemImages.title,true)+render('ending','마무리 이미지',itemImages.ending,true);
  $('middle-images').innerHTML=itemImages.body.map((slot,i)=>render(String(i),`중간 이미지 ${i+1}`,slot,false)).join('');
  $('middle-count').value=String(itemImages.body.length);
  updateItemButtons();
  for(const row of document.querySelectorAll('[data-image-slot]')){
    const slot=imageSlot(row.dataset.imageSlot);
    row.querySelector('[data-image-mode]').value=slot.mode;
    row.querySelector('[data-image-ratio]').value=slot.ratio;
    row.querySelector('[data-ratio-wrap]').hidden=slot.mode!=='generate';
    showItemFile(row,slot);
  }
}
function clearItemForm(){setItemDirty(false);editingItemId='';$('item-form-title').textContent='신규 작성 설정';$('load-item').value='';$('keyword').value='';itemImages=defaultItemImages();renderItemImages();$('allow-rewrite').checked=false;noteRows=[{text:'',attachments:[]}];renderNotes();$('tone').value='';$('purpose').value='';$('excluded').value='';$('article-min').value='1800';$('article-max').value='3000';$('search-channel').value='blog';$('freshness').value='auto';$('narrative-mode').value='explain';$('evidence-mode').value='standard';writingSettingsHint();$('category-select').value='';$('category-name').value='';loadCategory();$('item-form').hidden=false;}
function fillItem(item,edit=false){
  setItemDirty(!edit);editingItemId=edit?item.id:'';$('item-form-title').textContent=edit?'작성 아이템 수정':'불러온 내용으로 신규 작성';
  const a=account(),remote=(a.remoteCategories || []).find(c=>(item.accountId===a.id && c.id===item.categoryId) || c.name===item.category),saved=(a.categories || []).find(c=>c.name===item.category);
  $('category-select').value=remote?'remote:'+remote.id:saved?'saved:'+saved.id:[...$('category-select').options].some(o=>o.value==='item:'+item.category)?'item:'+item.category:'manual';loadCategory();$('category-name').value=item.category;
  $('keyword').value=item.keyword || '';$('allow-rewrite').checked=item.allowRewrite===true;noteRows=(item.writingNotes?.length?item.writingNotes:[{text:item.userWritingPrompt || '',attachments:[]}]).map(note=>({text:note.text || '',attachments:(note.attachments || []).map(file=>({...file}))}));renderNotes();$('tone').value=item.preferredTone || '';$('purpose').value=item.publishPurpose || '';$('excluded').value=item.excludedTopics || '';$('article-min').value=item.articleMinCharacters ?? 1800;$('article-max').value=item.articleMaxCharacters ?? 3000;
  itemImages=item.itemImages?structuredClone(item.itemImages):defaultItemImages(item);renderItemImages();$('search-channel').value=item.searchChannel || 'blog';$('freshness').value=item.freshnessLevel || 'auto';$('narrative-mode').value=item.narrativeMode || 'explain';$('evidence-mode').value=item.evidenceMode || (item.trustBlogAsSource?'source':'standard');writingSettingsHint();$('item-form').hidden=false;
}
async function saveItem(){const v=$('category-select').value;if(!v)throw Error('카테고리를 선택하세요.');const a=account();const saved=(a.categories || []).find(c=>'saved:'+c.id===v);
  syncNotes();
  const min=Number($('article-min').value),max=Number($('article-max').value);if(!$('article-min').value || !$('article-max').value || !Number.isInteger(min) || !Number.isInteger(max) || min<500 || max>10000 || min>=max)throw Error('본문 글자수는 500~10000자 안에서 최소값보다 큰 최대값을 입력하세요.');
  syncItemImages();
  if(uploadsPending())throw Error('이미지 첨부가 끝난 뒤 저장할 수 있습니다.');
  const item=await rpc('item.save',{id:editingItemId || undefined,accountId:a.id,category:$('category-name').value,categoryId:v.startsWith('remote:')?v.slice(7):saved?.remoteId || '',keyword:$('keyword').value,allowRewrite:$('allow-rewrite').checked,writingNotes:noteRows,itemImages,preferredTone:$('tone').value,publishPurpose:$('purpose').value,excludedTopics:$('excluded').value,articleMinCharacters:min,articleMaxCharacters:max,searchChannel:$('search-channel').value,freshnessLevel:$('freshness').value,narrativeMode:$('narrative-mode').value,evidenceMode:$('evidence-mode').value});
  if(!item.itemImages)throw Error('실행 도우미에서 이미지 설정을 확인하지 못했습니다. 도우미를 업데이트해 주세요.');
  await refresh();$('item-form').hidden=true;editingItemId='';setItemDirty(false);return item;
}
function renderJobs(){
  const accountId=$('write-account').value,q=state.queues?.[accountId],jobs=state.jobs.filter(j=>j.form.accountId===accountId && j.status!=='archived'),active=jobs.find(j=>['generating','publishing'].includes(j.status)),accountActive=state.activeAccounts?.includes(accountId);$('job-count').textContent=jobs.length;
  $('queue-status').textContent=active?`${statusNames[active.status]} · ${active.form.category} · 창을 닫아도 작업은 유지됩니다.`:q?.nextItemAt?`다음 아이템 ${new Date(q.nextItemAt).toLocaleString('ko-KR')}`:q?.nextRunAt?`전체 목록 다시 실행 ${new Date(q.nextRunAt).toLocaleString('ko-KR')}`:q?.running?'실행 순서를 기다리는 아이템이 있습니다.':q?.reason || '대기 중인 작업이 없습니다.';
  $('stop-queue').disabled=!q?.running;$('stop-now').disabled=!accountActive && !q?.running;$('clear-cache').disabled=accountActive || q?.running;updateItemButtons();$('clear-jobs').disabled=!jobs.length || accountActive || q?.running;
  const ids=jobs.map(j=>j.id).join('|');
  if(detailId && !$('job-detail').hidden && $('jobs-list').dataset.ids===ids){
    for(const j of jobs){const slot=[...document.querySelectorAll('[data-detail-for]')].find(el=>el.dataset.detailFor===j.id),card=slot?.closest('.job');if(!card)continue;const badge=card.querySelector('.status');badge.textContent=statusNames[j.status] || j.status;badge.className=`status ${j.status}`;card.querySelector('.job-title').textContent=j.title || j.form.keyword || '새 글';card.querySelector('[data-action="delete"]').disabled=accountActive || q?.running;}
    return;
  }
  const detail=$('job-detail');
  $('jobs-list').innerHTML=jobs.length?jobs.map(j=>`<article class="card job"><div class="label-row"><span class="status ${esc(j.status)}">${esc(statusNames[j.status] || j.status)}</span><span class="job-meta">${esc(new Date(j.createdAt).toLocaleDateString('ko-KR'))}</span></div><div class="job-title">${esc(j.title || j.form.keyword || '새 글')}</div><div class="job-meta">${esc(j.form.blogId)} · ${esc(j.form.category)}${j.usage?.total?' · '+Number(j.usage.total).toLocaleString()+' 토큰':''}</div><div class="row wrap"><button data-job="${esc(j.id)}" data-action="view">${detailId===j.id?'자세히 닫기':'자세히 보기'}</button></div><div class="job-detail-slot" data-detail-for="${esc(j.id)}"></div>${j.events?.length?`<div class="job-meta">최근: ${esc(j.events.at(-1).message)}</div>`:''}<div class="job-delete-row"><button data-job="${esc(j.id)}" data-action="delete" class="link danger" ${accountActive || q?.running?'disabled':''}>삭제</button></div></article>`).join(''):'<div class="empty">아직 작업이 없습니다.<br>작성 탭에서 첫 글을 만들어 보세요.</div>';
  const slot=[...document.querySelectorAll('[data-detail-for]')].find(el=>el.dataset.detailFor===detailId);if(slot)slot.append(detail);else $('jobs-list').after(detail);
  $('jobs-list').dataset.ids=ids;
}
const routeSteps=['대기','자료 조사','본문 작성','문장 다듬기','원고 검수','이미지','발행·완료'];
function jobLogHtml(events){
  return (events || []).filter((event,index,list)=>{
    const previous=list[index-1];
    return !(previous?.agent==='main' && ['research','writer'].includes(event.agent) && previous.message===event.message && previous.level===event.level && Math.abs(new Date(event.at)-new Date(previous.at))<5000);
  }).map(e=>`<div class="${e.level==='error'?'error':''}">${esc(new Date(e.at).toLocaleTimeString('ko-KR'))} · ${esc(e.message)}</div>`).join('');
}
function routeIndex(j){
  if(j.status==='done')return 6;
  if(j.status==='publishing')return 6;
  const messages=(j.events || []).map(e=>e.message).join('\n');
  if(/이미지 \d+차|이미지 스타일|대표 이미지|본문 이미지/.test(messages))return 5;
  if(/검수 시작|검수 통과|검수 반려|메인 검증/.test(messages))return 4;
  if(/문장 다듬기|윤문/.test(messages))return 3;
  if(/본문 \d+차|본문 작성|본문 보완/.test(messages))return 2;
  if(/주제 조사|검색|원문|근거/.test(messages))return 1;
  return j.status==='ready'?4:0;
}
function routeHtml(j){const current=routeIndex(j),failed=['failed','uncertain','skipped'].includes(j.status);return `<div class="route" aria-label="작업 진행 단계">${routeSteps.map((step,index)=>`<div class="route-stop ${index<current?'passed':''} ${index===current?failed?'stopped':'current':''}"><span class="route-dot"></span><span>${esc(step)}</span></div>`).join('')}</div><p class="muted">${failed?'중단된 단계':j.status==='done'?'모든 단계 완료':`현재 단계: ${routeSteps[current]}`}</p>`;}
function canRetryPublication(j){return j.status==='failed' && j.result?.publishable===true && Boolean(j.result.article?.trim()) && ['publish','draft'].includes(j.form.mode) && !Object.values(j.publications || {}).some(p=>['running','uncertain','done'].includes(p.status));}
function renderImageProgress(j){
  const box=$('image-mini'),progress=j.imageProgress;if(!box)return;
  box.hidden=!progress;if(!progress)return;
  const entries=[...(progress.titleImagePath?[{key:'title',label:'대표',slot:'title'}]:[]),...(progress.bodyImages || []).map(image=>({key:'body-'+image.sequence,label:'본문 '+image.sequence,slot:'body',sequence:image.sequence}))];
  if(progress.endingImagePath || j.result?.endingImagePath)entries.push({key:'ending',slot:'ending',label:'마무리'});
  const expected=Math.max(entries.length,progress.expected || 0);
  box.querySelector('.image-mini-count').textContent=`완성된 이미지 ${entries.length} / ${expected}장`;
  const list=box.querySelector('.image-mini-list');
  for(const entry of entries){
    if([...list.children].some(child=>child.dataset.imageKey===entry.key))continue;
    const tile=document.createElement('div');tile.className='image-mini-tile';tile.dataset.imageKey=entry.key;
    const img=document.createElement('img');img.alt=entry.label+' 이미지 미리보기';img.width=66;img.height=66;
    const caption=document.createElement('small');caption.textContent=entry.label;tile.append(img,caption);
    list.insertBefore(tile,list.querySelector('[data-image-key="ending"]'));
    send('next.imageProgress',{id:j.id,slot:entry.slot,sequence:entry.sequence}).then(src=>{if(detailId===j.id && tile.isConnected && src)img.src=src;}).catch(()=>tile.remove());
  }
}
async function showJob(id,scroll=true){
  detailId=id;const j=await rpc('job.get',{id});const target=$('job-detail'),content=j.result || j.preview;
  const oldPageY=window.scrollY,oldArticleY=target.querySelector('.article')?.scrollTop || 0,oldLogY=target.querySelector('#detail-log')?.scrollTop || 0;
  const slot=[...document.querySelectorAll('[data-detail-for]')].find(el=>el.dataset.detailFor===id);if(slot)slot.append(target);
  target.hidden=false;target.dataset.status=j.status;target.dataset.error=j.error || '';target.dataset.resume=JSON.stringify(j.resume || {});
  target.innerHTML=`<div class="label-row"><h2>${esc(j.title || '작업 상세')}</h2><button id="close-detail" class="link">닫기</button></div><span class="status ${esc(j.status)}">${esc(statusNames[j.status] || j.status)}</span><div id="detail-route">${routeHtml(j)}</div>${j.error?`<p class="error-text">${esc(j.error)}</p>`:''}<h3>실시간 작업 기록</h3><div class="log">${jobLogHtml(j.events)}</div><div id="image-mini" class="image-mini" hidden><b class="image-mini-count"></b><div class="image-mini-list"></div></div>${content?`<div class="row wrap"><button id="copy-article">본문 복사</button><button id="export-article">원고 저장</button>${j.status==='ready'?'<button id="draft-job">네이버 임시저장</button><button id="publish-job" class="primary">설정대로 발행</button>':''}</div><p class="muted">${j.result?'검수된 원고':'작성 중 미리보기'} · ${esc(j.form.publishVisibility==='public'?'전체 공개':'비공개')} ${j.form.publishScheduleMode==='reserve'?'예약':''}</p><div class="article">${esc(content.article)}</div><div id="preview-images"></div>`:''}${j.status==='uncertain'?'<p>발행 결과를 확인하지 못했습니다. 중복 발행 방지를 위해 이 원고는 자동 재발행하지 않고 다음 아이템으로 진행했습니다.</p>':''}${j.status==='failed'?`<div class="resume-controls"><p class="muted">이어하기 ${Number(j.resume?.count || 0)}/3회 사용${j.resume?.blocked?' · '+esc(j.resume.blocked):''}</p>${j.resume?.eligible?`<button id="resume-job" class="primary" ${j.resume.available?'':'disabled'}>${esc(j.resume.stage)} 단계 이어하기</button>`:''}</div>`:''}`;
  if(j.copiedFromJobId && !j.form.copySourceJobId && j.status==='ready'){
    const editor=document.createElement('div');editor.innerHTML=`<button id="edit-copied-article">가져온 원고 수정</button><div id="copied-article-form" hidden><label>제목<input id="copied-title" value="${esc(j.title || '')}"></label><label>본문<textarea id="copied-body" rows="18">${esc(j.result.article)}</textarea></label><button id="save-copied-article" class="primary">수정 저장</button></div>`;
    target.querySelector('.article')?.after(editor);
    bind('edit-copied-article',()=>{$('copied-article-form').hidden=false;$('copied-body').focus();});
    bind('save-copied-article',async()=>{await rpc('job.edit',{id:j.id,title:$('copied-title').value,article:$('copied-body').value});await refresh();await showJob(j.id,false);toast('수정한 원고를 저장했습니다.');});
  }
  target.querySelector('.log')?.setAttribute('id','detail-log');renderImageProgress(j);
  if(!scroll){target.querySelector('.article')?.scrollTo(0,oldArticleY);target.querySelector('#detail-log')?.scrollTo(0,oldLogY);window.scrollTo(0,oldPageY);}
  bind('close-detail',()=>{detailId='';target.hidden=true;});
  if(content){bind('copy-article',async()=>{await navigator.clipboard.writeText(content.article);toast('본문을 복사했습니다.');});bind('export-article',()=>{const url=URL.createObjectURL(new Blob([j.title+'\n\n'+content.article],{type:'text/plain;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=(j.title || '원고').replace(/[<>:"/\\|?*]/g,'_')+'.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});}
  if(j.status==='ready'){if(j.form.platform==='tistory')$('draft-job')?.remove();else bind('draft-job',async()=>{await rpc('job.publish',{id,mode:'draft'});await refresh();await showJob(id,false);});bind('publish-job',async()=>{await rpc('job.publish',{id,mode:'publish'});await refresh();await showJob(id,false);});}
  if($('resume-job'))bind('resume-job',async()=>{await rpc('job.resume',{id});await refresh();await showJob(id,false);toast('저장된 작업을 이어갑니다.');});

  if(scroll)target.scrollIntoView({behavior:'smooth',block:'start'});
  if(j.result){
    const images=['대표 이미지',...(j.result.bodyImages || []).map(i=>'본문 이미지 '+i.sequence)];
    if(j.result.endingImagePath)images.push('마무리 이미지');
    images.forEach((label,index)=>{
      if(index===0 && !j.result.titleImagePath)return;
      const img=document.createElement('img');img.alt=label;img.className='preview-image';$('preview-images')?.append(img);
      send('next.image',{id,index}).then(src=>{if(detailId===id && img.isConnected && src)img.src=src;}).catch(()=>img.remove());
    });
  }
}
function renderArchived(){const a=state?.accounts.find(a=>a.id===$('settings-account').value),rows=(state?.items || []).filter(i=>i.accountId===a?.id&&i.archivedAt);$('archived-items').innerHTML=rows.length?rows.map(i=>`<div class="category-row"><span>${esc(i.category)} · ${esc(i.keyword)}<small>${esc(i.publishPurpose)}</small></span><button class="minus" data-archive-delete="${esc(i.id)}" aria-label="삭제 기록에서 영구 삭제">−</button></div>`).join(''):'<p class="muted">삭제한 아이템이 없습니다.</p>';$('clear-archive').disabled=!rows.length;}
function renderArchivedAccounts(){const rows=state?.archivedAccounts || [];$('archived-accounts').innerHTML=rows.length?`<hr><b>목록에서 제거한 블로그</b><p>복원하면 기존 Chrome 프로필과 작성 아이템을 다시 사용합니다.</p>${rows.map(a=>`<div class="category-row"><span>${esc(a.platform==='tistory'?'티스토리':'네이버')} · ${esc(a.label || a.blogId)} · ${esc(a.blogId)}</span><button data-account-restore="${esc(a.id)}">복원</button><button class="danger" data-account-purge="${esc(a.id)}">완전 삭제</button></div>`).join('')}`:'';}
function updatePlatformHint(){const tistory=$('blog-platform').value==='tistory';$('blog-id').placeholder=tistory?'example 또는 example.tistory.com':'example';$('blog-id-hint').textContent=tistory?'티스토리 주소의 앞부분 또는 example.tistory.com을 입력하세요.':'blog.naver.com/ 뒤의 ID입니다.';}
function loadSettingsAccount(){const a=state.accounts.find(a=>a.id===$('settings-account').value);$('blog-platform').value=a?.platform || 'naver';$('blog-platform').disabled=Boolean(a);$('blog-id').value=a?.blogId || '';$('blog-id').readOnly=Boolean(a);$('blog-label').value=a?.label || '';$('sample-state').textContent=a?.sampleImageHash?'참고 이미지 등록됨 · 스타일 '+(a.imageStylePromptStatus==='ready'?'분석 완료':'다음 생성 때 분석'):'참고 이미지 없음';updatePlatformHint();renderArchived();}
let extensionStatus='current',statusRequest=0,reloadTimeout;
function hasOldManifest(snapshot){
  return EXTENSION_BUILD_ID!=='development' && Boolean(snapshot?.version) &&
    chrome.runtime.getManifest().version!==snapshot.version;
}
function setUpdateNotice(status){
  extensionStatus=status==='busy'?'pending':status;
  renderExtensionNotice(status);
}
// A newly opened panel can run newer files than Chrome's registered worker.
// Old workers returned "busy" for both an update lock and real authoring work.
async function retryPanelReload(){
  const snapshot=await rpc('snapshot');
  if(snapshot?.active===true)return 'busy';
  if(snapshot?.active!==false || !Array.isArray(snapshot.accounts) ||
      snapshot.accounts.some(account=>account.connection?.busy!==false))return 'checking';
  const {activeTask,pendingResult}=await chrome.storage.local.get(['activeTask','pendingResult']);
  if(activeTask || pendingResult)return 'recovery';
  if(itemDirty || savingItem || startingQueue || uploadsPending())return 'unsaved';
  chrome.runtime.reload();
  return 'reloading';
}
async function applyExtensionUpdate(){
  clearTimeout(reloadTimeout);
  ++statusRequest;
  if(extensionStatus==='pending' && (itemDirty || savingItem || startingQueue || uploadsPending())){
    setUpdateNotice('unsaved');return;
  }
  let result=await send('next.checkUpdate',{panelBuild:EXTENSION_BUILD_ID,appVersion:state.version});
  const oldManifest=hasOldManifest(state);
  let retried=false;
  if(oldManifest && (result==='current' || (result==='busy' && !state.active))){
    retried=true;
    result=await retryPanelReload().catch(()=>'manual');
  }
  setUpdateNotice(result);
  if(result==='current')toast('연결 및 확장프로그램 업데이트 확인 완료');
  if(result!=='reloading')return;
  // Successful reload destroys the panel and cancels its timer. Retry only once on a surviving panel.
  reloadTimeout=setTimeout(async()=>{
    if(extensionStatus!=='reloading')return;
    if(retried || !oldManifest){setUpdateNotice('manual');return;}
    const fallback=await retryPanelReload().catch(()=>'manual');
    setUpdateNotice(fallback);
    if(fallback==='reloading')reloadTimeout=setTimeout(()=>{
      if(extensionStatus==='reloading')setUpdateNotice('manual');
    },3500);
  },3500);
}
function renderExtensionNotice(status){
  const notice=$('extension-update');
  const pending=status==='pending' || status==='busy';
  const busy=status==='busy' || state?.active;
  let message='';
  if(pending){
    message=busy?'앱이 업데이트되었습니다. 작업이 끝나면 ‘다시 연결’을 눌러 주세요.':
      '앱이 업데이트되었습니다. ‘다시 연결’을 눌러 적용하세요.';
  }else if(status==='checking'){
    message='확장 프로그램이 연결 상태를 확인 중입니다. 잠시 후 ‘다시 연결’을 눌러 주세요.';
  }else if(status==='recovery'){
    message='처리할 작업 기록이 남아 있습니다. 작업 현황과 블로그 연결을 확인한 뒤 다시 연결해 주세요.';
  }else if(status==='unsaved'){
    message='작성 중인 설정을 저장한 뒤 ‘다시 연결’을 눌러 주세요.';
  }else if(status==='manual'){
    message='자동 적용이 완료되지 않았습니다. 작업을 마친 뒤 Chrome 확장 프로그램 관리에서 BlogAuto Next의 새로고침(↻)을 눌러 주세요.';
  }else if(status==='development'){
    message='앱과 개발용 확장 버전이 다릅니다. Chrome에서 설치 폴더의 extension을 등록해 주세요.';
  }else if(status==='reloading'){
    message='업데이트를 적용하고 있습니다. 패널이 닫히면 다시 열어 주세요.';
  }
  if(notice.textContent!==message)notice.textContent=message;
  notice.hidden=!message;
  notice.closest('.connection').dataset.update=pending && !busy?'pending':status==='development'?'development':'';
}
function resetExtensionNotice(){
  ++statusRequest;
  extensionStatus='current';
  renderExtensionNotice(extensionStatus);
}
async function checkInstalledExtension(){
  const request=++statusRequest,appVersion=state.version;
  try{
    const status=await send('next.extensionStatus',{panelBuild:EXTENSION_BUILD_ID,appVersion});
    if(request!==statusRequest || appVersion!==state.version)return;
    setUpdateNotice(status==='current' && hasOldManifest(state)?'pending':status);
  }catch{
    // A pre-notice worker may not recognize next.extensionStatus yet.
    if(request===statusRequest)setUpdateNotice(hasOldManifest(state)?'pending':extensionStatus);
  }
}
async function refresh(initial=false,reconnected=false){
  const next=await rpc('snapshot'),versionChanged=state?.version!==next.version;
  state=next;local=await send('next.local');$('engine-dot').className='dot online';$('engine-status').textContent='PC 실행 도우미 연결됨';$('setup').hidden=true;$('legacy-card').hidden=!state.legacyAvailable || state.imported;
  $('engine-status').removeAttribute('title');
  if(versionChanged){appRelease=null;$('app-update').hidden=true;}
  if(initial || reconnected || versionChanged)await checkInstalledExtension();
  else renderExtensionNotice(extensionStatus);
  renderAccounts();renderConnection();renderItems();renderImportAccounts();renderImportTargetCategories();renderArchived();renderArchivedAccounts();renderJobs();if(initial)loadPreferences();if(!$('import-panel').hidden && $('import-account').value && Date.now()-libraryRefreshedAt>10000)await loadLibrary().catch(e=>toast(e.message,true));
  if(detailId && $('detail-log')){const j=await rpc('job.get',{id:detailId});if(j && j.status!=='archived'){if($('job-detail').dataset.status!==j.status || $('job-detail').dataset.error!==(j.error || '') || $('job-detail').dataset.resume!==JSON.stringify(j.resume || {}))await showJob(detailId,false);else{ $('detail-route').innerHTML=routeHtml(j);renderImageProgress(j);$('detail-log').innerHTML=jobLogHtml(j.events);}}else{detailId='';$('job-detail').hidden=true;}}
}
async function refreshAppRelease(){const currentVersion=state?.version,release=await send('next.checkAppRelease',{currentVersion});if(state?.version!==currentVersion)return;appRelease=release;$('app-update').hidden=!release;if(release)$('app-update-version').textContent=`최신 ${release.version} · 현재 ${state.version}`;}
async function connect(){try{await send('next.connect');profileTarget=await send('next.profileTarget').catch(()=>null);await refresh(true);watchChanges();refreshAppRelease().catch(()=>{});checkCodexAuth().catch(error=>{$('codex-auth-state').textContent=error.message;});if(state.preferences.geminiApiKeyStored)checkGeminiAuth().catch(()=>{});return true;}catch(e){resetExtensionNotice();$('engine-dot').className='dot offline';$('engine-status').textContent='실행 도우미 연결 필요';$('setup').hidden=false;$('setup-error').textContent=e.message;}}
async function watchChanges(){
  const generation=++watchGeneration;
  let cursor=state?.revision || 0;
  while(generation===watchGeneration){
    try{
      const change=await send('next.waitChange',{since:cursor});cursor=Math.max(cursor,Number(change?.revision || 0));
      if(generation!==watchGeneration)return;
      if(!document.hidden && cursor>Number(state?.revision || 0))await refresh();
    }catch(error){
      if(generation!==watchGeneration)return;
      await new Promise(resolve=>setTimeout(resolve,2000));
      if(generation!==watchGeneration)return;
      try{await send('next.connect');await refresh(false,true);cursor=state.revision || cursor;}
      catch(recoveryError){resetExtensionNotice();$('engine-status').textContent='연결 확인 필요';$('engine-status').title=recoveryError.message;$('engine-dot').className='dot offline';}
    }
  }
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden && state)refresh().catch(()=>{});});
document.querySelectorAll('[data-tab]').forEach(el=>el.addEventListener('click',()=>{tab(el.dataset.tab);if(el.dataset.tab==='settings'&&state)loadSettingsAccount();}));
const aiRoles=['main','research','writer','image'],aiRoleLabels=[['main','검수'],['research','조사'],['writer','작성'],['image','이미지']];
const verifiedProviders={codex:false,gemini:false};
function renderAgentLevels(preserve=true){const saved=state?.preferences?.agentProviders || {},levels=state?.preferences?.agentModels || {};const previous=Object.fromEntries(aiRoles.map(role=>[role,{provider:preserve?$('provider-'+role)?.value || '':'',effort:preserve?$('agent-'+role)?.value || '':''}]));$('agent-levels').innerHTML=aiRoleLabels.map(([id,name])=>{const active=previous[id].provider || saved[id] || '';const available=verifiedProviders.codex || (id!=='image' && verifiedProviders.gemini);const pending=active && !verifiedProviders[active]?`<option value="${esc(active)}" disabled>${active==='gemini'?'Gemini':'Codex'} · 연결 확인 필요</option>`:'';const options=['<option value="" disabled>연결된 CLI 없음</option>',pending,...(verifiedProviders.codex?['<option value="codex">Codex</option>']:[]),...(id!=='image' && verifiedProviders.gemini?['<option value="gemini">Gemini</option>']:[])];return `<div><label>${name} CLI<select id="provider-${id}" ${!available?'disabled':''}>${options.join('')}</select></label><label>${name} 추론 수준<select id="agent-${id}">${['low','medium','high','xhigh'].map(v=>option(v,{low:'낮음',medium:'보통',high:'높음',xhigh:'매우 높음'}[v])).join('')}<option value="auto" hidden>Gemini 자동</option></select></label></div>`;}).join('');for(const role of aiRoles){const provider=$('provider-'+role),active=previous[role].provider || saved[role] || '',effort=$('agent-'+role);effort.value=(previous[role].effort && previous[role].effort!=='auto'?previous[role].effort:levels[role]) || (role==='image'?'medium':'high');if([...provider.options].some(item=>item.value===active))provider.value=active;provider.addEventListener('change',syncRoleProviders);}syncRoleProviders();}
function syncRoleProviders(){for(const role of aiRoles){const provider=$('provider-'+role),gemini=provider.value==='gemini',effort=$('agent-'+role),unavailable=!provider.value || !verifiedProviders[provider.value];effort.disabled=gemini || unavailable;effort.querySelector('[value="auto"]').hidden=!gemini;if(gemini)effort.value='auto';else if(effort.value==='auto')effort.value=state?.preferences.agentModels?.[role] || 'high';}}
function setProviderVerified(provider,result){verifiedProviders[provider]=result?.status==='connected';renderAgentLevels();}
function loadAISettings(p){$('gemini-path').value=p.geminiCmdPath || '';$('gemini-api-key').placeholder=p.geminiApiKeyStored?'저장된 API 키 사용 중 · 새 키 입력 시 교체':'AI Studio에서 만든 API 키';$('gemini-key-state').textContent=p.geminiApiKeyStored?'API 키가 저장되어 있습니다. 새 키를 입력하면 교체됩니다.':'API 키는 이 화면에서 다시 표시하지 않습니다.';const model=p.geminiModel || 'auto';if(![...$('gemini-model').options].some(o=>o.value===model))$('gemini-model').add(new Option(model,model));$('gemini-model').value=model;renderAgentLevels(false);}
renderAgentLevels();
bind('wide',()=>chrome.tabs.create({url:chrome.runtime.getURL('app.html')}));bind('app-update-download',()=>{if(appRelease?.url)return chrome.tabs.create({url:appRelease.url});});
bind('reconnect',async()=>{
  if(!await connect())return;
  await applyExtensionUpdate();
});
for(const id of ['help','about'])bind(id,()=>chrome.tabs.create({url:chrome.runtime.getURL('help.html')}));
$('write-account').addEventListener('change',loadAccount);$('category-select').addEventListener('change',loadCategory);$('settings-account').addEventListener('change',loadSettingsAccount);
for(const type of ['input','change'])$('item-form').addEventListener(type,e=>{
  if(e.target.id!=='load-item')setItemDirty(true);
  updateItemButtons();
});
$('middle-count').addEventListener('change',()=>{syncItemImages();const count=Number($('middle-count').value);while(itemImages.body.length<count)itemImages.body.push(newImageSlot('generate'));itemImages.body.length=count;renderItemImages();});
for(const id of ['item-images','middle-images']){
  $(id).addEventListener('click',e=>{
    e.target.closest('[data-image-pick]')?.closest('[data-file-wrap]').querySelector('[data-image-file]').click();
  });
  $(id).addEventListener('change',async e=>{
    const row=e.target.closest('[data-image-slot]');if(!row)return;
    const key=row.dataset.imageSlot;syncItemImages();
    const slot=imageSlot(key);
    if(e.target.matches('[data-image-mode]')){
      row.querySelector('[data-ratio-wrap]').hidden=slot.mode!=='generate';
      showItemFile(row,slot);
    }
    if(!e.target.matches('[data-image-file]'))return;
    const file=e.target.files[0];if(!file)return;
    e.target.value='';
    let preview;
    uploadingImages.set(slot,file.name);showItemFile(row,slot);updateItemButtons();
    try{
      if(file.size>8*1024*1024)throw Error('첨부 이미지는 파일당 8MB 이하로 선택하세요.');
      const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('이미지를 읽을 수 없습니다.'));reader.readAsDataURL(file);});
      const saved=await rpc('attachment.upload',{name:file.name,data});
      slot.attachment=saved;preview=data;
    }catch(error){
      if(imageSlot(key)===slot)toast(error.message+(slot.attachment?' 기존 첨부를 유지합니다.':''),true);
    }finally{
      uploadingImages.delete(slot);updateItemButtons();
      if(imageSlot(key)===slot){
        const current=document.querySelector(`[data-image-slot="${key}"]`);
        if(current)showItemFile(current,slot,preview);
      }
    }
  });
}
$('blog-platform').addEventListener('change',updatePlatformHint);
$('import-account').addEventListener('change',()=>{$('import-category').value='';libraryRows=[];librarySourceId='';renderImportCategories();loadLibrary().catch(e=>toast(e.message,true));});
$('import-category').addEventListener('change',renderImportItems);
$('import-item').addEventListener('change',renderImportArticles);
$('import-type').addEventListener('change',()=>{$('import-article-fields').hidden=$('import-type').value!=='article';$('import-save').textContent=$('import-type').value==='article'?'일회용 글 복사 아이템 추가':'작성 아이템 추가';});
bind('import-open',()=>{$('item-form').hidden=true;setItemDirty(false);updateItemButtons();$('import-panel').hidden=false;renderImportTargetCategories();if($('import-account').value)loadLibrary().catch(e=>toast(e.message,true));$('import-panel').scrollIntoView({behavior:'smooth',block:'start'});});
bind('import-close',()=>{$('import-panel').hidden=true;});
bind('import-refresh-categories',async()=>{await rpc('account.categories',{id:account().id});await refresh();renderImportTargetCategories();toast('현재 블로그의 카테고리 목록을 불러왔습니다.');});
bind('import-save',async()=>{const a=account(),sourceAccountId=$('import-account').value,sourceCategory=$('import-category').value,sourceItemId=$('import-item').value,targetCategory=$('import-target-category').value,article=$('import-type').value==='article';if(!sourceAccountId || !sourceCategory || !sourceItemId || !targetCategory || (article && !$('source-article').value))throw Error('출처 블로그·카테고리·아이템'+(article?'·작성된 글':'')+'과 현재 블로그 카테고리를 순서대로 선택하세요.');await rpc(article?'item.importArticle':'item.import',{accountId:a.id,sourceAccountId,sourceCategory,sourceItemId,sourceJobId:article?$('source-article').value:undefined,targetCategory});$('import-panel').hidden=true;await refresh();toast(article?'일회용 글 복사 아이템을 추가했습니다. 목록 실행 시 원고를 그대로 사용합니다.':'다른 블로그의 설정을 새 작성 아이템으로 추가했습니다.');});
for(const id of ['mode','schedule','visibility','repeat'])$(id).addEventListener('change',toggleOptions);
bind('bind-current',async()=>{await send('next.bind',{args:{id:account().id}});await refresh();toast('이 Chrome과 연결했습니다. 로그인 확인을 눌러 주세요.');});
bind('login-check',async()=>{const r=await rpc('account.session',{id:account().id});toast(r.status==='valid'?'로그인을 확인했습니다.':r.reason || 'Chrome에서 로그인을 확인하세요.',r.status!=='valid');await refresh();});
bind('refresh-categories',async()=>{toast('블로그 메뉴를 읽고 있습니다.');await rpc('account.categories',{id:account().id});await refresh();renderCategories();toast('카테고리 목록을 불러왔습니다.');});
bind('new-item',()=>{$('import-panel').hidden=true;renderLoadItems();clearItemForm();$('item-form').scrollIntoView({behavior:'smooth',block:'start'});});
bind('add-note',()=>{syncNotes();if(noteRows.length>=8)throw Error('화자·상황은 최대 8개까지 추가할 수 있습니다.');noteRows.push({text:'',attachments:[]});renderNotes();$('notes-list').querySelector('[data-note-row]:last-child textarea')?.focus();});
$('notes-list').addEventListener('click',e=>{
  const remove=e.target.closest('[data-note-remove]'),attach=e.target.closest('[data-note-attach]'),image=e.target.closest('[data-attachment-remove]');
  if(attach){$('notes-list').querySelector(`[data-note-file="${attach.dataset.noteAttach}"]`)?.click();return;}
  if(!remove && !image)return;setItemDirty(true);syncNotes();
  if(remove && noteRows.length>1)noteRows.splice(Number(remove.dataset.noteRemove),1);
  if(image){const [index,slot]=image.dataset.attachmentRemove.split(':').map(Number);noteRows[index]?.attachments.splice(slot,1);}
  renderNotes();
});
$('notes-list').addEventListener('change',async e=>{
  const input=e.target.closest('[data-note-file]');if(!input)return;
  const index=Number(input.dataset.noteFile),note=noteRows[index];syncNotes();
  if(!note || uploadingNotes.has(note))return;
  uploadingNotes.add(note);updateItemButtons();
  try{for(const file of input.files){
    if(note.attachments.length>=3 || noteRows.reduce((n,row)=>n+row.attachments.length,0)>=12)throw Error('내용 한 개에 이미지 3개, 아이템 전체에 12개까지 첨부할 수 있습니다.');
    if(file.size>8*1024*1024)throw Error('첨부 이미지는 파일당 8MB 이하로 선택하세요.');
    const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file);});
    const saved=await rpc('attachment.upload',{name:file.name,data});note.attachments.push(saved);
  }if(noteRows.includes(note))toast('첨부 이미지를 저장했습니다.');}catch(error){toast(error.message,true);}
  finally{uploadingNotes.delete(note);if(noteRows.includes(note)){syncNotes();renderNotes();}updateItemButtons();}
});
bind('close-item-form',()=>{$('item-form').hidden=true;editingItemId='';setItemDirty(false);updateItemButtons();});
$('save-item').addEventListener('click',async()=>{
  savingItem=true;updateItemButtons();
  try{
  const item=await saveItem(),images=item.itemImages;
  const skipped=[images.title,images.ending,...images.body].filter(s=>s.linkSkipped).length;
  toast(skipped?`아이템을 저장했습니다. 형식이 잘못된 이미지 링크 ${skipped}개는 제외했습니다.`:'작성 아이템을 저장했습니다. 목록에 바로 반영됐습니다.',Boolean(skipped));
  }catch(error){toast(error.message,true);}
  finally{savingItem=false;updateItemButtons();}
});
$('load-item').addEventListener('change',()=>{const item=(state.items || []).find(i=>i.id===$('load-item').value&&i.accountId===account().id);if(item)fillItem(item,false);else clearItemForm();});
$('item-list').addEventListener('click',async e=>{const row=e.target.closest('[data-item]');if(row && !e.target.closest('button')){try{const item=activeItems().find(i=>i.id===row.dataset.item);if(item){await rpc('item.enabled',{id:item.id,accountId:item.accountId,enabled:item.enabled===false});await refresh();}}catch(error){toast(error.message,true);}return;}const edit=e.target.closest('[data-edit]'),remove=e.target.closest('[data-remove]');try{if(edit){const item=activeItems().find(i=>i.id===edit.dataset.edit);if(item){fillItem(item,true);$('item-form').scrollIntoView({behavior:'smooth',block:'start'});}}else if(remove){await rpc('item.remove',{id:remove.dataset.remove});await refresh();toast('아이템을 삭제 기록으로 옮겼습니다. 신규 작성에서 다시 불러올 수 있습니다.');}}catch(error){toast(error.message,true);}});
$('item-list').addEventListener('dragstart',e=>{const row=e.target.closest('[data-item]');if(!row)return;dragging=true;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',row.dataset.item);row.classList.add('dragging');});
$('item-list').addEventListener('dragover',e=>{if(e.target.closest('[data-item]'))e.preventDefault();});
$('item-list').addEventListener('dragend',()=>{dragging=false;renderItems();});
$('item-list').addEventListener('drop',async e=>{e.preventDefault();const row=e.target.closest('[data-item]');if(!row)return;const source=e.dataTransfer.getData('text/plain'),target=row.dataset.item,ids=activeItems().map(i=>i.id),from=ids.indexOf(source),to=ids.indexOf(target);if(from<0||to<0||from===to)return;ids.splice(from,1);ids.splice(to,0,source);try{await rpc('item.reorder',{accountId:account().id,ids});await refresh();toast('작성 순서를 변경했습니다.');}catch(error){toast(error.message,true);}finally{dragging=false;renderItems();}});
$('start').addEventListener('click',async()=>{
  startingQueue=true;updateItemButtons();
  try{
  if(itemDirty && !$('item-form').hidden)await saveItem();

  if(!state)throw Error('실행 도우미를 먼저 연결하세요.');
  const a=account(),p=preferences();if(!runnableItems().length)throw Error('실행 가능한 아이템이 없습니다. ＋ 신규 작성 또는 ＋ 불러오기로 추가하세요.');await rpc('preferences.save',{accountId:a.id,...p});
  await rpc('queue.start',{accountIds:[a.id],preferences:p});tab('jobs');await refresh();toast(p.repeatMode==='none'?'이 블로그의 모든 아이템을 한 번씩 작성한 뒤 종료합니다.':'이 블로그의 아이템을 순서대로 작성합니다. 중지할 때까지 목록을 반복합니다.');
  }catch(error){toast(error.message,true);}
  finally{startingQueue=false;updateItemButtons();}
});
bind('stop-now',async()=>{await rpc('queue.stop.now',{accountId:account().id});await refresh();toast('중지 요청을 보냈습니다. 발행 중이었다면 게시 여부를 확인하세요.');});
bind('clear-cache',async()=>{const result=await rpc('cache.clear',{accountId:account().id});await refresh();toast('실패 작업 '+result.count+'개의 재개 캐시를 초기화했습니다. 보존된 원고와 이미지 파일은 유지됩니다.');});
bind('stop-queue',async()=>{await rpc('queue.stop',{accountId:account().id});await refresh();toast('현재 작업이 끝나면 대기열과 반복 실행을 중지합니다.');});
$('jobs-list').addEventListener('click',async e=>{const b=e.target.closest('[data-job]');if(!b)return;try{if(b.dataset.action==='delete'){await rpc('job.archive',{id:b.dataset.job});if(detailId===b.dataset.job){detailId='';$('job-detail').hidden=true;}await refresh();toast('작업을 목록에서 삭제했습니다.');}else if(detailId===b.dataset.job && !$('job-detail').hidden){detailId='';$('job-detail').hidden=true;await refresh();}else await showJob(b.dataset.job);}catch(error){toast(error.message,true);}});
bind('clear-jobs',async()=>{const accountId=$('write-account').value;const result=await rpc('job.archive.all',{accountId});detailId='';$('job-detail').hidden=true;await refresh();toast(`${result.count}개 작업을 목록에서 삭제했습니다.`);});
bind('detect-blog',async()=>{const found=await send('next.detect');if(!found)throw Error('Chrome에서 네이버 블로그 또는 티스토리 블로그를 먼저 열어 주세요.');$('blog-platform').value=found.platform;$('blog-id').value=found.blogId;updatePlatformHint();});
bind('save-account',async()=>{const a=await rpc('account.save',{id:$('settings-account').value,platform:$('blog-platform').value,blogId:$('blog-id').value,label:$('blog-label').value});await refresh();$('settings-account').value=a.id;loadSettingsAccount();$('write-account').value=a.id;loadAccount();toast('블로그를 저장했습니다.');});
bind('delete-account',async()=>{const a=settingsAccount();await rpc('account.delete',{id:a.id});await refresh();loadSettingsAccount();toast('블로그를 목록에서 제거했습니다. 아래에서 복원할 수 있습니다.');});
async function purgeAccount(id){const a=[...(state?.accounts || []),...(state?.archivedAccounts || [])].find(row=>row.id===id);if(!a)throw Error('삭제할 블로그를 찾지 못했습니다.');if(!confirm(`${a.label || a.blogId} (${a.blogId}) 블로그를 완전히 삭제할까요?\n\n등록 정보, 작성 아이템, 원고, 전용 Chrome 프로필이 삭제되며 복원할 수 없습니다. 이미 발행한 온라인 글은 유지됩니다.`))return;const result=await rpc('account.purge',{id});if(detailId && !state?.jobs?.some(j=>j.id===detailId && j.form?.accountId!==id)){detailId='';$('job-detail').hidden=true;}await refresh();loadSettingsAccount();toast(result.leftovers?.length?'블로그 등록 정보가 삭제됐습니다. 일부 파일을 지우지 못했습니다: '+result.leftovers.join(', '):'블로그와 전용 Chrome 프로필을 완전히 삭제했습니다.',Boolean(result.leftovers?.length));}
bind('purge-account',async()=>{await purgeAccount(settingsAccount().id);});
$('archived-accounts').addEventListener('click',async e=>{const restore=e.target.closest('[data-account-restore]'),purge=e.target.closest('[data-account-purge]');if(!restore && !purge)return;try{if(purge){await purgeAccount(purge.dataset.accountPurge);return;}const a=await rpc('account.restore',{id:restore.dataset.accountRestore});await refresh();$('settings-account').value=a.id;loadSettingsAccount();$('write-account').value=a.id;loadAccount();toast('블로그와 기존 작성 아이템을 복원했습니다.');}catch(error){toast(error.message,true);}});
bind('account-chrome',async()=>{await rpc('account.open',{id:settingsAccount().id});toast('전용 Chrome 창에서 이 확장을 설치하고 해당 계정과 연결해 주세요.');});
bind('disconnect-account',async()=>{await rpc('account.disconnect',{id:settingsAccount().id});await refresh();});
bind('cancel-account',async()=>{await rpc('account.cancel',{id:settingsAccount().id});await refresh();});
$('sample-file').addEventListener('change',async()=>{try{const file=$('sample-file').files[0];if(!file)return;if(file.size>8*1024*1024)throw Error('8MB 이하 이미지를 선택하세요.');const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file);});await rpc('sample.set',{id:settingsAccount().id,data});await refresh();loadSettingsAccount();toast('참고 이미지를 저장했습니다.');}catch(e){toast(e.message,true);}finally{$('sample-file').value='';}});
bind('sample-clear',async()=>{await rpc('sample.clear',{id:settingsAccount().id});await refresh();loadSettingsAccount();});
bind('clear-archive',async()=>{const a=settingsAccount();await rpc('item.archive.clear',{accountId:a.id});await refresh();toast('삭제 기록을 모두 지웠습니다.');});
$('archived-items').addEventListener('click',async e=>{const b=e.target.closest('[data-archive-delete]');if(!b)return;try{const a=settingsAccount();await rpc('item.archive.delete',{accountId:a.id,id:b.dataset.archiveDelete});await refresh();toast('삭제 기록을 지웠습니다.');}catch(error){toast(error.message,true);}});
$('saved-categories').addEventListener('click',async e=>{const b=e.target.closest('[data-category-delete]');if(!b)return;try{await rpc('category.delete',{accountId:settingsAccount().id,id:b.dataset.categoryDelete});await refresh();loadSettingsAccount();renderCategories();}catch(error){toast(error.message,true);}});
bind('import-legacy',async()=>{const r=await rpc('legacy.import');await refresh(true);toast(r.message);});
let codexLoginTimer=null,codexLoginChecks=0,codexOpenedUrl='',codexStatusPending=null;
function openCodexLogin(result){
  if(!result.loginUrl)return;
  const url=new URL(result.loginUrl);
  if(url.origin!=='https://auth.openai.com' || url.pathname!=='/oauth/authorize')return;
  const link=$('codex-login-link');link.href=url.href;link.hidden=false;
  if(codexOpenedUrl!==url.href){codexOpenedUrl=url.href;chrome.tabs.create({url:url.href}).catch(()=>{$('codex-auth-state').textContent='아래 로그인 페이지 열기를 눌러 인증을 진행하세요.';});}
}
function showCodexAuth(result){
  setProviderVerified('codex',result);
  const label=result.message || (result.status==='connected'?`Codex 연결 완료 · ${result.method==='api_key'?'API 키':'ChatGPT'} 계정`:result.running?'로그인 페이지에서 인증을 완료해 주세요. 완료 후 자동으로 연결 상태를 확인합니다.':result.status==='not_installed'?'Codex CLI를 찾지 못했습니다. 설치하거나 CLI 경로를 지정해 주세요.':result.status==='signed_out'?'Codex 로그인이 필요합니다. Codex 로그인을 눌러 주세요.':'연결 상태 확인을 눌러 주세요.');
  $('codex-auth-state').textContent=label;
  $('codex-login-link').hidden=!result.loginUrl;
  openCodexLogin(result);
  if(result.status==='connected' || !result.running){clearInterval(codexLoginTimer);codexLoginTimer=null;}
}
function checkCodexAuth(){if(codexStatusPending)return codexStatusPending;codexStatusPending=rpc('codex.auth.status').then(result=>{showCodexAuth(result);return result;}).finally(()=>{codexStatusPending=null;});return codexStatusPending;}
bind('codex-status',async()=>{await saveAISettings();return checkCodexAuth();});
bind('codex-login',async()=>{
  await saveAISettings();
  const result=await rpc('codex.auth.start');showCodexAuth(result);
  if(!result.running){await checkCodexAuth();return;}
  codexLoginChecks=0;clearInterval(codexLoginTimer);
  codexLoginTimer=setInterval(async()=>{
    if(++codexLoginChecks>100){clearInterval(codexLoginTimer);codexLoginTimer=null;$('codex-auth-state').textContent='로그인이 오래 걸리고 있습니다. 완료 후 연결 상태 확인을 눌러 주세요.';return;}
    try{await checkCodexAuth();}catch(error){clearInterval(codexLoginTimer);codexLoginTimer=null;$('codex-auth-state').textContent=error.message;}
  },3000);
});
bind('models-refresh',async()=>{const c=await rpc('codex.models'),value=$('codex-model').value;$('codex-model').innerHTML=option('','Codex 기본 모델')+(c.models || []).map(m=>option(m.id,m.displayName)).join('');if([...$('codex-model').options].some(o=>o.value===value))$('codex-model').value=value;$('model-state').textContent=c.status==='ready'?'사용 가능한 모델 목록을 불러왔습니다.':c.status==='not_installed'?'Codex CLI를 설치하고 로그인해 주세요.':'모델 목록을 가져오지 못했습니다. CLI 로그인 상태를 확인하세요.';});
async function saveAISettings(){const apiKey=$('gemini-api-key').value.trim();const saved=await rpc('preferences.save',{codexModel:$('codex-model').value,codexCmdPath:$('codex-path').value,geminiModel:$('gemini-model').value,geminiCmdPath:$('gemini-path').value,...(apiKey?{geminiApiKey:apiKey}:{}),agentProviders:Object.fromEntries(aiRoles.map(role=>[role,$('provider-'+role).value || state?.preferences.agentProviders?.[role] || 'codex'])),agentModels:Object.fromEntries(aiRoles.map(role=>[role,$('agent-'+role).value==='auto'?(state?.preferences.agentModels?.[role] || 'high'):$('agent-'+role).value]))});if(state){const {geminiApiKey,...safe}=saved;state.preferences={...safe,geminiApiKey:'',geminiApiKeyStored:Boolean(geminiApiKey)};}if(apiKey)$('gemini-api-key').value='';return saved;}
bind('save-model',async()=>{await saveAISettings();await refresh();toast('Codex·Gemini와 역할별 CLI 설정을 저장했습니다.');});
bind('gemini-key-clear',async()=>{await rpc('preferences.save',{geminiApiKey:''});$('gemini-api-key').value='';setProviderVerified('gemini',null);await refresh();$('gemini-auth-state').textContent='저장된 Gemini API 키를 삭제했습니다.';});
let geminiStatusPending=null;
function checkGeminiAuth(){if(geminiStatusPending)return geminiStatusPending;$('gemini-auth-state').textContent='Gemini API 키와 CLI 연결을 확인하는 중입니다.';geminiStatusPending=rpc('gemini.auth.status').then(result=>{$('gemini-auth-state').textContent=result.message;setProviderVerified('gemini',result);return result;}).catch(error=>{$('gemini-auth-state').textContent=error.message;setProviderVerified('gemini',null);throw error;}).finally(()=>{geminiStatusPending=null;});return geminiStatusPending;}
bind('gemini-status',async()=>{await saveAISettings();return checkGeminiAuth();});
bind('usage-refresh',async()=>{$('usage').textContent=JSON.stringify(await rpc('codex.usage'),null,2);});
connect();
