// Development-only UI harness. It uses isolated fake accounts and never invokes AI or publishing.
const fs=require('node:fs');const path=require('node:path');const http=require('node:http');const {Store}=require('../engine/store');const {Controller}=require('../engine/controller');
const root=path.resolve(__dirname,'../runtime/ui-preview-'+Date.now());
const store=new Store(root),bridge={snapshot:()=>({connected:true,status:'valid'}),revoke:()=>{},cancelAccount:()=>{}},controller=new Controller(store,bridge);
store.data.accounts=[{id:'demo',platform:'naver',blogId:'example_blog',label:'나의 여행 기록',categories:[{id:'travel',name:'여행',remoteId:'3',keyword:'초보 캠핑 준비물',preferredTone:'친근한 설명',checked:true}],remoteCategories:[{id:'3',name:'여행'},{id:'7',name:'일상'}]},{id:'source',platform:'tistory',blogId:'sample',label:'티스토리 리뷰',categories:[],remoteCategories:[{id:'후기',name:'후기'}]}];
store.data.items=[{id:'demo-item',accountId:'demo',category:'여행',categoryId:'3',keyword:'초보 캠핑 준비물'},{id:'source-item',accountId:'source',category:'후기',keyword:'캠핑장 이용 후기',preferredTone:'담백하게'}];
const sample=store.addJob({accountId:'source',platform:'tistory',blogId:'sample',category:'후기',keyword:'캠핑장 이용 후기'});store.patchJob(sample.id,{status:'done',title:'조용한 캠핑장 이용 후기',result:{publishable:true,article:'모의 원고입니다. 실제 발행하지 않습니다.',bodyImages:[]}});store.save();
controller.execute=async id=>{store.patchJob(id,{status:'generating'});store.event(id,'화면 검증용 모의 작업 · 실제 AI를 호출하지 않습니다.');await new Promise(r=>setTimeout(r,1500));store.patchJob(id,{status:'ready',title:'첫 캠핑을 준비하는 작은 체크리스트',result:{publishable:true,title:'첫 캠핑을 준비하는 작은 체크리스트',article:'이 원고는 화면 확인을 위한 예시입니다.\n\n1. 필요한 장비부터 차근차근\n처음 떠나는 캠핑에서는 텐트와 침구, 조명부터 준비해 보세요.\n\n2. 나에게 맞는 장소 고르기\n이동 거리와 편의시설을 먼저 확인하면 준비가 한결 편해집니다.',bodyImages:[],tags:['캠핑','여행']}});store.event(id,'검수 원고 준비 완료 (모의 작업)');};
const shim=`globalThis.chrome={runtime:{sendMessage:async m=>{const r=await fetch('/mock',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(m)});return r.json();},getURL:p=>'/'+p},tabs:{create:({url})=>window.open(url)}};`;
const server=http.createServer(async(req,res)=>{
  if(req.url==='/mock'){
    try{let body='';for await(const c of req)body+=c;const m=JSON.parse(body);let result;
      if(m.type==='next.local')result={connection:{accountId:'demo',platform:'naver',blogId:'example_blog'}};
      else if(m.type==='next.profileTarget')result={platform:'naver',blogId:'example_blog'};
      else if(m.type==='next.detect')result={platform:'naver',blogId:'example_blog'};
      else if(m.type==='next.extensionStatus' || m.type==='next.checkUpdate')result='current';
      else if(m.type==='next.connect')result=controller.snapshot();
      else if(m.type==='next.rpc'){
        if(['job.publish','account.open','legacy.import','codex.models','codex.usage'].includes(m.action))throw Error('화면 검증 모드에서는 실행하지 않습니다.');
        if(m.action==='account.session')result={status:'valid'};
        else if(m.action==='account.categories')result={blogId:'example_blog',categories:store.data.accounts[0].remoteCategories};
        else result=await controller.run(m.action,m.args);
      }else throw Error('화면 검증 모드 요청입니다.');
      res.setHeader('Content-Type','application/json');res.end(JSON.stringify({result}));
    }catch(e){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({error:e.message}));}return;
  }
  if(req.url==='/shim.js'){res.setHeader('Content-Type','text/javascript');res.end(shim);return;}
  const pathname=new URL(req.url,'http://localhost').pathname;
  const name=pathname==='/'?'app.html':pathname.slice(1);
  if(!['app.html','app.css','app.js','build-id.js','help.html'].includes(name)){res.writeHead(404);res.end();return;}
  let data=fs.readFileSync(path.join(__dirname,'../extension',name),'utf8');
  if(name==='app.html'){data=data.replace('<script src="app.js">','<script src="shim.js"></script><script src="app.js">');if(req.url.includes('narrow'))data=data.replace('</head>','<style>body{max-width:390px;margin:auto}main{padding:24px 18px}[data-page=write],[data-page=settings],#jobs-list{display:block!important}</style></head>');}
  res.setHeader('Content-Type',name.endsWith('.html')?'text/html; charset=utf-8':name.endsWith('.css')?'text/css':'text/javascript');res.end(data);
});
server.listen(46328,'127.0.0.1',()=>console.log('UI preview http://127.0.0.1:46328 (mock, no publishing)'));
