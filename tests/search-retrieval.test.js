const test=require('node:test');
const assert=require('node:assert/strict');
const {collectSearchResults,explicitBlogUrls,fetchExplicitBlogSources,_private}=require('../vendor/blogauto/src/lib/search');
const {retrieveResearch}=require('../vendor/blogauto/src/lib/researchRetrieval');
const {referenceImageArgs}=require('../vendor/blogauto/src/lib/codexRunner')._private;
const {sourcesFor}=require('../vendor/blogauto/src/lib/generationPrompts');

test('research revision receives newer readable evidence beyond the first eight results',()=>{
  const searchResults=Array.from({length:12},(_,index)=>({sourceId:`source-${index}`,title:`자료 ${index}`,url:`https://example.org/${index}`,excerpt:'관련 원문 '.repeat(30)}));
  const ids=sourcesFor({searchResults,researchRevisionContext:'분무와 환기 근거 보강'}).map(source=>source.sourceId);
  assert.ok(ids.includes('source-11'));
  assert.ok(!ids.includes('source-0'));
  const cited=sourcesFor({searchResults,researchRevisionContext:'보강',researchTitleResult:{factChecks:[{sourceIds:['source-0']}]}}).map(source=>source.sourceId);
  assert.ok(cited.includes('source-0'));
});

test('Papago translation links are not treated as source material',()=>{
  assert.equal(_private.isLowValueResult('육지소라게 습도 관리','https://papago.naver.com/?st=hermit%20crab'),true);
});

test('an explicit article URL is read directly and unsafe or non-article URLs are ignored',async()=>{
  const url='https://blog.naver.com/sampleblog/123456789',calls=[];
  const options={searchChannel:'blog',userWritingPrompt:`이 글 형식을 참고해 주세요 ${url}\nhttp://127.0.0.1/private https://blog.naver.com/sampleblog`};
  assert.deepEqual(explicitBlogUrls(options),[url]);
  const direct=await fetchExplicitBlogSources(options,()=>{},{fetchCandidate:async candidate=>{calls.push(candidate.url);return {...candidate,fullText:'소라게 사육장 관찰 기록 '.repeat(30),excerpt:'소라게 사육장 관찰 기록 '.repeat(15)};}});
  assert.deepEqual(calls,[url]);assert.equal(direct[0].url,url);assert.equal(direct[0].fullText,undefined);
  const researched=await retrieveResearch({...options,searchQueries:[]},()=>{},{fetchDirect:async()=>direct,collect:async()=>{throw Error('검색은 필요하지 않습니다.');}});
  assert.equal(researched[0].url,url);
});

test('directly read style references retain both opening and ending context',async()=>{
  const url='https://blog.naver.com/sampleblog/123456789';
  const fullText='안녕하세요. 소라게 연구소입니다. '+'중간 내용 '.repeat(700)+'Research. Observe. Improve.';
  const [source]=await fetchExplicitBlogSources({userWritingPrompt:url},()=>{},{fetchCandidate:async candidate=>({...candidate,fullText,excerpt:'짧은 발췌'})});
  assert.match(source.excerpt,/안녕하세요/);assert.match(source.excerpt,/Research\. Observe\. Improve\./);
  assert.ok(source.excerpt.length<=3000);
});

test('site-restricted blog queries widen to the same topic when they yield no usable candidates',async()=>{
  const queries=[],logs=[],url='https://blog.naver.com/example/123456789';
  const options={searchChannel:'blog',topic:'소라게 온도조절 장치',keyword:'소라게 온도조절 장치 사육장',searchQueries:['site:blog.naver.com/sampleblog 소라게 온도조절 장치','site:blog.naver.com/sampleblog 사육장 온도']};
  const results=await collectSearchResults(options,message=>logs.push(message),{
    searchProvider:async(provider,_settings,_suffix,query)=>{queries.push({provider,query});return query.includes('site:')?[]:[{provider,title:'소라게 사육장 온도조절 장치 기록',url}];},
    fetchCandidate:async candidate=>({...candidate,fullText:'소라게 사육장 온도조절 장치 사용 기록 '.repeat(30),excerpt:'소라게 사육장 온도조절 장치 사용 기록 '.repeat(20)})
  });
  assert.ok(queries.some(q=>q.query==='소라게 온도조절 장치'));
  assert.ok(logs.some(message=>message.includes('주소 제한을 뺀 주제 검색')));
  assert.ok(results.some(result=>result.url===url));
});

test('Naver web search ignores ad trackers and generic download/navigation links',()=>{
  const html=[
    '<a href="https://ader.naver.com/v1/advert">소라게 사육장 온도조절기</a>',
    '<a href="https://cr3.shopping.naver.com/v2/bridge/searchGate?query=%EC%86%8C%EB%9D%BC%EA%B2%8C">소라게 온도조절기 상품</a>',
    '<a href="https://www.assembly.go.kr/portal/conts/contsFileDown.do?fileName=unrelated">다운로드</a>',
    '<a href="https://www.korean.go.kr/common/download.do?id=3">PDF 새 창 열림</a>',
    '<a href="https://blog.naver.com/example/123456789">3일 전 새 창 열림</a>',
    '<a href="https://blog.naver.com/example/987654321">21시간 전 새 창 열림</a>',
    '<a href="https://blog.naver.com/example/123456789">육지소라게 사육장 온도 관리 기록 새 창 열림</a>'
  ].join('');
  assert.deepEqual(_private.parseLinks(html,'naver','web').map(item=>item.title),['육지소라게 사육장 온도 관리 기록 새 창 열림']);
});

test('Google JavaScript gate is reported as an unreadable search response',async()=>{
  await assert.rejects(_private.providerSearch('google',{searchChannel:'web'},'','소라게 온도',async()=>'<html><head><title>Google Search</title></head><a href="/httpservice/retry/enablejs">Enable JavaScript</a></html>'),/JavaScript 확인 페이지/);
});

test('attached photos reach the research and writer agents for visible-detail checks',()=>{
  const options={referenceImages:[{path:'C:\\photos\\device.jpg'}],maxBodyImages:0};
  assert.deepEqual(referenceImageArgs('research',options),['--image','C:\\photos\\device.jpg']);
  assert.deepEqual(referenceImageArgs('writer',options),['--image','C:\\photos\\device.jpg']);
  assert.deepEqual(referenceImageArgs('image',options),[]);
});

test('unrelated readable Naver pages do not prevent a relevant Google fallback',async()=>{
  const requests=[],logs=[];
  const results=await collectSearchResults({searchChannel:'web',topic:'육지소라게 사육장 온도',keyword:'소라게 키우기, 온도 조절 방법',searchQueries:['육지소라게 사육장 온도 조절 방법']},message=>logs.push(message),{
    searchProvider:async provider=>{
      requests.push(provider);
      return provider==='naver'
        ?[{provider,title:'국회 개인정보처리방침',url:'https://www.assembly.go.kr/privacy/details'},
          {provider,title:'국어 기초 어휘 연구',url:'https://www.korean.go.kr/research/vocabulary'}]
        :[{provider,title:'육지소라게 사육장 온도 관리 방법',url:'https://example.org/hermit-crab-temperature'}];
    },
    fetchCandidate:async candidate=>({...candidate,fullText:candidate.title.repeat(30),excerpt:candidate.title.repeat(25)})
  });
  assert.deepEqual(requests,['naver','google']);
  assert.deepEqual(results.map(item=>item.url),['https://example.org/hermit-crab-temperature']);
  assert.ok(logs.some(message=>message.includes('관련 원문이 부족해')));
});

test('discovery combines the title subject and device before narrower model queries',async()=>{
  const queries=[];
  const topic='소라게 사육장 자동온도조절 장치, 온도 관찰을 어떻게 시작할까';
  assert.equal(_private.simpleTitleQuery(topic),'소라게 사육장 온도조절기');
  const results=await collectSearchResults({retrievalStage:'discovery',searchChannel:'web',topic,keyword:'소라게, 온도 조절 방법',searchQueries:['육지소라게 사육 온도 관리','사육장 온도조절기 센서 사용법'],maxStageDocuments:6,maxCandidates:6},()=>{}, {
    searchProvider:async(provider,_options,_suffix,query)=>{queries.push(query);return query==='소라게 사육장 온도조절기'?[{provider,title:'소라게 사육장 온도조절기 사용 기록',url:'https://blog.naver.com/example/123456789'}]:[];},
    fetchCandidate:async candidate=>({...candidate,fullText:'소라게 사육장 온도조절기 사용 기록 '.repeat(25),excerpt:'소라게 사육장 온도조절기 사용 기록 '.repeat(25)})
  });
  assert.equal(queries[0],'소라게 사육장 온도조절기');
  assert.ok(results.some(item=>item.title.includes('소라게 사육장 온도조절기')));
});
