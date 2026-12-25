const test=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');const path=require('node:path');
test('reopening restores saved Gemini providers and reasoning regardless of verification order',()=>{
  const source=fs.readFileSync(path.join(__dirname,'../extension/app.js'),'utf8');
  const functions=source.slice(source.indexOf('const verifiedProviders='),source.indexOf('function loadAISettings('));
  for(const order of [['codex','gemini'],['gemini','codex']]){
    const elements={};
    const select=options=>({options,value:options[0]?.value || '',disabled:false,addEventListener(){},querySelector(){return {hidden:false};}});
    elements['agent-levels']={set innerHTML(html){for(const match of html.matchAll(/<select id="(provider|agent)-(main|research|writer|image)"[^>]*>([\s\S]*?)<\/select>/g)){const options=[...match[3].matchAll(/<option value="([^"]*)"[^>]*>/g)].map(m=>({value:m[1]}));elements[`${match[1]}-${match[2]}`]=select(options);}}};
    const state={preferences:{agentProviders:{main:'gemini',research:'codex',writer:'gemini',image:'codex'},agentModels:{main:'low',research:'medium',writer:'xhigh',image:'low'}}};
    const context=vm.createContext({state,$:id=>elements[id],aiRoles:['main','research','writer','image'],aiRoleLabels:[['main','검수'],['research','조사'],['writer','작성'],['image','이미지']],esc:String,option:(v,n)=>`<option value="${v}">${n}</option>`});
    vm.runInContext(functions,context);context.renderAgentLevels(false);
    assert.equal(elements['provider-main'].value,'gemini');assert.equal(elements['agent-research'].value,'medium');
    for(const provider of order)context.setProviderVerified(provider,{status:'connected'});
    assert.equal(elements['provider-main'].value,'gemini');assert.equal(elements['provider-writer'].value,'gemini');assert.equal(elements['provider-research'].value,'codex');assert.equal(elements['agent-research'].value,'medium');assert.equal(elements['agent-image'].value,'low');assert.equal(elements['agent-main'].value,'auto');
  }
});
