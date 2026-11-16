// Runs in the page's isolated world. Category IDs come from actual navigation links.
function categoryLinks(blogId){
  const rows=[];
  for(const link of document.querySelectorAll('a[href]')){
    let url;try{url=new URL(link.getAttribute('href'),location.href);}catch{continue;}
    if(url.hostname!=='blog.naver.com')continue;
    const owner=url.searchParams.get('blogId') || url.pathname.split('/')[1];
    if(owner!==blogId)continue;
    const id=url.searchParams.get('categoryNo');if(!/^\d+$/.test(id || '') || Number(id)===0)continue;
    const copy=link.cloneNode(true);for(const n of copy.querySelectorAll('.num,.count,.blind,[aria-hidden="true"]'))n.remove();
    const name=String(copy.textContent || link.title || '').replace(/\s*\([\d,]+\)\s*$/,'').replace(/\s+/g,' ').trim().normalize('NFC');
    if(!name || name.length>150 || /^(이전|다음|목록|전체보기|카테고리 전체보기)$/.test(name))continue;
    rows.push({id,name});
  }
  return rows;
}
function uniqueCategories(rows){
  const found=new Map();
  for(const row of rows)if(/^\d+$/.test(row?.id || '') && Number(row.id)>0 && row.name && !found.has(row.id))found.set(row.id,{id:row.id,name:row.name});
  return [...found.values()];
}
async function readBlogCategories(blogId){
  const tab=await chrome.tabs.create({url:`https://blog.naver.com/PostList.naver?blogId=${encodeURIComponent(blogId)}&widgetTypeCall=true&categoryNo=0`,active:false});
  try{
    let categories=[];
    for(let i=0;i<30;i++){
      const page=await chrome.tabs.get(tab.id);
      if(page.status==='complete'){
        const frames=await chrome.scripting.executeScript({target:{tabId:tab.id,allFrames:true},func:categoryLinks,args:[blogId]});
        categories=uniqueCategories(frames.flatMap(f=>f.result || []));
        if(categories.length)break;
      }
      await new Promise(r=>setTimeout(r,500));
    }
    if(!categories.length)throw Error('블로그에서 카테고리 메뉴를 찾지 못했습니다. 카테고리 위젯이 숨겨져 있다면 이름을 직접 입력할 수 있습니다.');
    return {blogId,categories,checkedAt:new Date().toISOString()};
  }finally{await chrome.tabs.remove(tab.id).catch(()=>{});}
}
if(typeof module!=='undefined')module.exports={uniqueCategories,categoryLinks};
