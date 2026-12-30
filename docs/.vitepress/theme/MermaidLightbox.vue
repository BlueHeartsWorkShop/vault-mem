<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";

const MIN_SCALE = 0.5;
const MAX_SCALE = 4;
const STEP = 0.25;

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
  resetView();
  isDragging.value = false;
  activePointerId = null;
  stageRef.value?.replaceChildren();
}

function openWithSvg(sourceSvg: SVGSVGElement): void {
  const dialog = dialogRef.value;
  const stage = stageRef.value;
  if (!dialog || !stage) return;

  const clone = sourceSvg.cloneNode(true) as SVGSVGElement;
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

  stage.replaceChildren(clone);
  resetView();

  if (!dialog.open) {
    dialog.showModal();
  }

  const canvas = canvasRef.value;
  if (canvas && vbW > 0 && vbH > 0) {
    const availW = Math.max(320, canvas.clientWidth - 48);
    const availH = Math.max(240, canvas.clientHeight - 48);
    const fit = Math.min(availW / vbW, availH / vbH, 2.2);
    clone.style.width = `${Math.round(vbW * fit)}px`;
    clone.style.height = `${Math.round(vbH * fit)}px`;
  } else {
    clone.style.width = "100%";
    clone.style.height = "auto";
  }
}

function handleDocumentClick(event: MouseEvent): void {
  const target = event.target as HTMLElement | null;
  if (!target || target.closest("dialog.mermaid-lightbox")) return;
  if (target.closest("a, button")) return;

  const container = target.closest(".mermaid, .vp-mermaid");
  if (!container) return;

  const svg = container.querySelector("svg");
  if (!svg) return;

  event.preventDefault();
  openWithSvg(svg);
}

function handleKeyDown(event: KeyboardEvent): void {
  if (!dialogRef.value?.open) return;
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
});

onUnmounted(() => {
  document.removeEventListener("click", handleDocumentClick);
  window.removeEventListener("keydown", handleKeyDown);
});
</script>

<template>
  <dialog
    ref="dialogRef"
    class="mermaid-lightbox"
    closedby="any"
    aria-label="Diagram zoom view"
    @close="handleDialogClose"
    @click="handleDialogClick"
  >
    <header class="mermaid-lightbox__toolbar">
      <span class="mermaid-lightbox__hint">Scroll to zoom · Drag to pan · Double-click to toggle</span>
      <div class="mermaid-lightbox__controls">
        <button
          type="button"
          class="mermaid-lightbox__btn"
          aria-label="Zoom out"
          title="Zoom out (-)"
          @click="zoomOut"
        >
          −
        </button>
        <span class="mermaid-lightbox__zoom">{{ Math.round(scale * 100) }}%</span>
        <button
          type="button"
          class="mermaid-lightbox__btn"
          aria-label="Zoom in"
          title="Zoom in (+)"
          @click="zoomIn"
        >
          +
        </button>
        <button
          type="button"
          class="mermaid-lightbox__btn mermaid-lightbox__btn--text"
          aria-label="Reset zoom"
          title="Reset (0)"
          @click="resetView"
        >
          Reset
        </button>
        <button
          type="button"
          class="mermaid-lightbox__btn mermaid-lightbox__btn--close"
          aria-label="Close diagram viewer"
          title="Close (Esc)"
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
