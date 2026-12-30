import { defineComponent, h } from "vue";
import { useData, type Theme } from "vitepress";
import DefaultTheme from "vitepress/theme";
import HomeMetrics from "./HomeMetrics.vue";
import HomeShowcase from "./HomeShowcase.vue";
import HomeCta from "./HomeCta.vue";
import MermaidLightbox from "./MermaidLightbox.vue";
import "./custom.css";

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component("HomeMetrics", HomeMetrics);
    app.component("HomeShowcase", HomeShowcase);
    app.component("HomeCta", HomeCta);
  },
  Layout: defineComponent({
    setup() {
      const { frontmatter } = useData();
      return () => h(DefaultTheme.Layout, null, {
        "home-hero-after": () => frontmatter.value.hasHomeMetrics ? null : h(HomeMetrics),
        "home-features-before": () => frontmatter.value.hasHomeShowcase ? null : h(HomeShowcase),
        "layout-bottom": () => h(MermaidLightbox),
      });
    },
  }),
} satisfies Theme;
