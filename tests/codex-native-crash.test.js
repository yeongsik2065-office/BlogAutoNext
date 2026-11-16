const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {runCodexTask}=require('../vendor/blogauto/src/lib/codexRunner');

test('a Windows access violation retries only the failed text agent once',async t=>{
  if(process.platform!=='win32')return t.skip('Windows native exit code');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'blogauto-codex-crash-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const fake=path.join(dir,'fake-cli.js'),cmd=path.join(dir,'fake-cli.cmd');
  fs.writeFileSync(fake,`const fs=require('node:fs'),path=require('node:path');
const countFile=path.join(__dirname,'count.txt');
const count=Number(fs.existsSync(countFile)?fs.readFileSync(countFile,'utf8'):0)+1;
fs.writeFileSync(countFile,String(count));
if(count===1)process.exit(0xC0000005);
const index=process.argv.indexOf('--output-last-message');
fs.writeFileSync(process.argv[index+1],JSON.stringify({status:'PASS',failureReason:''}));
console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:1,output_tokens:1}}));
`);
  fs.writeFileSync(cmd,`@echo off\r\n"${process.execPath}" "${fake}" %*\r\nexit /b %ERRORLEVEL%\r\n`);
  const messages=[];
  const result=await runCodexTask({options:{jobDir:dir,codexCmdPath:cmd,codexModel:'gpt-5.6-terra'},prompt:'Return JSON.',promptFileName:'prompt.txt',resultFileName:'result.json',agent:'main',log:message=>messages.push(message)});
  assert.equal(result.status,'PASS');
  assert.equal(fs.readFileSync(path.join(dir,'count.txt'),'utf8'),'2');
  assert.ok(messages.some(message=>message.includes('접근 위반')));
});
