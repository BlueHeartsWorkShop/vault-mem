<script setup lang="ts">
import { computed, useId } from "vue";
import { useData, withBase } from "vitepress";

const props = defineProps<{ lang?: "en" | "ko" }>();
const { lang } = useData();
const ko = computed(() => (props.lang ?? lang.value).startsWith("ko"));
const headingId = `${useId()}-cta-heading`;
</script>

<template>
  <section class="vault-home-wrap vault-cta-wrap">
    <div class="vault-cta" :aria-labelledby="headingId">
      <div>
        <h2 :id="headingId">{{ ko ? "다음 세션에서도 결정의 맥락을 이어가세요" : "Keep your decisions within reach" }}</h2>
        <p>{{ ko ? "로컬 볼트를 만들고 평소 쓰는 AI 클라이언트에 연결하세요." : "Create a local vault and connect the AI client you already use." }}</p>
      </div>
      <div class="vault-cta-actions">
        <a class="vault-button vault-button-primary" :href="withBase(ko ? '/ko/getting-started' : '/getting-started')">
          {{ ko ? "30초 만에 시작하기" : "Start in 30 Seconds" }} <span aria-hidden="true">→</span>
        </a>
        <a class="vault-button" href="https://github.com/BlueHeartsWorkShop/vault-mem">
          {{ ko ? "GitHub에서 보기" : "View on GitHub" }}
        </a>
      </div>
    </div>
  </section>
</template>
