import { h } from "vue";
import DefaultTheme from "vitepress/theme";
import MermaidLightbox from "./MermaidLightbox.vue";
import "./custom.css";

export default {
  extends: DefaultTheme,
  Layout() {
    return h(DefaultTheme.Layout, null, {
      "layout-bottom": () => h(MermaidLightbox),
    });
  },
};
