const {fileFor,attachmentName}=require('./attachments');const {normalizeUrl}=require('./imageLinks');
const ratios=['16:9','1:1','4:3','3:4','9:16'];
function normalizeItemImages(store,value){
  function slot(input,allowOff=true){
    const mode=input?.mode || 'none';
    if(![...(allowOff?['none']:[]),'generate','attach'].includes(mode))throw Error('이미지 사용 방식을 확인하세요.');
    const result={mode,ratio:ratios.includes(input?.ratio)?input.ratio:'16:9',url:''};
    if(mode!=='none'){
      try{result.url=normalizeUrl(input?.url);}
      catch{result.linkSkipped=true;}
    }
    if(mode==='attach'){
      const {meta}=fileFor(store,input.attachment?.id || input.attachment);
      result.attachment={id:meta.id,name:attachmentName(input.attachment?.name || meta.name),mime:meta.mime};
    }
    return result;
  }
  const body=Array.isArray(value?.body)?value.body:[];if(body.length>10)throw Error('중간 이미지는 최대 10개입니다.');return {title:slot(value?.title),ending:slot(value?.ending),body:body.map(row=>slot(row,false))};
}
function legacyItemImages(prefs={}){return {title:{mode:prefs.includeTitleImage===false?'none':'generate',ratio:prefs.titleImageAspectRatio || '16:9',url:''},ending:{mode:'none',ratio:'16:9',url:''},body:Array.from({length:prefs.maxBodyImages===0?0:10},()=>({mode:'generate',ratio:prefs.bodyImageAspectRatio || '16:9',url:''})),legacyAuto:true};}
module.exports={normalizeItemImages,legacyItemImages};
