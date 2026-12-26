const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../extension/automation/naver-draft.js'),'utf8');
test('a verified draft remains successful if the reloaded editor has no list button',async()=>{
  const {completeNaverDraft}=require('../extension/automation/naver-draft');
  const title='테스트 제목',proof={title,saved:true,verification:'draft-list',savedAt:'01:47'};
  const calls=[];
  const actions={title,save:()=>proof,verify:()=>assert.fail('already verified'),
    checkpoint:p=>{assert.equal(p,proof);calls.push('checkpoint');},
    reload:()=>calls.push('reload'),pause:async()=>{},ready:()=>({ready:true})};
  const result=await completeNaverDraft(actions);
  assert.equal(result.cleanupComplete,true);
  assert.deepEqual(calls,['checkpoint','reload']);
  await assert.rejects(completeNaverDraft({...actions,save:()=>({...proof,savedAt:''})}),/증거/);
  await assert.rejects(completeNaverDraft({...actions,save:null,verify:()=>({...proof,title:'다른 제목'})}),/증거/);
  assert.deepEqual(calls,['checkpoint','reload']);
});
function editor({listAppears=true}={}){
  let saveClicks=0,listClicks=0,checks=0,panelOpen=false;
  const visible=extra=>({getClientRects:()=>[1],...extra});
  const title=visible({querySelectorAll:()=>[{textContent:'테스트 제목'}]});
  const save=visible({disabled:false,click(){saveClicks++;}});
  const list=visible({click(){listClicks++;panelOpen=true;}});
  const close=visible({click(){panelOpen=false;}});
  const row=visible({querySelector(selector){return selector==='strong'?{textContent:'테스트 제목'}:{textContent:'2026.12.26. 01:47'};}});
  const document={querySelector(selector){return selector==='.se-documentTitle'?{}:null;},querySelectorAll(selector){
    if(selector==='.se-documentTitle .se-text-paragraph')return [title];
    if(selector==='button[data-click-area="tpb.save"]')return [save];
    if(selector.startsWith('[aria-label="임시저장 글 보기"]'))return panelOpen?[visible({})]:[];
    if(selector.includes('button[aria-label*="임시저장"]'))return listAppears && ++checks>=4?[list]:[];
    if(selector==='button[data-click-area="tpb*s.tlist"]')return panelOpen?[row]:[];
    if(selector==='button[data-click-area="tpb*s.close"]')return panelOpen?[close]:[];
    return [];
  }};
  const context=vm.createContext({document,setTimeout:fn=>fn()});vm.runInContext(source,context);
  return {context,counts:()=>({saveClicks,listClicks,checks})};
}
test('draft saving waits for a delayed list button and saves once',async()=>{
  const e=editor();const result=await e.context.draftEditorCommand('save',{title:'테스트 제목'});
  assert.equal(result.ok,true,result.error);assert.equal(result.verification,'draft-list');assert.equal(e.counts().saveClicks,1);assert.equal(e.counts().listClicks,1);assert.ok(e.counts().checks>=4);
});
test('a missing list button after saving reports uncertainty without clicking save again',async()=>{
  const e=editor({listAppears:false});const result=await e.context.draftEditorCommand('save',{title:'테스트 제목'});
  assert.equal(result.ok,false);assert.match(result.error,/저장 버튼은 눌렀지만/);assert.match(result.error,/자동 재저장하지 않습니다/);assert.equal(e.counts().saveClicks,1);
});
test('draft commands target the detected editor iframe instead of the top frame',async()=>{
  const background=fs.readFileSync(path.join(__dirname,'../extension/automation/background.js'),'utf8');const fn=background.slice(background.indexOf('async function saveNaverDraft('),background.indexOf('async function publish(task)'));
  const targets=[];const context=vm.createContext({draftEditorCommand(){},reloadSavedDraftPage(){},sleep:async()=>{},api:async()=>{},chrome:{storage:{local:{set:async()=>{}}},scripting:{executeScript:async request=>{targets.push(request.target);return request.args?.[0]==='probe'?[{frameId:0,result:{ok:true,editorFrame:false}},{frameId:7,result:{ok:true,editorFrame:true}}]:[{frameId:7,result:{ok:true,saved:true}}];}}},completeNaverDraft:async args=>args.save()});
  vm.runInContext(fn,context);await context.saveNaverDraft({id:'test',tabId:4,payload:{title:'제목'}});
  assert.equal(targets[0].allFrames,true);assert.deepEqual(Array.from(targets[1].frameIds),[7]);
});
