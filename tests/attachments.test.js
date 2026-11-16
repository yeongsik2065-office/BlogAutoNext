const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const os=require('node:os');
const {Store}=require('../engine/store');const {Controller}=require('../engine/controller');
const {prepareReferenceImages}=require('../engine/generation');
const {imageFormat}=require('../engine/attachments');
const {buildImageWorkerPrompt}=require('../vendor/blogauto/src/lib/codexRunner')._private;
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lXcAAAAASUVORK5CYII=';
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'blogauto-attachment-test-'));
const bridge={snapshot:()=>({connected:false}),revoke:()=>{}};

test('image uploads are identified by file signature and bounded by format',async()=>{
  const store=new Store(temp()),controller=new Controller(store,bridge);
  const meta=await controller.run('attachment.upload',{name:'예시.png',data:png});
  assert.equal(meta.mime,'image/png');assert.equal(imageFormat(Buffer.from(png.split(',')[1],'base64')),'png');
  assert.ok(fs.existsSync(path.join(store.root,'attachments',meta.id+'.png')));
  await assert.rejects(controller.run('attachment.upload',{name:'bad.png',data:'data:image/png;base64,'+Buffer.from('not an image').toString('base64')}),/형식과 내용/);
});

test('multiple writing notes retain their images and feed body image references',async()=>{
  const store=new Store(temp()),controller=new Controller(store,bridge);
  const account=await controller.run('account.save',{blogId:'note_blog'});
  const image=await controller.run('attachment.upload',{name:'reference.png',data:png});
  const notes=[{text:'첫 번째 내용: 첨부 사진의 구도를 본문 이미지에 활용',attachments:[image]},{text:'두 번째 내용: 차분한 설명',attachments:[]}];
  const item=await controller.run('item.save',{accountId:account.id,category:'여행',keyword:'사진 설명',writingNotes:notes});
  const form=controller.itemForms(account.id,store.data.preferences)[0];
  assert.equal(item.writingNotes.length,2);assert.equal(form.writingNotes[0].attachments[0].id,image.id);
  assert.match(form.userWritingPrompt,/첫 번째 내용/);assert.match(form.userWritingPrompt,/두 번째 내용/);
  const jobDir=path.join(store.root,'jobs','test-job');const references=prepareReferenceImages(store,jobDir,form.writingNotes);
  assert.equal(references.length,1);assert.equal(references[0].noteIndex,1);assert.ok(fs.existsSync(references[0].path));
  const prompt=buildImageWorkerPrompt({jobDir,runtimeRoot:store.root,includeTitleImage:false,maxBodyImages:1,writerResult:{article:'본문',bodyImages:[{sequence:1,sectionHeading:'준비',prompt:'장면'}]},referenceImages:references});
  assert.match(prompt,/User-attached visual references for BODY images only/);assert.match(prompt,/첫 번째 내용/);assert.match(prompt,/reference-images/);
  await assert.rejects(controller.run('item.save',{accountId:account.id,category:'여행',keyword:'잘못된 요청',writingNotes:[{text:'',attachments:[image]}]}),/활용 방법/);
});
