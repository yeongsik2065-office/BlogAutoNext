const test=require('node:test');
const assert=require('node:assert/strict');
const {humanize,makeRequest}=require('../vendor/blogauto/packages/blog-humanizer');

test('a boundary-changing style edit is skipped while a safe edit is kept',async()=>{
  const article='첫 문단을 설명합니다.\n\n둘째 문단을 설명합니다.';
  const blocks=makeRequest({article}).blocks.filter(block=>!block.locked);
  assert.equal(blocks.length,2);
  const result=await humanize({article},{complete:async()=>({status:'success',edits:[
    {id:blocks[0].id,text:'\n'+blocks[0].text},
    {id:blocks[1].id,text:blocks[1].text.replace('둘째','두 번째')}
  ]})});
  assert.equal(result.article,'첫 문단을 설명합니다.\n\n두 번째 문단을 설명합니다.');
  assert.deepEqual(result.skippedEdits,[blocks[0].id]);
  assert.equal(result.changes.length,1);
});
