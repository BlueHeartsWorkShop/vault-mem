<script setup lang="ts">
import { computed, ref, useId } from "vue";
import { useData, withBase } from "vitepress";

const props = defineProps<{ lang?: "en" | "ko" }>();
const { lang } = useData();
const ko = computed(() => (props.lang ?? lang.value).startsWith("ko"));
const copy = computed(() => ko.value ? {
  title: "내 볼트에서 할 수 있는 일",
  intro: "설치부터 하이브리드 검색, MCP·CLI 패리티, 실시간 모니터까지 직접 살펴보세요.",
  tabs: ["빠른 시작", "하이브리드 검색", "MCP · CLI 대응", "실시간 모니터"],
  tabList: "제품 쇼케이스 탭",
  install: "설치 방법",
  rustMethod: "Rust 바이너리",
  copy: "복사",
  copied: "명령어를 복사했습니다.",
  copyError: "복사할 수 없습니다. 명령어를 선택해 직접 복사하세요.",
  setup: "텔레메트리 없음. --dry-run으로 MCP 등록·스케줄러·로컬 세션 동기화 대상을 먼저 확인하세요.",
  rust: "GitHub 릴리스에서 바이너리를 받은 뒤 Node CLI로 만든 볼트와 인덱스를 사용하세요.",
  guide: "제외 옵션 · 제거 가이드",
  releases: "Rust 바이너리 받기",
  sample: "예시 출력",
  fusion: "BM25 + 벡터 · RRF 결합",
  demoted: "이전(대체된) 결정 가중치 하향 · ×0.35",
  parity: "검색, 목차 조회, 노트 저장에 대응하는 명령을 MCP, Node, Rust에서 사용할 수 있습니다.",
  ranking: "Node와 Rust의 토큰화 차이로 검색 순위는 달라질 수 있습니다.",
  screens: ["개요", "검색", "탐색기", "리뷰"],
  preview: "Vault Mem Console 화면 선택",
  expand: "스크린샷 확대",
  monitor: "모니터 가이드",
} : {
  title: "Explore vault-mem",
  intro: "Set up a vault, recall a decision, and inspect your index.",
  tabs: ["Quickstart", "Hybrid Search", "MCP & CLI Parity", "Live Monitor"],
  tabList: "Product showcase tabs",
  install: "Installation method",
  rustMethod: "Rust Binary",
  copy: "Copy",
  copied: "Commands copied.",
  copyError: "Copy failed. Select the commands to copy them manually.",
  setup: "Zero telemetry. Run --dry-run to preview edits before install registers MCP clients, a scheduler, or reads local AI sessions.",
  rust: "Download the binary from GitHub Releases, then point it at a vault and index created by the Node CLI.",
  guide: "Opt-out flags & clean uninstall",
  releases: "Download the Rust binary",
  sample: "Sample output",
  fusion: "BM25 + vector · RRF fusion",
  demoted: "Superseded result demoted · ×0.35",
  parity: "Search, list vault contents, and save a note through MCP or either CLI.",
  ranking: "Node and Rust use different tokenizers, so ranking order may differ slightly.",
  screens: ["Overview", "Search", "Explorer", "Reviews"],
  preview: "Vault Mem Console screens",
  expand: "Enlarge screenshot",
  monitor: "Monitor guide",
});

const id = useId();
const active = ref(0);
const tabs = ref<HTMLButtonElement[]>([]);
const install = ref(0);
const screen = ref(0);
const feedback = ref("");
let copyRequest = 0;

const methods = computed(() => ["npm", "npx", copy.value.rustMethod]);
const commands = [
  "npm install -g @blueheartsworkshop/vault-mem\nvault-mem install --dry-run\nvault-mem install",
  "npx @blueheartsworkshop/vault-mem install --dry-run\nnpx @blueheartsworkshop/vault-mem install",
  [
    "# vault-mem init --vault ~/vault && vault-mem index --vault ~/vault",
    'VAULT_MEM_VAULT=~/vault vault-mem-mcp search "SQLite hybrid" --k 5',
    "VAULT_MEM_VAULT=~/vault vault-mem-mcp toc --filter search",
    'VAULT_MEM_VAULT=~/vault vault-mem-mcp note "Enable WAL" --content "Keep readers concurrent."',
  ].join("\n"),
];
const screens = ["overview", "search", "explorer", "reviews"];
const results = [
  { rel: "wiki/search/hybrid.md", title: "Hybrid search", heading: "RRF", text: "Fuse keyword and vector ranks.", score: 1 / 61 + 1 / 62, status: "active", supersededBy: "" },
  { rel: "wiki/search/index.md", title: "SQLite index", heading: "FTS5", text: "Index Markdown chunks with FTS5.", score: 1 / 62 + 1 / 63, status: "active", supersededBy: "" },
  { rel: "wiki/search/keyword-only.md", title: "Keyword-only retrieval", heading: "Decision", text: "Use BM25 for retrieval.", score: 0.35 * (1 / 63 + 1 / 61), status: "superseded", supersededBy: "wiki/search/hybrid.md" },
];
const response = JSON.stringify({
  mode: "hybrid",
  keywordHits: 3,
  bestSimilarity: 0.893,
  weak: false,
  results: results.map((result) => ({ ...result, score: Number(result.score.toFixed(6)) })),
}, null, 2);

const parity = [
  { name: "vault_search", args: { query: "SQLite hybrid", k: 3 }, command: 'search "SQLite hybrid" --k 3' },
  { name: "vault_index", args: { filter: "search" }, command: "toc --filter search" },
  { name: "vault_note", args: { title: "Enable WAL", content: "Keep readers concurrent." }, command: 'note "Enable WAL" --content "Keep readers concurrent."' },
];

function navigate(event: KeyboardEvent, index: number) {
  const last = copy.value.tabs.length - 1;
  switch (event.key) {
    case "ArrowRight": active.value = index === last ? 0 : index + 1; break;
    case "ArrowLeft": active.value = index === 0 ? last : index - 1; break;
    case "Home": active.value = 0; break;
    case "End": active.value = last; break;
    default: return;
  }
  event.preventDefault();
  tabs.value[active.value]?.focus();
}

function selectInstall(index: number) {
  copyRequest++;
  feedback.value = "";
  install.value = index;
}

function openMonitor(event: MouseEvent) {
  const button = event.currentTarget as HTMLButtonElement;
  const image = button.querySelector("img");
  if (!image || event.target === image) return;
  event.stopPropagation();
  image.click();
}

async function copyCommands() {
  const request = ++copyRequest;
  feedback.value = "";
  let copied = false;
  try {
    await navigator.clipboard.writeText(commands[install.value]);
    copied = true;
  } catch {
    // Keep a manual path available when the clipboard is blocked.
    const selection = window.getSelection();
    const code = document.getElementById(`${id}-commands`);
    if (selection && code && request === copyRequest) {
      const range = document.createRange();
      range.selectNodeContents(code);
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }
  if (request === copyRequest) feedback.value = copied ? copy.value.copied : copy.value.copyError;
}
</script>

<template>
  <section class="vault-home-wrap vault-showcase" :aria-labelledby="`${id}-title`">
    <div class="vault-section-heading">
      <h2 :id="`${id}-title`">{{ copy.title }}</h2>
      <p>{{ copy.intro }}</p>
    </div>

    <div class="vault-showcase-frame">
      <div class="vault-showcase-tabs" role="tablist" :aria-label="copy.tabList">
        <button
          v-for="(title, index) in copy.tabs" :id="`${id}-tab-${index}`" :key="index"
          ref="tabs" type="button" role="tab" :aria-selected="active === index"
          :aria-controls="`${id}-panel-${index}`" :tabindex="active === index ? 0 : -1"
          @click="active = index" @keydown="navigate($event, index)"
        >{{ title }}</button>
      </div>

      <div
        v-for="(_, index) in copy.tabs" :id="`${id}-panel-${index}`" :key="index"
        role="tabpanel" :aria-labelledby="`${id}-tab-${index}`"
        :hidden.attr="active === index ? null : 'until-found'"
        :aria-hidden="active === index ? undefined : true" :tabindex="active === index ? 0 : undefined"
        @beforematch="active = index"
      >
        <div v-if="index === 0" class="vault-panel">
          <div class="vault-panel-bar">
            <div class="vault-switcher" role="group" :aria-label="copy.install">
              <button v-for="(method, i) in methods" :key="method" type="button" :aria-pressed="install === i" @click="selectInstall(i)">{{ method }}</button>
            </div>
            <button class="vault-button vault-copy" type="button" @click="copyCommands">
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">
                <rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
              </svg>
              {{ copy.copy }}
            </button>
          </div>
          <pre class="vault-code" tabindex="0"><code :id="`${id}-commands`">{{ commands[install] }}</code></pre>
          <p class="vault-panel-detail">
            {{ copy.setup }} <a :href="withBase(ko ? '/ko/getting-started' : '/getting-started')">{{ copy.guide }} <span aria-hidden="true">→</span></a>
          </p>
          <p v-if="install === 2" class="vault-panel-detail">
            {{ copy.rust }} <a href="https://github.com/BlueHeartsWorkShop/vault-mem/releases">{{ copy.releases }} <span aria-hidden="true">→</span></a>
          </p>
          <p class="vault-copy-status" aria-live="polite">{{ feedback }}</p>
        </div>

        <div v-else-if="index === 1" class="vault-panel">
          <div class="vault-terminal">
            <div class="vault-terminal-bar">
              <span class="vault-terminal-dots" aria-hidden="true"><i></i><i></i><i></i></span>
              <span>{{ copy.sample }}</span>
            </div>
            <pre class="vault-code" tabindex="0"><code><span class="vault-terminal-command"><span aria-hidden="true">$ </span>vault-mem search "SQLite hybrid" --k 3 --json</span>{{ '\n' + response }}</code></pre>
          </div>
          <div class="vault-panel-bar vault-search-meta">
            <span class="vault-tag">{{ copy.fusion }}</span>
            <span class="vault-tag vault-tag-muted">{{ copy.demoted }}</span>
          </div>
        </div>

        <div v-else-if="index === 2" class="vault-panel">
          <p class="vault-panel-detail vault-parity-intro">{{ copy.parity }}</p>
          <div v-for="item in parity" :key="item.name" class="vault-parity">
            <div>
              <h3>MCP · <code>{{ item.name }}</code></h3>
              <pre class="vault-code" tabindex="0"><code>{{ JSON.stringify({ name: item.name, arguments: item.args }, null, 2) }}</code></pre>
            </div>
            <div>
              <h3>Node + Rust CLI</h3>
              <pre class="vault-code" tabindex="0"><code>vault-mem {{ item.command }}
vault-mem-mcp {{ item.command }}</code></pre>
            </div>
          </div>
          <p class="vault-panel-detail">{{ copy.ranking }}</p>
        </div>

        <div v-else class="vault-panel">
          <div class="vault-panel-bar">
            <div class="vault-switcher" role="group" :aria-label="copy.preview">
              <button v-for="(label, i) in copy.screens" :key="label" type="button" :aria-pressed="screen === i" @click="screen = i">{{ label }}</button>
            </div>
            <a class="vault-panel-link" :href="withBase(ko ? '/ko/monitor' : '/monitor')">{{ copy.monitor }} <span aria-hidden="true">→</span></a>
          </div>
          <button class="vault-monitor-frame" type="button" aria-haspopup="dialog" :aria-label="`${copy.expand}: ${copy.screens[screen]}`" @click="openMonitor">
            <img :src="withBase(`/images/monitor-${screens[screen]}.png`)" :alt="`Vault Mem Console · ${copy.screens[screen]}`" class="vp-zoomable" width="1180" height="820" loading="lazy" />
            <span class="vault-monitor-zoom" aria-hidden="true">⤢</span>
          </button>
        </div>
      </div>
    </div>
  </section>
</template>
