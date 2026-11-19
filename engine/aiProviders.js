const roles=['main','research','writer','image'];
function providerFor(options,agent){const role=agent==='humanizer'?'writer':agent==='imageStyle'?'image':agent;return options.agentProviders?.[role] || 'codex';}
function validate(preferences){
  const providers=preferences.agentProviders || {};
  for(const role of roles)if(providers[role]!==undefined && !['codex','gemini'].includes(providers[role]))throw Error('역할별 CLI는 Codex 또는 Gemini를 선택하세요.');
  if(providers.image==='gemini')throw Error('현재 이미지 생성은 Codex CLI만 지원합니다. Gemini로 글을 쓰면서 이미지 생성을 끌 수 있습니다.');
  if(preferences.geminiModel && !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,150}$/.test(preferences.geminiModel))throw Error('Gemini 모델 이름을 확인하세요.');
  return preferences;
}
module.exports={roles,providerFor,validate};
