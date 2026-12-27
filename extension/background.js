importScripts('automation/background.js');
importScripts('build-id.js');
importScripts('release-check.js');
let nativePort=null,access=null,connecting=null;
function connectEngine(){
  if(access)return Promise.resolve(access);
  if(connecting)return connecting;
  connecting=new Promise((resolve,reject)=>{
    let settled=false,port;
    const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);connecting=null;if(error){if(nativePort===port){nativePort=null;try{port?.disconnect();}catch{}}reject(error);}else{access=value;resolve(value);}};
    const timer=setTimeout(()=>finish(new Error('실행 도우미 응답을 기다리는 중입니다. 설치 후 다시 연결하세요.')),15000);
    try{
      port=chrome.runtime.connectNative('com.blogauto.next');nativePort=port;
      port.onMessage.addListener(message=>{
        if(message.error)return finish(new Error(message.error));
        if(message.result?.endpoint!=='http://127.0.0.1:46322')return finish(new Error('도우미 주소가 올바르지 않습니다.'));
        finish(null,message.result);
      });
      port.onDisconnect.addListener(()=>{const reason=chrome.runtime.lastError?.message;if(nativePort===port){access=null;nativePort=null;}finish(new Error(reason || '실행 도우미 연결이 종료되었습니다.'));});
      port.postMessage({type:'bootstrap',id:crypto.randomUUID()});
    }catch(e){finish(e);}
  });
  return connecting;
}
async function engineRequest(route,body){
  const auth=await connectEngine();
  try{
    const response=await fetch(auth.endpoint+route,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${auth.token}`,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(75000)});
    if(!response.ok){const data=await response.json();if(response.status===401){access=null;const port=nativePort;nativePort=null;try{port?.disconnect();}catch{}}throw Error(data.error || '도우미 요청 실패');}
    if(route.startsWith('/ui/image') || route.startsWith('/ui/attachment')){
      const bytes=new Uint8Array(await response.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
      return `data:${response.headers.get('content-type')};base64,${btoa(binary)}`;
    }
    return (await response.json()).result;
  }catch(e){if(e instanceof TypeError){access=null;const port=nativePort;nativePort=null;try{port?.disconnect();}catch{}}throw e;}
}
chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:true}).catch(()=>{});
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(!message?.type?.startsWith('next.'))return false;
  if(sender.id!==chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL('')))return false;
  (async()=>{
    if(message.type==='next.connect'){
      await connectEngine();
      try{return await engineRequest('/ui/rpc',{action:'snapshot'});}
      catch(error){if(!(error instanceof TypeError))throw error;await connectEngine();return engineRequest('/ui/rpc',{action:'snapshot'});}
    }
    if(message.type==='next.extensionStatus')return extensionUpdateStatus(message);
    if(message.type==='next.checkUpdate')return checkExtensionUpdate(message);
    if(message.type==='next.checkAppRelease')return checkAppRelease(message.currentVersion);
    if(message.type==='next.rpc')return engineRequest('/ui/rpc',{action:message.action,args:message.args || {}});
    if(message.type==='next.waitChange')return engineRequest(`/ui/changes?since=${Number(message.since || 0)}`);
    if(message.type==='next.image')return engineRequest(`/ui/image?job=${encodeURIComponent(message.id)}&index=${Number(message.index)}`);
    if(message.type==='next.imageProgress')return engineRequest(`/ui/image?job=${encodeURIComponent(message.id)}&progress=${message.slot==='title'?'title':message.slot==='ending'?'ending':'body'}&sequence=${Number(message.sequence || 0)}`);
    if(message.type==='next.attachment')return engineRequest(`/ui/attachment?id=${encodeURIComponent(message.id)}`);
    if(message.type==='next.bind'){
      const state=await stored();if(state.activeTask)throw Error('현재 Chrome의 작업을 먼저 마쳐 주세요.');
      if(state.connection && state.connection.accountId!==message.args?.id)throw Error('이 Chrome은 다른 블로그와 연결되어 있습니다. 해당 블로그의 전용 Chrome을 열어 주세요.');
      const code=await engineRequest('/ui/rpc',{action:'account.bind',args:message.args});
      const deviceId=state.deviceId || crypto.randomUUID();
      const connection=await api('/pair',{code:code.code,deviceId});
      await chrome.storage.local.set({deviceId,connection});await chrome.storage.local.remove(['session','editorTab','connectionError']);pump();return connection;
    }
    if(message.type==='next.local')return {connection:(await stored()).connection,connectionError:(await stored()).connectionError};
    if(message.type==='next.profileTarget'){
      const tabs=await chrome.tabs.query({});
      for(const tab of tabs){let url;try{url=new URL(tab.url);}catch{continue;}
        if(url.hostname==='blog.naver.com'){
          const id=url.searchParams.get('blogId') || url.pathname.split('/')[1];
          if(/^[a-zA-Z0-9_-]{1,100}$/.test(id || ''))return {platform:'naver',blogId:id};
        }
        const match=/^([a-z0-9-]+)\.tistory\.com$/.exec(url.hostname);
        if(match)return {platform:'tistory',blogId:match[1]};
      }
      return null;
    }
    if(message.type==='next.detect'){
      const tabs=await chrome.tabs.query({});
      for(const tab of [...tabs.filter(t=>t.active),...tabs.filter(t=>!t.active)]){
        let url;try{url=new URL(tab.url);}catch{continue;}
        if(url.hostname==='blog.naver.com'){
          const id=url.searchParams.get('blogId') || url.pathname.split('/')[1];
          if(/^[a-zA-Z0-9_-]{1,100}$/.test(id || ''))return {platform:'naver',blogId:id};
        }
        const match=/^([a-z0-9-]+)\.tistory\.com$/.exec(url.hostname);
        if(match)return {platform:'tistory',blogId:match[1]};
      }
      return null;
    }
    throw Error('지원하지 않는 요청입니다.');
  })().then(result=>reply({result}),e=>reply({error:e.message}));return true;
});
async function checkExtensionUpdate(message={}){
  const status=await extensionUpdateStatus(message);
  if(status!=='pending')return status;
  if(updateReloading)return 'checking';
  updateReloading=true;let reloading=false;
  try{
    // The background pump also handles ordinary connection checks; let those
    // finish without treating them as a writing task or starting another poll.
    for(let i=0;busy && i<120;i++)await new Promise(resolve=>setTimeout(resolve,100));
    if(busy)return 'checking';
    const state=await stored(),records=[state.activeTask,state.pendingResult].filter(Boolean);
    if(records.length){
      if(!state.connection || records.some(record=>!record.id))return 'recovery';
      if(state.pendingResult){try{await api('/result',state.pendingResult);}catch(error){if(error.status!==404)throw error;}}
      for(const id of new Set(records.map(record=>record.id))){
        let task;try{task=await api('/task/status',{id});}catch(error){if(error.status!==404)throw error;task={state:'missing'};}
        if(!['done','failed','cancelled','interrupted','expired','missing'].includes(task.state))return 'busy';
      }
      // Preserve recovery information before removing stale active flags.
      const saved={};for(const record of records)saved[`updateRecovery:${record.id}:${record===state.activeTask?'task':'result'}`]=record;
      await chrome.storage.local.set(saved);await chrome.storage.local.remove(['activeTask','pendingResult']);
    }
    const latest=await extensionUpdateStatus(message);
    if(latest!=='pending')return latest;
    // Keep the pump paused during reload, but never leave it locked if Chrome keeps this worker alive.
    reloading=true;
    setTimeout(()=>{
      try{chrome.runtime.reload();}
      catch{updateReloading=false;return;}
      setTimeout(()=>{updateReloading=false;},3000);
    },250);
    return 'reloading';
  }finally{if(!reloading)updateReloading=false;}
}
// A passive check never touches a queued task or reloads the extension.
async function extensionUpdateStatus({panelBuild,appVersion}={}){
  const build=await engineRequest('/ui/extension-build');
  if(!build?.id || typeof build.id!=='string' || typeof build.active!=='boolean')throw Error('확장프로그램 업데이트 상태를 확인하지 못했습니다.');
  // An unpacked source checkout has a fixed build ID. Reloading it cannot switch install folders.
  if(EXTENSION_BUILD_ID==='development' || panelBuild==='development'){
    return appVersion && appVersion!==chrome.runtime.getManifest().version?'development':'current';
  }
  const manifestMatches=!appVersion || chrome.runtime.getManifest().version===appVersion;
  if(manifestMatches && build.id===EXTENSION_BUILD_ID && (!panelBuild || panelBuild===build.id))return 'current';
  return build.active?'busy':'pending';
}
// Remove the periodic check created by earlier builds; the connection alarm remains.
chrome.alarms.clear('extension-update-check');
chrome.runtime.onStartup.addListener(()=>connectEngine().catch(()=>{}));
connectEngine().catch(()=>{});
