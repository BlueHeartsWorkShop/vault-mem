<script setup lang="ts">
import { computed } from "vue";
import { useData } from "vitepress";

const props = defineProps<{ lang?: "en" | "ko" }>();
const { lang } = useData();
const ko = computed(() => (props.lang ?? lang.value).startsWith("ko"));

const icons = [
  "M3 10V5l9-3 9 3v5c0 5-3.5 9-9 12-5.5-3-9-7-9-12Z M9 12l2 2 4-4",
  "M4 6c0-2 3.6-3 8-3s8 1 8 3-3.6 3-8 3-8-1-8-3Z M4 6v12c0 2 3.6 3 8 3s8-1 8-3V6 M4 12c0 2 3.6 3 8 3s8-1 8-3",
  "M12 2v4 M12 18v4 M2 12h4 M18 12h4 M8 6h8l2 2v8l-2 2H8l-2-2V8Z M10 10h4v4h-4Z",
  "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M6 9l3 3-3 3 M12 15h5",
];
const metrics = computed(() => ko.value ? [
  ["MIT · 영구 무료", "오픈소스, 계정·API 키 없이 바로 시작"],
  ["100% 로컬 우선", "텔레메트리 없음 — 기본 설정으로 노트가 외부로 전송되지 않음"],
  ["5개 AI 클라이언트", "Claude Code, Antigravity, Cursor, Codex, Orca가 하나의 볼트를 공유"],
  ["Node 22.13+ · Rust", "풀 기능 Node CLI + 빠른 네이티브 Rust 코어(search · toc · note)"],
] : [
  ["MIT · $0 Forever", "Open source, no account or API key required"],
  ["100% Local", "Zero telemetry — your Markdown never leaves your machine by default"],
  ["5 AI Clients", "Claude Code, Antigravity, Cursor, Codex, and Orca share one vault"],
  ["Node 22.13+ & Rust", "Full Node CLI + fast native Rust binary for core search, toc, and note"],
]);
</script>

<template>
  <section class="vault-home-wrap" :aria-label="ko ? 'vault-mem 주요 기능' : 'vault-mem at a glance'">
    <ul class="vault-metrics">
      <li v-for="([title, detail], index) in metrics" :key="title">
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">
          <path :d="icons[index]" />
        </svg>
        <div>
          <strong>{{ title }}</strong>
          <span>{{ detail }}</span>
        </div>
      </li>
    </ul>
  </section>
</template>
