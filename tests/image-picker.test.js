const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../extension/app.js'),'utf8');
const section=(from,to)=>source.slice(source.indexOf(from),source.indexOf(to,source.indexOf(from)));

test('a file selection shows one filename and a preview, blocks early runs, and restores after reopening',async()=>{
  const elements={},name={},img={isConnected:true},button={};
  const get=id=>elements[id]??={addEventListener(type,handler){this[type]=handler;}};
  const wrap={querySelector:s=>({'[data-image-name]':name,img,button})[s]};
  const row={dataset:{imageSlot:'ending'},querySelector:s=>({
    '[data-file-wrap]':wrap,'[data-image-mode]':{value:'attach'},'[data-image-ratio]':{value:'16:9'},'[data-image-url]':{value:'tel:01012345678'}
  })[s]};
  const data='data:image/png;base64,iVBORw0KGgo=';
  const slot={mode:'attach'},images={title:{mode:'none'},body:[],ending:slot};
  const context=vm.createContext({
    document:{getElementById:get,querySelectorAll:()=>[row],querySelector:()=>row},images,
    FileReader:class{readAsDataURL(){this.result=data;this.onload();}},
    rpc:async(action,{name})=>({name,id:'saved'}),send:async()=>data
  });
  vm.runInContext(section('const $=','const statusNames=')+
    section('function syncItemImages','function renderItemImages')+
    section("for(const id of ['item-images','middle-images'])","$('blog-platform').addEventListener")+
    'itemImages=images;',context);
  context.showItemFile(row,slot);
  assert.equal(name.textContent,'선택된 파일 없음');
  const target={closest:()=>row,matches:s=>s==='[data-image-file]',files:[{name:'마무리.png',size:8}]};
  const pending=get('item-images').change({target});
  assert.equal(get('start').disabled,true);
  assert.equal(get('save-item').disabled,true);
  await pending;
  assert.equal(get('start').disabled,false);
  assert.equal(get('save-item').disabled,false);
  assert.equal(slot.url,'tel:01012345678');
  assert.equal(name.textContent,'마무리.png');
  assert.equal(img.hidden,false);
  assert.equal(img.src,data);
  img.src='';name.textContent='';
  context.showItemFile(row,structuredClone(slot));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(img.src,data);
  assert.equal(name.textContent,'마무리.png');
});
