const {referenceParts}=require('./publicationFormat');
const DEFAULT_ARTICLE_MIN_CHARACTERS=1800;
const DEFAULT_ARTICLE_MAX_CHARACTERS=3000;
function articleLengthRange(options={}){
  const min=Number(options.articleMinCharacters);
  const max=Number(options.articleMaxCharacters);
  const range={min:Number.isInteger(min) && min>=500 && min<=10000?min:DEFAULT_ARTICLE_MIN_CHARACTERS,
    max:Number.isInteger(max) && max>=500 && max<=10000?max:DEFAULT_ARTICLE_MAX_CHARACTERS};
  return range.min<range.max?range:{min:DEFAULT_ARTICLE_MIN_CHARACTERS,max:DEFAULT_ARTICLE_MAX_CHARACTERS};
}
function articleCharacterCount(article) {
  const body=referenceParts(article).body
    .replace(/^\[SECTION\s*-\s*(.+?)\]\s*$/gmi,'$1')
    .replace(/\[IMAGE INSERT[^\]]*\]/gi,'')
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/gi,'$1')
    .replace(/https?:\/\/[^\s<>\[\]()]+/gi,'')
    .replace(/\s/gu,'');
  return [...body].length;
}
function articleLengthIssue(writer,options={}) {
  const {min,max}=articleLengthRange(options),count=articleCharacterCount(writer?.article);
  if(count>=min && count<=max)return '';
  return `본문 분량은 공백 제외 ${min}~${max}자여야 합니다. 현재 ${count}자입니다. 제목·참고자료·이미지 표식·링크 주소는 제외하고 소제목과 링크 표시 문구는 포함합니다. ${count<min?'기존 근거 안에서 조건·이유·비교·절차를 구체적으로 설명하여 보완하세요. 사실을 창작하거나 같은 내용을 반복하지 마세요.':'핵심 사실·조건·예외는 보존하고 반복과 군더더기를 줄이세요.'}`;
}
function articleLengthInstruction(options={}){
  const {min,max}=articleLengthRange(options),target=Math.round((min+max)/2);
  return `본문은 공백 제외 ${min}~${max}자로 작성한다. 경계에 걸리지 않도록 ${target}자 안팎을 목표로 한다. 제목·참고자료·이미지 표식·링크 주소는 제외하고 소제목과 링크 표시 문구는 포함한다. 저장 전에 이 기준으로 직접 세고 범위 밖이면 문장을 고친 뒤 최종본만 저장한다. 근거가 있는 조건·이유·비교·절차를 충분히 설명하되 반복·허구로 분량을 채우지 않는다. 앱이 실제 글자수를 검증한다.`;
}
module.exports={DEFAULT_ARTICLE_MIN_CHARACTERS,DEFAULT_ARTICLE_MAX_CHARACTERS,articleLengthRange,articleCharacterCount,articleLengthIssue,articleLengthInstruction};
