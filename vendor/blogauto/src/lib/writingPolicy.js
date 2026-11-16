const narrativeModes=['explain','persona','fiction'];
const evidenceModes=['practical','standard','strict','source'];
function normalizeWritingPolicy(options={}){
  const narrativeMode=narrativeModes.includes(options.narrativeMode)?options.narrativeMode:'explain';
  const evidenceMode=evidenceModes.includes(options.evidenceMode)?options.evidenceMode:options.trustBlogAsSource===true?'source':'standard';
  return {narrativeMode,evidenceMode,trustBlogAsSource:evidenceMode==='source'};
}
function writingPolicyInstruction(options={}){
  const {narrativeMode,evidenceMode}=normalizeWritingPolicy(options);
  const narrative={
    explain:'설명형: 독자의 질문에 직접 답하는 안내문으로 쓴다. 화자·상황의 내용과 말투는 반영하되 요청하지 않은 인물·사건·개인 경험을 만들지 않는다.',
    persona:'역할 화자형: 화자·상황에 지정한 역할의 관점과 말투로 설명한다. 1인칭 관점은 가능하다. 역할만으로 실제 자격·경력·고객 상담·사용 경험이 있었다고 주장하지 않는다. 사용자가 제공한 경험은 사용자 제공 내용으로 취급하고 일반적인 효과의 증거로 확대하지 않는다.',
    fiction:'가상 사례형: 설명을 돕는 인물·장면·대화·감정은 창작할 수 있다. 글의 시작에 가상 사례임을 짧게 한 번 밝히고 이야기 속에서 자연스럽게 설명한다. 가상 화자의 1인칭도 허용한다. 가상 장면 자체를 실제 경험의 근거 부족으로 반려하거나 검색하지 않는다. 사육법·수치·인과관계·효과 등 독자가 현실에 적용할 정보는 별도의 사실 주장으로 검증한다. 가상 인물의 성공담을 제품 효과의 증거로 쓰지 않는다. 실제 인물·업체의 후기나 실재 고객 사례처럼 표현하지 않는다. 이 선택은 가상 장면에 한해 일반적인 경험 창작 금지 지침보다 우선한다.'
  }[narrativeMode];
  const evidence={
    practical:'실용 근거 기준: 제목의 핵심 결론과 구체적 수치·안전·시점 의존 정보에 검증을 집중한다. 기존 근거에서 자연스럽게 이어지는 일반 설명과 명시적인 해석은 허용하며, 설명 문장마다 별도의 원문 문구를 요구하지 않는다. 근거 없는 부가 정보는 빼거나 표현을 좁힌다. 자동 주제에서는 검색을 반복하기 전에 확보한 자료로 답할 수 있는 제목과 범위로 줄인다. 핵심 답 자체를 뒷받침할 수 없을 때만 중단한다. 일상적인 관리·생활 설명은 관련 블로그의 읽을 수 있는 원문도 근거로 사용할 수 있다. 제공 원문이 해당 설명을 직접 뒷받침하고 중요한 충돌이 없다면, 블로그뿐이라는 이유로 공공기관 자료를 추가 요구하지 않는다. 별도의 출처 신뢰 설정이 블로그 사용을 금지한다고 추정하지 않는다. 수치·안전·정책 등 중요한 주장은 실제 근거와 조건을 확인하며 사실이나 효과를 창작하지 않는다.',
    standard:'표준 근거 기준: 핵심 사실과 실제 원문을 연결하고 조건·대상·의미를 보존한다. 직접 관련된 출처 하나도 충분할 수 있다. 부가 정보가 부족하면 제외하며 공식 자료나 여러 출처를 일률적으로 강제하지 않는다.',
    strict:'엄격 근거 기준: 핵심 주장뿐 아니라 독자의 판단에 영향을 주는 구체적 사실·수치·조건·시점을 원문과 대조한다. 정책·안전·제품 사양 등은 해당 주장에 적합한 원자료를 우선한다. 상충하는 자료는 차이를 설명하거나 해당 주장을 제외한다. 추가 검증은 불명확하거나 상충하는 중요한 주장에만 수행하고, 출처 개수나 최신 연도를 기계적으로 강제하지 않는다. 가상 사례형에서도 검증 대상은 현실의 사실 주장이다.',
    source:'원문 중심 근거 기준: 제공된 자료의 관점과 내용을 충실하게 요약·리뷰한다. 독립적인 사실 확인이나 출처 권위 검사를 요청하지 않는다. 원문을 넘어서는 사실·수치·효과는 추가하지 않는다. 가상 장면은 선택한 서술 방식에 따라 허용하되 원문의 실제 사례라고 제시하지 않는다.'
  }[evidenceMode];
  return `선택된 작성 설정: ${narrativeMode} / ${evidenceMode}\n${narrative}\n${evidence}\n조사·작성·윤문·검수 모두 이 설정을 적용한다. 검수는 사실 주장과 서술 장면을 구분하고, 가상 사례형의 명시된 창작 장면에는 출처를 요구하지 않는다.`;
}
module.exports={narrativeModes,evidenceModes,normalizeWritingPolicy,writingPolicyInstruction};
