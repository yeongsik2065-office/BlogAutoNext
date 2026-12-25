const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const crypto=require('node:crypto');const {EventEmitter}=require('node:events');
const {createUpdater,releaseAsset,assetResponse}=require('../engine/autoUpdate');
const data=Buffer.from('verified installer data');
function metadata(tag='v1.0.15'){const v=tag.slice(1),name=`BlogAutoNext-${v}-win-x64.exe`;return {tag_name:tag,draft:false,prerelease:false,assets:[{name,state:'uploaded',size:data.length,digest:'sha256:'+crypto.createHash('sha256').update(data).digest('hex'),browser_download_url:`https://github.com/yeongsik2065-office/BlogAutoNext/releases/download/${tag}/${name}`}]};}
function fakeProcess(log){return (file,args,options)=>{log.push({file,args,options});const child=new EventEmitter();child.unref=()=>{};process.nextTick(()=>child.emit('spawn'));return child;};}
test('new release waits until all jobs are idle, verifies bytes, then launches once',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ban-update-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));let busy=true,downloads=0;const starts=[];
  const fetchImpl=async url=>String(url).includes('api.github.com')?Response.json(metadata()):(downloads++,new Response(data));
  const u=createUpdater({root,currentVersion:'1.0.14',isBusy:()=>busy,fetchImpl,spawnImpl:fakeProcess(starts)});
  assert.equal(await u.check(),'busy');assert.equal(downloads,0);assert.equal(starts.length,0);
  busy=false;assert.equal(await u.resume(),'launched');assert.equal(downloads,1);assert.deepEqual(starts[0].args,['--auto-update']);assert.equal(starts[0].options.detached,true);assert.deepEqual(fs.readFileSync(starts[0].file),data);
  assert.equal(await u.check(),'waiting');assert.equal(starts.length,1);
});
test('a wrong digest never executes an installer',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ban-update-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const starts=[];
  const u=createUpdater({root,currentVersion:'1.0.14',isBusy:()=>false,fetchImpl:async url=>String(url).includes('api.github.com')?Response.json(metadata()):new Response(Buffer.from('untrusted altered data')),spawnImpl:fakeProcess(starts)});
  await assert.rejects(u.check(),/크기|검증/);assert.equal(starts.length,0);assert.ok(!fs.readdirSync(path.join(root,'updates')).some(f=>f.endsWith('.exe')));
});
test('rejects prereleases, older versions, mismatched assets and unsafe redirects',async()=>{
  assert.equal(releaseAsset(metadata(),'1.0.15'),null);const preview=metadata();preview.prerelease=true;assert.equal(releaseAsset(preview,'1.0.14'),null);
  const bad=metadata();bad.assets[0].digest='';assert.equal(releaseAsset(bad,'1.0.14'),null);
  await assert.rejects(assetResponse(metadata().assets[0].browser_download_url,async()=>new Response(null,{status:302,headers:{location:'http://127.0.0.1/private'}})),/허용되지/);
});
test('a job starting during download prevents launching the installer',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ban-update-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));let busy=false;const starts=[];
  const u=createUpdater({root,currentVersion:'1.0.14',isBusy:()=>busy,fetchImpl:async url=>String(url).includes('api.github.com')?Response.json(metadata()):(busy=true,new Response(data)),spawnImpl:fakeProcess(starts)});
  assert.equal(await u.check(),'busy');assert.equal(starts.length,0);assert.ok(!fs.readdirSync(path.join(root,'updates')).some(f=>f.endsWith('.exe')));
});
