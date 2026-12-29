---
layout: home

hero:
  name: vault-mem
  text: 로컬 우선 LLM 위키 · 하이브리드 메모리
  tagline: 순수 Markdown 볼트 + SQLite FTS5/벡터 하이브리드 검색 + MCP 서버 + 실시간 모니터. 클라우드 전송 없이 AI가 어제의 결정을 정확히 기억합니다.
  actions:
    - theme: brand
      text: 시작하기
      link: /ko/getting-started
    - theme: alt
      text: 아키텍처
      link: /ko/architecture
    - theme: alt
      text: 엔지니어링 노트
      link: https://blueheartsworkshop.github.io/notes/vault-mem-local-first.html

features:
  - title: 다중 엔드포인트 LLM 폴백
    details: 여러 기기의 OpenAI 호환 및 Ollama 엔드포인트에 우선순위를 지정하고, 모니터에서 후보별 상태를 확인할 수 있습니다.
    link: /ko/configuration
  - title: 바운디드 툴-루프 에이전트 컴파일
    details: 외부 의존성 없는 선택형 에이전트 모드(compile --agent, compileMaxSteps 1..6)로 읽기 전용 search_wiki·마스킹된 read_page 도구를 안전하게 호출하고 마지막 단계에서 JSON으로 수렴합니다.
    link: /ko/architecture
  - title: 선언형 YAML 설정
    details: config.yaml을 기본으로 사용하며 config.yml과 config.json을 차례로 찾습니다. vault-mem.yaml에서 볼트별 허용 항목을 안전하게 재정의할 수 있고, JSON Schema와 vault-mem config 명령을 제공합니다.
    link: /ko/configuration
  - title: 순수 Markdown 단일 진실 원천
    details: 모든 노트는 YAML 프론트매터를 갖춘 표준 Obsidian 호환 Markdown 파일로 저장되어 특정 벤더에 종속되지 않습니다.
  - title: SQLite FTS5 + 벡터 하이브리드 검색
    details: BM25 키워드 검색과 로컬 벡터 임베딩을 결합하고, RRF 융합 및 대체된(superseded) 결정 감점 랭킹을 제공합니다.
  - title: MCP 서버 & CLI 기본 내장
    details: Claude, Antigravity, Cursor, Codex에서 바로 쓸 수 있는 vault_search, vault_note, vault_index MCP 도구를 제공합니다.
  - title: 실시간 모니터 UI
    details: "@blueheartsworkshop/vault-mem-monitor로 인덱스 최신성, 청크 분포, 검색 지연 시간, 대체된 결정을 한눈에 점검합니다."
---
