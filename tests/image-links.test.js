const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const vm=require('node:vm');
const {normalizeImageLinks}=require('../engine/imageLinks');const {Store}=require('../engine/store');const {Controller}=require('../engine/controller');
test('image links persist with the writing item and job form, including phone links',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ban-image-links-'));try{const store=new Store(root),controller=new Controller(store,{snapshot:()=>({})});const account=await controller.run('account.save',{blogId:'imagelinks'});const links={title:'tel:01012345678',body:[{sequence:1,url:'https://example.com'}]};const item=await controller.run('item.save',{accountId:account.id,category:'일반',keyword:'주제',imageLinks:links});assert.equal(item.imageLinks.title,links.title);assert.equal(item.imageLinks.body[0].url,'https://example.com/');assert.deepEqual(new Store(root).data.items[0].imageLinks,item.imageLinks);assert.deepEqual(controller.itemForms(account.id,store.data.preferences)[0].imageLinks,item.imageLinks);}finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('image link validation rejects duplicate numbers and unsafe addresses',()=>{assert.throws(()=>normalizeImageLinks({body:[{sequence:1,url:'https://example.com'},{sequence:1,url:'tel:123'}]}),/중복/);assert.throws(()=>normalizeImageLinks({title:'javascript:alert(1)'}),/주소/);assert.throws(()=>normalizeImageLinks({title:'https://user:pass@example.com'}),/주소/);});
// Match the two layers seen in SmartEditor: the photo section is selected on
// mousedown and the shared property toolbar is rendered separately.
function editor(options={}){
  let active=options.active,expanded=Boolean(options.open),clicked=0,toolbarReads=0;
  const saved=new Map(),events=[];
  class Mouse {constructor(type,props){this.type=type;Object.assign(this,props);}}
  class Input {
    get value(){return this.url || '';}
    set value(value){this.url=value;}
    dispatchEvent(event){if(options.switchDuringInput && event.type==='input')active='other.png';}
    getClientRects(){return [1];}
  }
  const input=new Input();
  if(options.open)input.value=options.open;
  const button={
    getClientRects:()=>[1],getAttribute:()=>String(expanded),
    click(){expanded=!expanded;if(expanded)input.value=saved.get(active) || '';}
  };
  const confirm={
    getClientRects:()=>[1],classList:{contains:()=>true},
    click(){clicked++;if(!options.ignoreSave)saved.set(active,input.value);expanded=false;}
  };
  function image(name,id){
    const press=target=>e=>{
      events.push([target,e.type,e.clientX,e.clientY,e.buttons]);
      if(e.type!=='mousedown' || e.buttons!==1 || options.ignorePress)return;
      if(options.moduleOnly && target!=='module')return;
      active=name;
      if(options.redraw)photos[photos.findIndex(p=>p.id===id)]=image(name,id);
    };
    const img={getAttribute:key=>key==='alt'?name:null,scrollIntoView(){},
      getBoundingClientRect:()=>({left:100,top:80,width:300,height:200}),
      dispatchEvent:press('img'),click(){}};
    const module={dispatchEvent:press('module')};
    const section={contains:el=>el===img};
    return {id,scrollIntoView(){},querySelector(s){
      if(s==='img.se-image-resource' || s==='img')return img;
      if(s==='.se-section-image.se-is-selected')return active===name?section:null;
      if(s==='.se-module-image')return module;
      return null;
    }};
  }
  const photos=(options.names || ['test.png','other.png']).map((name,i)=>image(name,'SE-'+i));
  const document={body:{innerText:''},querySelectorAll(selector){
    if(selector.startsWith('.se-title-text'))return [{getClientRects:()=>[1]}];
    if(selector.startsWith('.se-component.se-image'))return photos;
    if(!selector.startsWith('.se-property-toolbar-image '))return [];
    if(!active || options.noButton)return [];
    if(selector.includes(options.altButton?'button.se-link-toolbar-button':'button[data-name="image-link"]'))
      return ++toolbarReads>(options.delay || 0)?[button]:[];
    if(selector.includes('.se-custom-layer-link-input'))return expanded?[input]:[];
    if(selector.includes('button.se-custom-layer-link-apply-button'))return expanded?[confirm]:[];
    return [];
  }};
  const context=vm.createContext({document,window:{},HTMLInputElement:Input,Event:Mouse,MouseEvent:Mouse,PointerEvent:Mouse,
    URL,getComputedStyle:()=>({visibility:'visible'}),setTimeout:fn=>fn()});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension/automation/editor.js'),'utf8'),context);
  return {events,saved,clicks:()=>clicked,expanded:()=>expanded,
    link:(name='test.png',url='tel:01012345678')=>context.editorCommand('imageLink',{name,url})};
}

test('editor presses the photo at its center and reopens the exact link after a redraw',async()=>{
  const e=editor({redraw:true,delay:4});
  const result=await e.link();
  assert.equal(result.ok,true,result.error);
  assert.deepEqual(e.events.map(a=>a[1]),['pointerdown','mousedown','pointerup','mouseup','click']);
  assert.deepEqual(e.events[1],['img','mousedown',250,180,1]);
  assert.equal(e.saved.get('test.png'),'tel:01012345678');
  assert.equal(e.expanded(),false);
  assert.equal(e.clicks(),1);
  assert.equal((await e.link()).ok,true);
  assert.equal(e.clicks(),1);
});
test('a previously open layer with an unconfirmed matching value is not proof of a saved link',async()=>{
  const e=editor({active:'test.png',open:'tel:01012345678'});
  assert.equal((await e.link()).ok,true);
  assert.equal(e.saved.get('test.png'),'tel:01012345678');
  assert.equal(e.clicks(),1);
});
test('a photo that only selects through its module can use the alternate image toolbar button',async()=>{
  const e=editor({moduleOnly:true,altButton:true});
  assert.equal((await e.link()).ok,true);
  assert.deepEqual(e.events.filter(row=>row[1]==='mousedown').map(row=>row[0]),['img','module']);
});
test('four image links are applied to their own photos even when the ending photo was already selected',async()=>{
  const names=['title.png','body-1.png','body-2.png','ending.png'];
  const e=editor({names,active:names[3]});
  for(const i of [0,3,1,2]){
    const r=await e.link(names[i],'tel:0101234567'+i);
    assert.equal(r.ok,true,r.error);
  }
  assert.equal(e.clicks(),4);
  names.forEach((name,i)=>assert.equal(e.saved.get(name),'tel:0101234567'+i));
});
test('a stale image toolbar or a focus change must never write to another photo',async()=>{
  for(const opts of [{active:'other.png',ignorePress:true},{switchDuringInput:true}]){
    const e=editor(opts),r=await e.link();
    assert.equal(r.ok,false);
    assert.match(r.error,/선택/);
    assert.equal(e.clicks(),0);
  }
});
test('different errors identify a missing photo, duplicate photo, missing button, and failed verification',async()=>{
  const e=editor({ignoreSave:true});
  const rejected=await e.link();
  assert.equal(rejected.ok,false);assert.match(rejected.error,/요청한 주소와 다릅니다/);
  assert.equal(e.clicks(),1);assert.equal(e.expanded(),false);
  assert.match((await e.link('missing.png')).error,/image-target/);
  assert.match((await editor({names:['test.png','test.png']}).link()).error,/image-target/);
  assert.match((await editor({noButton:true}).link()).error,/image-toolbar/);
});
