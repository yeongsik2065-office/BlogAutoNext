// Normalize marker syntax, then renumber only when section headings provide an
// unambiguous one-to-one match. Never invent an image prompt or choose a section.
const marker=/^[\t ]*\[IMAGE[\t ]+INSERT[\t ]*-[\t ]*(\d+)[\t ]*\][\t ]*\r?$/gmi;
const heading=/^\[SECTION\s*-\s*(.+?)\][\t ]*$/gmi;
const key=value=>String(value || '').replace(/\s+/g,' ').trim().toLowerCase();
function normalizeImagePlan(writer){
  if(!writer || typeof writer.article!=='string')return {writer,changes:[]};
  const original=writer.article;
  const article=original.replace(marker,(full,n)=>`[IMAGE INSERT - ${Number(n)}]`+(full.endsWith('\r')?'\r':''));
  const changes=[];if(article!==original)changes.push('이미지 표시 형식 정리');
  const images=Array.isArray(writer.bodyImages)?writer.bodyImages:[];
  const sections=[...article.matchAll(heading)];
  const allMarkers=[...article.matchAll(marker)];
  if(!images.length || images.length!==allMarkers.length || !sections.length)return {writer:{...writer,article},changes};
  const headings=sections.map(section=>key(section[1]));
  const imageHeadings=images.map(image=>key(image.sectionHeading));
  if(headings.some(x=>!x) || new Set(headings).size!==headings.length || imageHeadings.some(x=>!x) || new Set(imageHeadings).size!==imageHeadings.length)return {writer:{...writer,article},changes};
  const pairs=[];
  for(let index=0;index<sections.length;index++){
    const start=sections[index].index,end=sections[index+1]?.index ?? article.length;
    const markers=allMarkers.filter(m=>m.index>=start && m.index<end);
    const imageIndex=imageHeadings.indexOf(headings[index]);
    if(markers.length>1 || (markers.length===1)!==(imageIndex>=0) || (markers.length && headings[index]==='참고자료'))return {writer:{...writer,article},changes};
    if(markers.length)pairs.push({marker:markers[0],imageIndex});
  }
  if(pairs.length!==images.length)return {writer:{...writer,article},changes};
  let adjusted=article;const result=images.map(image=>({...image}));
  for(let index=pairs.length-1;index>=0;index--){
    const {marker:m,imageIndex}=pairs[index],number=index+1;
    result[imageIndex].sequence=number;
    adjusted=adjusted.slice(0,m.index)+`[IMAGE INSERT - ${number}]`+(m[0].endsWith('\r')?'\r':'')+adjusted.slice(m.index+m[0].length);
  }
  if(adjusted!==article || result.some((image,index)=>Number(image.sequence)!==Number(images[index].sequence)))changes.push('소제목별 이미지 번호 정리');
  return {writer:{...writer,article:adjusted,bodyImages:result},changes};
}
module.exports={normalizeImagePlan};
