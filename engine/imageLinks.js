function normalizeUrl(value){
  const raw=String(value || '').trim();if(!raw)return '';
  if(raw.length>2048 || /\s/.test(raw))throw Error('이미지 링크 주소를 확인하세요.');
  if(/^tel:\+?[0-9().-]+$/i.test(raw))return raw;
  let url;try{url=new URL(raw);}catch{throw Error('이미지 링크는 http, https 또는 tel: 주소를 입력하세요.');}
  if(!['http:','https:'].includes(url.protocol) || url.username || url.password)throw Error('이미지 링크는 http, https 또는 tel: 주소를 입력하세요.');
  return url.href;
}
function normalizeImageLinks(value){
  const title=normalizeUrl(value?.title),body=Array.isArray(value?.body)?value.body:[];
  if(body.length>10)throw Error('본문 이미지 링크는 최대 10개입니다.');
  const seen=new Set();return {title,body:body.map(row=>{const sequence=Number(row.sequence),url=normalizeUrl(row.url);if(!Number.isInteger(sequence) || sequence<1 || sequence>10 || seen.has(sequence) || !url)throw Error('본문 이미지 번호는 중복 없이 1~10으로 입력하고 링크를 지정하세요.');seen.add(sequence);return {sequence,url};})};
}
module.exports={normalizeUrl,normalizeImageLinks};
