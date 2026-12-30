<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useData } from "vitepress";

const MIN_SCALE = 0.5;
const MAX_SCALE = 4;
const STEP = 0.25;
const DIAGRAM = ".mermaid, .vp-mermaid";
const IMAGE = 'img[src*="/images/monitor-"], img.vp-zoomable';
const TRIGGERS = `${DIAGRAM}, ${IMAGE}`;
const { lang } = useData();
const labels = computed(() => lang.value.startsWith("ko") ? {
  dialog: "확대 보기",
  hint: "스크롤로 확대·축소 · 드래그로 이동 · 더블 클릭으로 전환",
  out: "축소",
  in: "확대",
  reset: "확대 초기화",
  resetShort: "초기화",
  close: "닫기",
  diagram: "다이어그램 확대",
  image: "이미지 확대",
} : {
  dialog: "Zoom viewer",
  hint: "Scroll to zoom · Drag to pan · Double-click to toggle",
  out: "Zoom out",
  in: "Zoom in",
  reset: "Reset zoom",
  resetShort: "Reset",
  close: "Close",
  diagram: "Enlarge diagram",
  image: "Enlarge image",
});

const dialogRef = ref<HTMLDialogElement | null>(null);
const canvasRef = ref<HTMLDivElement | null>(null);
const stageRef = ref<HTMLDivElement | null>(null);
const scale = ref(1);
const translateX = ref(0);
const translateY = ref(0);
const isDragging = ref(false);

let dragStartX = 0;
let dragStartY = 0;
let originX = 0;
let originY = 0;
let activePointerId: number | null = null;
let opener: HTMLElement | null = null;
let observer: MutationObserver | undefined;
let setupFrame: number | undefined;

function clampScale(next: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(next * 100) / 100));
}

function resetView(): void {
  scale.value = 1;
  translateX.value = 0;
  translateY.value = 0;
}

function zoomIn(): void {
  scale.value = clampScale(scale.value + STEP);
}

function zoomOut(): void {
  scale.value = clampScale(scale.value - STEP);
}

function closeModal(): void {
  dialogRef.value?.close();
}

function handleDialogClose(): void {
  if (dialogRef.value?.open) return;
  resetView();
  isDragging.value = false;
  activePointerId = null;
  stageRef.value?.replaceChildren();
  if (opener?.isConnected) opener.focus({ preventScroll: true });
  opener = null;
}

function showMedia(media: Element, width: number, height: number, trigger: HTMLElement): void {
  const dialog = dialogRef.value;
  const stage = stageRef.value;
  if (!dialog || !stage || dialog.open) return;

  opener = trigger;
  isDragging.value = false;
  activePointerId = null;
  stage.replaceChildren(media);
  resetView();
  dialog.showModal();

  const canvas = canvasRef.value;
  if (canvas && width > 0 && height > 0) {
    const fit = Math.min((canvas.clientWidth - 48) / width, (canvas.clientHeight - 48) / height, 2.2);
    if (fit > 0 && (media instanceof SVGElement || media instanceof HTMLElement)) {
      media.style.width = `${Math.round(width * fit)}px`;
      media.style.height = `${Math.round(height * fit)}px`;
    }
  }
}

function openWithSvg(sourceSvg: SVGSVGElement, trigger: HTMLElement): void {
  const clone = sourceSvg.cloneNode(true) as SVGSVGElement;
  clone.removeAttribute("aria-hidden");
  if (!clone.hasAttribute("aria-label") && !clone.hasAttribute("aria-labelledby") && !clone.querySelector("title")) {
    clone.setAttribute("aria-label", trigger.getAttribute("aria-label") ?? labels.value.diagram);
  }
  const rect = sourceSvg.getBoundingClientRect();
  let vbW = rect.width;
  let vbH = rect.height;
  const existingVb = clone.getAttribute("viewBox");
  if (existingVb) {
    const parts = existingVb.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
      vbW = parts[2];
      vbH = parts[3];
    }
  } else if (vbW > 0 && vbH > 0) {
    clone.setAttribute("viewBox", `0 0 ${vbW} ${vbH}`);
  }
  clone.removeAttribute("width");
  clone.removeAttribute("height");
  clone.style.maxWidth = "none";
  clone.style.maxHeight = "none";
  clone.style.width = "100%";
  clone.style.height = "auto";
  showMedia(clone, vbW, vbH, trigger);
}

function setUpTriggers(refreshLabels = false): void {
  document.querySelectorAll<HTMLElement>(`#VPContent :is(${TRIGGERS})`).forEach((trigger) => {
    if ((!refreshLabels && trigger.dataset.lbReady === "1") || trigger.closest("a, button")) return;
    const image = trigger instanceof HTMLImageElement;
    const diagram = image ? null : trigger.querySelector("svg, img");
    if (!image && !diagram) return;
    const action = image ? labels.value.image : labels.value.diagram;
    let description = image ? trigger.alt : "";
    if (diagram instanceof SVGSVGElement) {
      const labelledBy = diagram.getAttribute("aria-labelledby")?.trim().split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent?.trim())
        .filter(Boolean).join(" ");
      description = labelledBy || diagram.getAttribute("aria-label")?.trim() || diagram.querySelector("title")?.textContent?.trim() || "";
      if (!description) {
        const labelsFound = Array.from(diagram.querySelectorAll(".nodeLabel, .edgeLabel, text"))
          .map((label) => label.textContent?.trim())
          .filter(Boolean);
        description = [...new Set(labelsFound)].join(" · ");
      }
      diagram.setAttribute("aria-hidden", "true");
    }
    trigger.tabIndex = 0;
    trigger.setAttribute("role", "button");
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.setAttribute("aria-label", description ? `${action}: ${description}` : action);
    trigger.dataset.lbReady = "1";
  });
}

function openImage(source: HTMLImageElement, trigger: HTMLElement): void {
  const image = new Image();
  image.alt = source.alt;
  image.src = source.currentSrc || source.src;
  showMedia(image, source.naturalWidth || source.width, source.naturalHeight || source.height, trigger);
}

function handleDocumentClick(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof Element) || target.closest("dialog.mermaid-lightbox")) return;
  const monitor = target.closest<HTMLButtonElement>("button.vault-monitor-frame");
  const image = monitor?.querySelector("img") ?? target.closest<HTMLImageElement>(IMAGE);
  if (image && (monitor || !target.closest("a, button"))) {
    event.preventDefault();
    openImage(image, monitor ?? image);
    return;
  }
  if (target.closest("a, button")) return;

  const container = target.closest<HTMLElement>(DIAGRAM);
  const media = container?.querySelector("svg, img");
  if (!container || !media) return;
  event.preventDefault();
  if (media instanceof HTMLImageElement) openImage(media, container);
  else if (media instanceof SVGSVGElement) openWithSvg(media, container);
}

function handleKeyDown(event: KeyboardEvent): void {
  if (!dialogRef.value?.open) {
    const trigger = event.target;
    if (trigger instanceof HTMLElement && trigger.matches(TRIGGERS) && trigger.getAttribute("role") === "button"
      && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      trigger.click();
    }
    return;
  }
  if (event.key === "+" || event.key === "=") {
    event.preventDefault();
    zoomIn();
  } else if (event.key === "-") {
    event.preventDefault();
    zoomOut();
  } else if (event.key === "0") {
    event.preventDefault();
    resetView();
  }
}

function handleWheel(event: WheelEvent): void {
  event.preventDefault();
  const factor = event.deltaY < 0 ? 1.12 : 0.89;
  scale.value = clampScale(scale.value * factor);
}

function handleDoubleClick(): void {
  if (scale.value === 1) {
    scale.value = 1.75;
  } else {
    resetView();
  }
}

function handlePointerDown(event: PointerEvent): void {
  if (event.button !== 0) return;
  const el = event.currentTarget as HTMLElement | null;
  if (!el) return;
  activePointerId = event.pointerId;
  isDragging.value = true;
  dragStartX = event.clientX;
  dragStartY = event.clientY;
  originX = translateX.value;
  originY = translateY.value;
  el.setPointerCapture(event.pointerId);
}

function handlePointerMove(event: PointerEvent): void {
  if (!isDragging.value || event.pointerId !== activePointerId) return;
  translateX.value = originX + (event.clientX - dragStartX);
  translateY.value = originY + (event.clientY - dragStartY);
}

function handlePointerUp(event: PointerEvent): void {
  if (event.pointerId !== activePointerId) return;
  isDragging.value = false;
  activePointerId = null;
}

// Fallback light-dismiss for browsers without native <dialog closedby="any"> (e.g. Safari)
function handleDialogClick(event: MouseEvent): void {
  const dialog = dialogRef.value;
  if (!dialog || "closedBy" in HTMLDialogElement.prototype) return;
  if (event.target !== dialog) return;
  const rect = dialog.getBoundingClientRect();
  const inside =
    rect.top <= event.clientY &&
    event.clientY <= rect.top + rect.height &&
    rect.left <= event.clientX &&
    event.clientX <= rect.left + rect.width;
  if (!inside) {
    dialog.close();
  }
}

onMounted(() => {
  document.addEventListener("click", handleDocumentClick);
  window.addEventListener("keydown", handleKeyDown);
  setUpTriggers();
  observer = new MutationObserver(() => {
    if (setupFrame !== undefined) return;
    setupFrame = requestAnimationFrame(() => {
      setupFrame = undefined;
      setUpTriggers();
    });
  });
  observer.observe(document.querySelector("#VPContent") ?? document.body, { childList: true, subtree: true });
});

watch(lang, () => setUpTriggers(true), { flush: "post" });

onUnmounted(() => {
  document.removeEventListener("click", handleDocumentClick);
  window.removeEventListener("keydown", handleKeyDown);
  observer?.disconnect();
  if (setupFrame !== undefined) cancelAnimationFrame(setupFrame);
});
</script>

<template>
  <dialog
    ref="dialogRef"
    class="mermaid-lightbox"
    closedby="any"
    :aria-label="labels.dialog"
    @close="handleDialogClose"
    @click="handleDialogClick"
  >
    <header class="mermaid-lightbox__toolbar">
      <span class="mermaid-lightbox__hint">{{ labels.hint }}</span>
      <div class="mermaid-lightbox__controls">
        <button
          type="button"
          class="mermaid-lightbox__btn"
          :aria-label="labels.out"
          :title="`${labels.out} (-)`"
          @click="zoomOut"
        >
          −
        </button>
        <span class="mermaid-lightbox__zoom" role="status" aria-live="polite">{{ Math.round(scale * 100) }}%</span>
        <button
          type="button"
          class="mermaid-lightbox__btn"
          :aria-label="labels.in"
          :title="`${labels.in} (+)`"
          @click="zoomIn"
        >
          +
        </button>
        <button
          type="button"
          class="mermaid-lightbox__btn mermaid-lightbox__btn--text"
          :aria-label="labels.reset"
          :title="`${labels.reset} (0)`"
          @click="resetView"
        >
          {{ labels.resetShort }}
        </button>
        <button
          type="button"
          class="mermaid-lightbox__btn mermaid-lightbox__btn--close"
          :aria-label="labels.close"
          :title="`${labels.close} (Esc)`"
          autofocus
          @click="closeModal"
        >
          ✕
        </button>
      </div>
    </header>
    <div
      ref="canvasRef"
      class="mermaid-lightbox__canvas"
      :class="{ 'is-dragging': isDragging }"
      @wheel="handleWheel"
      @dblclick="handleDoubleClick"
      @pointerdown="handlePointerDown"
      @pointermove="handlePointerMove"
      @pointerup="handlePointerUp"
      @pointercancel="handlePointerUp"
    >
      <div
        ref="stageRef"
        class="mermaid-lightbox__stage"
        :style="{ transform: `translate(${translateX}px, ${translateY}px) scale(${scale})` }"
      />
    </div>
  </dialog>
</template>
