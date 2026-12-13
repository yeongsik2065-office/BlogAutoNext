const test=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../extension/release-check.js'),'utf8');
function release(tag='v1.0.13'){const version=tag.slice(1),name=`BlogAutoNext-${version}-win-x64.exe`;return {tag_name:tag,draft:false,prerelease:false,assets:[{name,state:'uploaded',browser_download_url:`https://github.com/yeongsik2065-office/BlogAutoNext/releases/download/${tag}/${name}`}]};}
test('latest stable releases compare numeric versions and select only the matching official installer',()=>{
  const c=vm.createContext({});vm.runInContext(source,c);
  assert.equal(c.isNewerRelease('v1.0.12','1.0.12'),false);assert.equal(c.isNewerRelease('v1.0.10','1.0.9'),true);assert.equal(c.isNewerRelease('v1.0.9','1.0.10'),false);assert.equal(c.isNewerRelease('v2.0.0-beta','1.0.12'),false);
  assert.equal(c.selectRelease(release(),'1.0.12').version,'1.0.13');
  const bad=release();bad.assets[0].browser_download_url='https://example.com/fake.exe';assert.equal(c.selectRelease(bad,'1.0.12'),null);
  const draft=release();draft.draft=true;assert.equal(c.selectRelease(draft,'1.0.12'),null);
  const missing=release();missing.assets=[];assert.equal(c.selectRelease(missing,'1.0.12'),null);
});
