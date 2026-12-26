const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const os=require('node:os');
const {Store}=require('../engine/store');const {Controller}=require('../engine/controller');const {upload}=require('../engine/attachments');const {normalizeMaxBodyImages}=require('../vendor/blogauto/src/lib/settings');
test('invalid URLs leave attachments and other links intact, including distinct names for identical files',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ban-slot-names-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const store=new Store(root),controller=new Controller(store,{snapshot:()=>({})});
  const a=await controller.run('account.save',{blogId:'demo'});
  const data='data:image/png;base64,iVBORw0KGgo=';
  const title=upload(store,data,'배너.png'),ending=upload(store,data,'마무리.png');
  assert.equal(title.id,ending.id);
  await controller.run('item.save',{accountId:a.id,category:'일반',keyword:'사진',itemImages:{
    title:{mode:'attach',attachment:title,url:'tel:01012345678'},
    ending:{mode:'attach',attachment:ending,url:'잘못된 주소'},body:[]
  }});
  const images=new Store(root).data.items[0].itemImages;
  assert.equal(images.title.attachment.name,'배너.png');
  assert.equal(images.title.url,'tel:01012345678');
  assert.equal(images.ending.attachment.name,'마무리.png');
  assert.equal(images.ending.url,'');
  assert.equal(images.ending.linkSkipped,true);
});
test('each writing item keeps its own uploaded, generated and ending image choices across restart',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ban-item-images-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const store=new Store(root),controller=new Controller(store,{snapshot:()=>({})});
  const a=await controller.run('account.save',{blogId:'peritem'});const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lXcAAAAASUVORK5CYII=';const attachment=upload(store,png,'직접.png');
  const settings={title:{mode:'attach',attachment,url:'tel:01012345678'},ending:{mode:'generate',ratio:'4:3',url:'https://example.com'},body:[{mode:'attach',attachment},{mode:'generate',ratio:'1:1'}]};
  const first=await controller.run('item.save',{accountId:a.id,category:'일반',keyword:'첫 번째',itemImages:settings});await controller.run('item.save',{accountId:a.id,category:'일반',keyword:'두 번째',itemImages:{title:{mode:'none'},ending:{mode:'none'},body:[]}});
  const reopened=new Store(root),copy=new Controller(reopened,{snapshot:()=>({})}),forms=copy.itemForms(a.id,reopened.data.preferences);
  assert.equal(forms[0].maxBodyImages,2);assert.equal(forms[1].maxBodyImages,0);assert.equal(forms[1].includeTitleImage,false);assert.equal(forms[0].itemImages.title.attachment.id,attachment.id);assert.equal(forms[0].itemImages.ending.url,'https://example.com/');assert.equal(first.itemImages.body[1].ratio,'1:1');assert.equal(normalizeMaxBodyImages(2),2);
  await assert.rejects(controller.run('item.save',{accountId:a.id,category:'일반',keyword:'없음',itemImages:{title:{mode:'attach'},ending:{mode:'none'},body:[]}}),/첨부 이미지/);
});
