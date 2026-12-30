import { defineConfig, type DefaultTheme, type HeadConfig } from "vitepress";
import { withMermaid } from "vitepress-plugin-mermaid";

const base = "/vault-mem/";
const site = `https://blueheartsworkshop.github.io${base}`;
const repo = "https://github.com/BlueHeartsWorkShop/vault-mem";
const ogImage = `${site}og-image.png`;
const description =
  "Local-first LLM wiki & hybrid memory library: Markdown vault, SQLite FTS5/vector hybrid search, MCP server, and live monitor.";
const descriptionKo =
  "로컬 우선 LLM 위키 및 하이브리드 메모리 라이브러리: Markdown 볼트, SQLite FTS5/벡터 하이브리드 검색, MCP 서버, 실시간 모니터.";

type MarkdownIt = Parameters<NonNullable<NonNullable<Parameters<typeof defineConfig>[0]["markdown"]>["config"]>>[0];

function bilingualLinks(md: MarkdownIt): void {
  md.core.ruler.after("inline", "bilingual-links", (state) => {
    for (const block of state.tokens) {
      for (const token of block.children ?? []) {
        if (token.type !== "link_open") continue;
        const href = token.attrGet("href") ?? "";
        if (href.startsWith("../")) {
          token.attrSet("href", `${repo}/blob/main/${href.slice(3)}`);
          continue;
        }
        const match = /^(?:\.\/)?([\w-]+)(\.ko)?\.md(#.*)?$/.exec(href);
        if (!match) continue;
        const [, page, korean, hash = ""] = match;
        const path = page === "index" ? "" : page;
        token.attrSet("href", `${korean ? "/ko/" : "/"}${path}${hash}`);
      }
    }
  });
}

function sidebar(
  prefix: string,
  groups: {
    intro: [string, string, string];
    core: [string, string, string];
    ops: [string, string, string, string, string];
  },
): DefaultTheme.SidebarItem[] {
  return [
    {
      text: groups.intro[0],
      items: [
        { text: groups.intro[1], link: `${prefix}/getting-started` },
        { text: groups.intro[2], link: `${prefix}/comparison` },
      ],
    },
    {
      text: groups.core[0],
      items: [
        { text: groups.core[1], link: `${prefix}/architecture` },
        { text: groups.core[2], link: `${prefix}/configuration` },
      ],
    },
    {
      text: groups.ops[0],
      items: [
        { text: groups.ops[1], link: `${prefix}/cli-and-mcp` },
        { text: groups.ops[2], link: `${prefix}/monitor` },
        { text: groups.ops[3], link: `${prefix}/troubleshooting` },
        { text: groups.ops[4], link: `${prefix}/releasing` },
      ],
    },
  ];
}

function toRoute(relativePath: string): string {
  return relativePath.replace(/(^|\/)index\.md$/, "$1").replace(/\.md$/, "");
}

export default withMermaid(defineConfig({
  base,
  cleanUrls: true,
  lastUpdated: true,
  title: "vault-mem",
  sitemap: { hostname: site },
  rewrites: { ":page.ko.md": "ko/:page.md" },
  markdown: { config: bilingualLinks },
  mermaid: {},
  mermaidPlugin: { class: "vp-mermaid" },
  head: [
    [
      "link",
      {
        rel: "icon",
        type: "image/svg+xml",
        href: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%230f172a'/%3E%3Cpath d='M16 24.5l-1.45-1.32C9.4 18.36 6 15.28 6 11.5 6 8.42 8.42 6 11.5 6c1.74 0 3.41.81 4.5 2.09C17.09 6.81 18.76 6 20.5 6 23.58 6 26 8.42 26 11.5c0 3.78-3.4 6.86-8.55 11.68L16 24.5z' fill='%2338bdf8'/%3E%3C/svg%3E",
      },
    ],
    ["meta", { property: "og:image", content: ogImage }],
    ["meta", { property: "og:image:width", content: "1200" }],
    ["meta", { property: "og:image:height", content: "630" }],
    ["meta", { name: "twitter:card", content: "summary_large_image" }],
    ["meta", { name: "twitter:image", content: ogImage }],
  ],

  transformHead({ pageData }) {
    if (pageData.isNotFound) return [];
    const path = pageData.relativePath;
    const isKorean = path.startsWith("ko/");
    const english = isKorean ? path.slice(3) : path;
    const url = site + toRoute(path);
    const englishUrl = site + toRoute(english);
    const title = pageData.title || "vault-mem";
    const summary = pageData.description || (isKorean ? descriptionKo : description);
    const head: HeadConfig[] = [
      ["link", { rel: "canonical", href: url }],
      ["link", { rel: "alternate", hreflang: "en", href: englishUrl }],
      ["link", { rel: "alternate", hreflang: "ko", href: `${site}ko/${toRoute(english)}` }],
      ["link", { rel: "alternate", hreflang: "x-default", href: englishUrl }],
      ["meta", { property: "og:type", content: "website" }],
      ["meta", { property: "og:title", content: title }],
      ["meta", { property: "og:description", content: summary }],
      ["meta", { property: "og:url", content: url }],
      ["meta", { property: "og:locale", content: isKorean ? "ko_KR" : "en_US" }],
    ];
    return head;
  },

  themeConfig: {
    outline: { level: [2, 3] },
    socialLinks: [{ icon: "github", link: repo }],
    search: { provider: "local" },
  },

  locales: {
    root: {
      label: "English",
      lang: "en",
      description,
      themeConfig: {
        nav: [
          { text: "Getting Started", link: "/getting-started" },
          { text: "Architecture", link: "/architecture" },
          { text: "Configuration", link: "/configuration" },
          { text: "CLI & MCP", link: "/cli-and-mcp" },
          { text: "Monitor", link: "/monitor" },
          { text: "Troubleshooting", link: "/troubleshooting" },
          { text: "Engineering Note", link: "https://blueheartsworkshop.github.io/notes/vault-mem-local-first.html" },
        ],
        sidebar: sidebar("", {
          intro: ["Introduction", "Getting Started", "Why Local-First & Comparison"],
          core: ["Core Concepts", "Architecture", "Configuration"],
          ops: ["Reference & Operations", "CLI & MCP", "Monitor & Plugins", "Troubleshooting & Operations", "Releasing"],
        }),
      },
    },
    ko: {
      label: "한국어",
      lang: "ko",
      description: descriptionKo,
      themeConfig: {
        outline: { level: [2, 3], label: "이 페이지 목차" },
        nav: [
          { text: "시작하기", link: "/ko/getting-started" },
          { text: "아키텍처", link: "/ko/architecture" },
          { text: "설정", link: "/ko/configuration" },
          { text: "CLI · MCP", link: "/ko/cli-and-mcp" },
          { text: "모니터", link: "/ko/monitor" },
          { text: "트러블슈팅", link: "/ko/troubleshooting" },
          { text: "엔지니어링 노트", link: "https://blueheartsworkshop.github.io/notes/vault-mem-local-first.html" },
        ],
        sidebar: sidebar("/ko", {
          intro: ["소개", "시작하기", "로컬 우선 비교 · 선택 가이드"],
          core: ["핵심 아키텍처", "아키텍처", "설정 가이드"],
          ops: ["레퍼런스 · 운영", "CLI · MCP", "모니터 · 플러그인", "트러블슈팅 · 운영", "릴리스"],
        }),
      },
    },
  },
}));
