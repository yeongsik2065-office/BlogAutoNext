const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const formats={png:'image/png',jpg:'image/jpeg',webp:'image/webp'};
function imageFormat(bytes){
  if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'png';
  if(bytes.length>=3 && bytes[0]===255 && bytes[1]===216 && bytes[2]===255)return 'jpg';
  if(bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP')return 'webp';
  return '';
}
function attachmentName(name){
  return String(name || '첨부 이미지').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,255);
}
function upload(store,data,name){
  const match=/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(data || ''));
  if(!match)throw Error('PNG, JPEG, WEBP 이미지만 첨부할 수 있습니다.');
  const bytes=Buffer.from(match[2],'base64');
  if(!bytes.length || bytes.length>8*1024*1024)throw Error('첨부 이미지는 파일당 8MB 이하로 선택하세요.');
  const ext=imageFormat(bytes);
  if(ext!=={png:'png',jpeg:'jpg',webp:'webp'}[match[1]])throw Error('이미지 파일 형식과 내용이 일치하지 않습니다.');
  const id=crypto.createHash('sha256').update(bytes).digest('hex');
  const file=path.join(store.root,'attachments',id+'.'+ext);
  fs.mkdirSync(path.dirname(file),{recursive:true});if(!fs.existsSync(file))fs.writeFileSync(file,bytes,{flag:'wx'});
  const label=attachmentName(name);
  const meta={id,name:label || '첨부 이미지',mime:formats[ext],bytes:bytes.length,ext};
  store.data.attachments[id] ||= meta;store.save();return meta;
}
function fileFor(store,id){
  if(!/^[a-f0-9]{64}$/.test(String(id || '')))throw Error('첨부 이미지를 찾을 수 없습니다.');
  const meta=store.data.attachments[id];if(!meta || !formats[meta.ext])throw Error('첨부 이미지를 찾을 수 없습니다.');
  const file=path.join(store.root,'attachments',id+'.'+meta.ext);
  if(!fs.existsSync(file))throw Error('첨부 이미지 파일이 없습니다: '+meta.name);
  return {file,meta};
}
module.exports={upload,fileFor,imageFormat,attachmentName};
