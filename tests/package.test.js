const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const crypto=require('node:crypto');
test('extension identity, native origin, permissions, and entry points agree',()=>{const manifest=require('../extension/manifest.json'),identity=require('../extension-identity.json');const id=[...crypto.createHash('sha256').update(Buffer.from(manifest.key,'base64')).digest().subarray(0,16)].map(b=>String.fromCharCode(97+(b>>4),97+(b&15))).join('');assert.equal(id,identity.id);for(const p of ['nativeMessaging','sidePanel'])assert.ok(manifest.permissions.includes(p));for(const f of [manifest.background.service_worker,manifest.side_panel.default_path,...manifest.content_scripts.flatMap(s=>s.js)])assert.ok(fs.existsSync(path.join(__dirname,'../extension',f)));});
test('distribution source includes notices and no Electron dependency',()=>{assert.ok(!JSON.stringify(require('../package.json').dependencies).includes('electron'));for(const f of ['licenses/blogauto-MIT.txt','licenses/humanizer-MIT.txt','licenses/Node-LICENSE.txt','vendor/blogauto/packages/blog-humanizer/LICENSE','NOTICE.md'])assert.ok(fs.statSync(path.join(__dirname,'..',f)).size>20);});
test('all browser JavaScript parses without module transforms',()=>{const vm=require('node:vm');function walk(dir){for(const item of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,item.name);if(item.isDirectory())walk(file);else if(file.endsWith('.js'))new vm.Script(fs.readFileSync(file,'utf8'),{filename:file});}}walk(path.join(__dirname,'../extension'));});
test('service worker imports together without conflicting declarations',async()=>{
  const vm=require('node:vm'),event={addListener:()=>{}},context=vm.createContext({console,crypto:require('node:crypto').webcrypto,URL,AbortSignal,setTimeout:()=>1,clearTimeout:()=>{},setInterval:()=>1,clearInterval:()=>{},chrome:{storage:{local:{get:async()=>({})}},runtime:{id:require('../extension-identity.json').id,onStartup:event,onInstalled:event,onMessage:event,connectNative:()=>{throw Error('mock unavailable');}},alarms:{create:()=>{},clear:()=>{},onAlarm:event},tabs:{onUpdated:event},sidePanel:{setPanelBehavior:async()=>{}}}});
  context.importScripts=(...names)=>{for(const name of names)vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension',name),'utf8'),context,{filename:name});};
  context.importScripts('background.js');await new Promise(r=>setImmediate(r));
});
test('manual update check reloads only a changed, idle extension',async()=>{
  const vm=require('node:vm'),source=fs.readFileSync(path.join(__dirname,'../extension/background.js'),'utf8');
  const functionSource=source.slice(source.indexOf('async function checkExtensionUpdate()'),source.indexOf('// Remove the periodic check'));
  let build={id:'old',active:false},local={},reloads=0,archived={},removed=[];
  const context=vm.createContext({EXTENSION_BUILD_ID:'old',engineRequest:async()=>build,stored:async()=>local,busy:false,updateReloading:false,api:async()=>({state:'done'}),chrome:{runtime:{reload:()=>reloads++},storage:{local:{set:async x=>Object.assign(archived,x),remove:async keys=>removed.push(...keys)}}},setTimeout:fn=>fn()});
  vm.runInContext(functionSource,context);
  assert.equal(await context.checkExtensionUpdate(),'current');
  build={id:'new',active:true};assert.equal(await context.checkExtensionUpdate(),'busy');
  build.active=false;local={activeTask:{id:'old'},connection:{}};context.api=async()=>({state:'running'});assert.equal(await context.checkExtensionUpdate(),'busy');assert.equal(reloads,0);
  context.api=async()=>({state:'interrupted'});assert.equal(await context.checkExtensionUpdate(),'reloading');assert.equal(reloads,1);assert.equal(archived['updateRecovery:old:task'].id,'old');assert.deepEqual(removed,['activeTask','pendingResult']);
});
test('a connection check may finish before an idle extension reloads, and pending results are delivered first',async()=>{
  const vm=require('node:vm'),source=fs.readFileSync(path.join(__dirname,'../extension/background.js'),'utf8'),functionSource=source.slice(source.indexOf('async function checkExtensionUpdate()'),source.indexOf('// Remove the periodic check'));
  let reloaded=0,actions=[];const context=vm.createContext({EXTENSION_BUILD_ID:'old',engineRequest:async()=>({id:'new',active:false}),stored:async()=>({connection:{},pendingResult:{id:'job',result:{published:true}}}),busy:true,updateReloading:false,
    api:async(route)=>{actions.push(route);return route==='/task/status'?{state:'done'}:{ok:true};},chrome:{runtime:{reload:()=>reloaded++},storage:{local:{set:async()=>{},remove:async()=>{}}}},setTimeout:fn=>{context.busy=false;fn();}});
  vm.runInContext(functionSource,context);assert.equal(await context.checkExtensionUpdate(),'reloading');assert.equal(reloaded,1);assert.deepEqual(actions,['/result','/task/status']);
});
test('a read-only blog tab opens the editor without a stale navigation variable',async()=>{
  const vm=require('node:vm'),source=fs.readFileSync(path.join(__dirname,'../extension/automation/background.js'),'utf8').split("chrome.alarms.create('connection'")[0];
  let updated;
  const tab={id:5,url:'https://blog.naver.com/example',windowId:1};
  const chrome={storage:{local:{get:async()=>({connection:{platform:'naver',blogId:'example'},editorTab:5}),remove:async()=>{},set:async()=>{}}},tabs:{get:async()=>tab,query:async()=>[],update:async(_id,changes)=>{updated=changes;return {...tab,...changes};}},windows:{update:async()=>{}}};
  const context=vm.createContext({chrome,URL,importScripts:()=>{}});
  vm.runInContext(source,context);
  assert.equal(await vm.runInContext("editorTab(false,{blogId:'example'})",context),5);
  assert.equal(updated.url,'https://blog.naver.com/example/postwrite');
});
