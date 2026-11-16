// Runs the real Codex research/writer/review pipeline against a saved job form.
// It writes only to real-tests/ and never invokes a blog publisher.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {runCodexGeneration}=require('../vendor/blogauto/src/lib/codexRunner');
const {resolveCodexCmdPath}=require('../vendor/blogauto/src/lib/codexPlatform');
const {retrieveResearch}=require('../vendor/blogauto/src/lib/researchRetrieval');
const {createRetrievalContext,summarizeSourceQuality}=require('../vendor/blogauto/src/lib/search');
const {mergeSearchResults}=require('../engine/generation');
const {articleCharacterCount}=require('../vendor/blogauto/src/lib/articleRequirements');

const cases={
  winter_review:{jobId:'b2d80a97-dc66-4792-a130-a6a65a6cde33',label:'겨울철 결로·블로그 출처 검수'},
  summer_length:{jobId:'c9588a49-9c08-4be3-aea8-b6e74797e859',label:'장마철 창틀 누수·본문 분량'}
};
async function main(){
  const key=process.argv[2],scenario=cases[key];
  if(!scenario)throw Error('Use one of: '+Object.keys(cases).join(', '));
  const dataRoot=path.join(process.env.APPDATA || path.join(os.homedir(),'AppData/Roaming'),'BlogAutoNext');
  const workspace=JSON.parse(fs.readFileSync(path.join(dataRoot,'workspace.json'),'utf8'));
  const saved=workspace.jobs.find(job=>job.id===scenario.jobId);
  if(!saved)throw Error('Saved job not found');
  const archived=JSON.parse(fs.readFileSync(path.join(dataRoot,'jobs',scenario.jobId,'attempt-1','search-1.json'),'utf8'));
  const sources=mergeSearchResults(archived.deliveredSources || [],[]);
  const jobDir=process.argv[3] ? path.resolve(process.argv[3]) : path.join(__dirname,'..','real-tests',`${key}-${new Date().toISOString().replace(/[:.]/g,'-')}`);
  const generationCheckpoint=process.argv[3] && fs.existsSync(path.join(jobDir,'checkpoint.json'))
    ? JSON.parse(fs.readFileSync(path.join(jobDir,'checkpoint.json'),'utf8')) : undefined;
  fs.mkdirSync(jobDir,{recursive:true});
  const events=fs.createWriteStream(path.join(jobDir,'events.log'),{flags:'a'});
  const log=(message,level='info',agent='main')=>{
    const line=`${new Date().toISOString()} [${level}/${agent}] ${String(message).replace(/\s+/g,' ').slice(0,700)}`;
    events.write(line+'\n');
    if(/주제 조사|검색|본문 \d+차|검수|보완|중지|완료|실패|한도/.test(message))console.log(line);
  };
  const context=createRetrievalContext();
  const form=saved.form;
  const policy=require('../vendor/blogauto/src/lib/writingPolicy').normalizeWritingPolicy({...form,...(process.argv[4]?{narrativeMode:process.argv[4]}:{}),...(process.argv[5]?{evidenceMode:process.argv[5]}:{})});
  const trialPrompt=process.argv[6];
  const options={...form,...policy,...(trialPrompt?{userWritingPrompt:trialPrompt,writingNotes:[{text:trialPrompt,attachments:[]}]}:{}),mode:'generate',jobDir,topicMode:'auto',topic:form.keyword,
    includeTitleImage:false,maxBodyImages:0,referenceImages:[],codexCmdPath:resolveCodexCmdPath(form.codexCmdPath),
    currentDateLabel:new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date()),
    searchResults:sources,sourceQuality:summarizeSourceQuality(sources,'auto',form),publishedTopics:[],historyTitles:[],generationCheckpoint,
    onGenerationCheckpoint:checkpoint=>fs.writeFileSync(path.join(jobDir,'checkpoint.json'),JSON.stringify(checkpoint)),
    onSearchNeeded:async(research,searchContext)=>{
      const searchOptions={...form,...policy,topic:research.finalTitle || research.topicThesis || form.keyword,
        searchQueries:research.searchQueries || [],verificationQueries:research.verificationQueries || [],
        evidenceRequests:research.evidenceRequests || [],searchNeed:research.searchNeed,
        currentDate:new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date()),
        primaryProvider:form.primarySearchProvider || 'naver',fallbackProvider:form.fallbackSearchProvider || 'google'};
      const fresh=await retrieveResearch(searchOptions,log,{context});
      const searchResults=mergeSearchResults(fresh,searchContext.previousSearchResults || sources);
      return {searchResults,sourceQuality:summarizeSourceQuality(searchResults,'auto',searchOptions)};
    }
  };
  fs.writeFileSync(path.join(jobDir,'trial.json'),JSON.stringify({key,label:scenario.label,...policy,model:form.codexModel,sourceCount:sources.length,images:false,publishing:false},null,2));
  console.log('TRIAL_DIR='+jobDir);
  console.log('MODEL='+form.codexModel+' SOURCES='+sources.length+' IMAGES=off PUBLISHING=off');
  try{
    const result=await runCodexGeneration(options,log);
    fs.writeFileSync(path.join(jobDir,'result.json'),JSON.stringify(result,null,2));
    if(result.article)fs.writeFileSync(path.join(jobDir,'article.txt'),result.article);
    const summary={status:result.status,publishable:result.status==='success' && result.publishable!==false,title:result.title || '',characters:articleCharacterCount(result.article),failureReason:result.failureReason || '',attempts:result.attempts?.length || 0,jobDir};
    fs.writeFileSync(path.join(jobDir,'summary.json'),JSON.stringify(summary,null,2));
    console.log('TRIAL_RESULT='+JSON.stringify(summary));
  }finally{await new Promise(resolve=>events.end(resolve));}
}
main().catch(error=>{console.error('TRIAL_ERROR='+error.message);process.exitCode=1});
