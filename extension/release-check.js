const RELEASE_API='https://api.github.com/repos/yeongsik2065-office/BlogAutoNext/releases/latest';
const RELEASE_PREFIX='https://github.com/yeongsik2065-office/BlogAutoNext/releases/download/';
function releaseVersion(value){
  const match=/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(String(value || ''));
  return match?match.slice(1).map(Number):null;
}
function isNewerRelease(latest,current){
  const a=releaseVersion(latest),b=releaseVersion(current);
  if(!a || !b || [...a,...b].some(n=>!Number.isSafeInteger(n)))return false;
  for(let i=0;i<3;i++){if(a[i]!==b[i])return a[i]>b[i];}return false;
}
function selectRelease(release,current){
  if(!release || release.draft || release.prerelease || !isNewerRelease(release.tag_name,current))return null;
  const version=release.tag_name.replace(/^v/,''),name=`BlogAutoNext-${version}-win-x64.exe`;
  const expected=RELEASE_PREFIX+encodeURIComponent(release.tag_name)+'/'+name;
  const asset=Array.isArray(release.assets)?release.assets.find(a=>a.name===name && a.state==='uploaded' && a.browser_download_url===expected):null;
  return asset?{version,url:expected}:null;
}
async function checkAppRelease(current){
  const response=await fetch(RELEASE_API,{headers:{Accept:'application/vnd.github+json'},cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('최신 앱 버전을 확인하지 못했습니다.');
  return selectRelease(await response.json(),current);
}
