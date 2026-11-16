# 재사용 코드와 출처

BlogAutoNext의 확장 UI, 로컬 서비스, Native Messaging 연결, 지속 작업 큐, 설치·패키징은 새 구조로 작성했습니다.

`vendor/blogauto/`와 `extension/automation/`은 BOKSAJANG/naverblog-extention (https://github.com/boksajang/naverblog-extention)의 MIT 코드 및 이 작업공간의 수정본에서 가져온 호환 모듈입니다. 출처와 저작권을 유지하며 일부 연결 코드는 새 엔진에 맞게 수정합니다. 원문 고지는 `licenses/blogauto-MIT.txt`에 있습니다.

한국어 윤문 모듈에는 epoko77-ai/im-not-ai의 MIT 지침을 각색한 내용이 포함됩니다. `vendor/blogauto/packages/blog-humanizer/NOTICE`, 해당 LICENSE, `licenses/humanizer-MIT.txt`를 보존합니다.

배포 스크립트는 실행 시 포함하는 npm 패키지의 LICENSE/NOTICE 및 Node.js 라이선스를 함께 수집합니다. 코드 변경은 원저작권 고지를 대체하지 않습니다. 타사 코드에 독점적 소유권을 주장하지 않습니다.
