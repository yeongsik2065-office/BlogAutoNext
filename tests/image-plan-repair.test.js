const test=require('node:test'),assert=require('node:assert/strict');
const {normalizeImagePlan}=require('../vendor/blogauto/src/lib/imagePlanRepair');
const {writerImageContractIssueReason:issue}=require('../vendor/blogauto/src/lib/codexRunner')._private;
const options={includeTitleImage:false,maxBodyImages:10};
const image=(heading,sequence)=>({sectionHeading:heading,sequence,prompt:heading+' 이미지'});

test('normalizes indented, compact and lowercase markers and preserves section contents',()=>{
  const article='[SECTION - 준비]\r\n  [image insert- 01]  \r\n첫 본문\r\n[SECTION - 관리]\r\n[IMAGE INSERT - 2]\r\n둘째 본문';
  const {writer,changes}=normalizeImagePlan({article,bodyImages:[image('준비',1),image('관리',2)]});
  assert.equal(issue(writer,options),'');assert.ok(changes.length);assert.match(writer.article,/\[IMAGE INSERT - 1\]\r\n첫 본문/);assert.match(writer.article,/둘째 본문/);
});
test('renumbers duplicated image numbers only when each section identifies its image',()=>{
  const article='[SECTION - 준비]\n[IMAGE INSERT - 1]\n첫 본문\n[SECTION - 관리]\n[IMAGE INSERT - 1]\n둘째 본문';
  const {writer}=normalizeImagePlan({article,bodyImages:[image('관리',1),image('준비',1)]});
  assert.equal(issue(writer,options),'');assert.equal(writer.bodyImages[0].sequence,2);assert.equal(writer.bodyImages[1].sequence,1);
  assert.match(writer.article,/\[SECTION - 관리\]\n\[IMAGE INSERT - 2\]/);
});
test('leaves ambiguous matches unresolved and reports the actual marker and list numbers',()=>{
  const article='[SECTION - 준비]\n[IMAGE INSERT - 1]\n[IMAGE INSERT - 1]\n본문';
  const original={article,bodyImages:[image('준비',1),image('관리',1)]};
  const {writer}=normalizeImagePlan(original);assert.deepEqual(writer,original);
  const message=issue(writer,options);assert.match(message,/본문 번호: 1, 1/);assert.match(message,/이미지 목록 번호: 1, 1/);
});
test('does not invent missing markers or pair duplicate section headings',()=>{
  const missing={article:'[SECTION - 준비]\n본문',bodyImages:[image('준비',1)]};
  assert.equal(normalizeImagePlan(missing).writer.article,missing.article);assert.match(issue(normalizeImagePlan(missing).writer,options),/본문 번호: 없음/);
  const duplicate={article:'[SECTION - 준비]\n[IMAGE INSERT - 1]\n본문\n[SECTION - 준비]\n[IMAGE INSERT - 1]\n본문',bodyImages:[image('준비',1),image('준비',1)]};
  assert.deepEqual(normalizeImagePlan(duplicate).writer,duplicate);
});
