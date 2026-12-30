import { defineConfig, type DefaultTheme, type HeadConfig } from "vitepress";
import { withMermaid } from "vitepress-plugin-mermaid";

const base = "/vault-mem/";
const site = `https://blueheartsworkshop.github.io${base}`;
const repo = "https://github.com/BlueHeartsWorkShop/vault-mem";
const version = "0.7.0";
const npm = "https://www.npmjs.com/package/@blueheartsworkshop/vault-mem";
const crates = "https://crates.io/crates/vault-mem-cli";
const license = `${repo}/blob/main/LICENSE`;
const editPattern = `${repo}/edit/main/docs/:path`;
const ogImage = `${site}og-image.png`;
const description =
  "Local-first LLM wiki & hybrid memory library: Markdown vault, SQLite FTS5/vector hybrid search, MCP server, and live monitor.";
const descriptionKo =
  "로컬 우선 LLM 위키 및 하이브리드 메모리 라이브러리: Markdown 볼트, SQLite FTS5/벡터 하이브리드 검색, MCP 서버, 실시간 모니터.";
const lastUpdatedFormat = { dateStyle: "medium", timeStyle: "short", forceLocale: true } as const;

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

function releaseNav(ko = false): DefaultTheme.NavItem {
  return {
    text: `v${version}`,
    items: [
      { text: ko ? "GitHub 릴리스" : "GitHub Releases", link: `${repo}/releases` },
      { text: ko ? "변경 내역" : "Changelog", link: `${repo}/blob/main/CHANGELOG${ko ? ".ko" : ""}.md` },
    ],
  };
}

function footer(ko = false): DefaultTheme.Footer {
  const links = [
    ["MIT License", license],
    ["GitHub", repo],
    ["npm", npm],
    ["Crates.io", crates],
    [ko ? "이슈" : "Issues", `${repo}/issues`],
  ];
  return {
    message: `<span class="vault-footer-links">${links.map(([label, href]) => `<a href="${href}">${label}</a>`).join("")}</span>`,
    copyright: ko ? "BlueHeartsWorkShop에서 개발한 오픈 소스 프로젝트" : "An open source project by BlueHeartsWorkShop",
  };
}

export default withMermaid(defineConfig({
  base,
  cleanUrls: true,
  lastUpdated: true,
  title: "vault-mem",
  sitemap: { hostname: site },
  rewrites: { ":page.ko.md": "ko/:page.md" },
  markdown: {
    config(md) {
      bilingualLinks(md);
      md.core.ruler.push("vault-home-sections", (state) => {
        if (!["index.md", "ko/index.md"].includes(state.env.relativePath)) return;
        const hasComponent = (name: string) => state.tokens.some(
          (token) => (token.type === "html_block" || token.type === "html_inline")
            && new RegExp(`^<${name}(?=[\\s/>])`).test(token.content.trimStart()),
        );
        const frontmatter = state.env.frontmatter ??= {};
        frontmatter.hasHomeMetrics = hasComponent("HomeMetrics");
        frontmatter.hasHomeShowcase = hasComponent("HomeShowcase");
        if (hasComponent("HomeCta")) return;
        const token = new state.Token("html_block", "", 0);
        token.content = "<HomeCta />\n";
        state.tokens.push(token);
      });
    },
  },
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
    ["script", { type: "application/ld+json" }, JSON.stringify({
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: "vault-mem",
      softwareVersion: version,
      applicationCategory: "DeveloperApplication",
      license,
      url: site,
      description,
    }).replace(/</g, "\\u003c")],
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
    search: {
      provider: "local",
      options: {
        locales: {
          ko: {
            translations: {
              button: { buttonText: "검색", buttonAriaLabel: "문서 검색" },
              modal: {
                displayDetails: "상세 목록 표시",
                resetButtonTitle: "검색어 지우기",
                backButtonTitle: "검색 닫기",
                noResultsText: "일치하는 결과가 없습니다",
                footer: {
                  selectText: "선택",
                  selectKeyAriaLabel: "엔터",
                  navigateText: "이동",
                  navigateUpKeyAriaLabel: "위 화살표",
                  navigateDownKeyAriaLabel: "아래 화살표",
                  closeText: "닫기",
                  closeKeyAriaLabel: "ESC",
                },
              },
            },
          },
        },
      },
    },
  },

  locales: {
    root: {
      label: "English",
      lang: "en",
      description,
      themeConfig: {
        footer: footer(),
        lastUpdated: { text: "Last updated", formatOptions: lastUpdatedFormat },
        editLink: { pattern: editPattern, text: "Edit this page on GitHub" },
        nav: [
          { text: "Getting Started", link: "/getting-started" },
          { text: "Monitor", link: "/monitor" },
          {
            text: "Reference",
            items: [
              { text: "Architecture", link: "/architecture" },
              { text: "Configuration", link: "/configuration" },
              { text: "CLI & MCP", link: "/cli-and-mcp" },
              { text: "Troubleshooting", link: "/troubleshooting" },
              { text: "Engineering Note", link: "https://blueheartsworkshop.github.io/notes/vault-mem-local-first.html" },
            ],
          },
          releaseNav(),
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
        footer: footer(true),
        editLink: { pattern: editPattern, text: "GitHub에서 이 페이지 편집" },
        docFooter: { prev: "이전 페이지", next: "다음 페이지" },
        returnToTopLabel: "맨 위로",
        sidebarMenuLabel: "메뉴",
        langMenuLabel: "언어 변경",
        skipToContentLabel: "본문으로 건너뛰기",
        darkModeSwitchLabel: "테마",
        lightModeSwitchTitle: "라이트 모드로 전환",
        darkModeSwitchTitle: "다크 모드로 전환",
        lastUpdated: { text: "최근 업데이트", formatOptions: lastUpdatedFormat },
        outline: { level: [2, 3], label: "이 페이지 목차" },
        nav: [
          { text: "시작하기", link: "/ko/getting-started" },
          { text: "모니터", link: "/ko/monitor" },
          {
            text: "레퍼런스",
            items: [
              { text: "아키텍처", link: "/ko/architecture" },
              { text: "설정", link: "/ko/configuration" },
              { text: "CLI · MCP", link: "/ko/cli-and-mcp" },
              { text: "트러블슈팅", link: "/ko/troubleshooting" },
              { text: "엔지니어링 노트", link: "https://blueheartsworkshop.github.io/notes/vault-mem-local-first.html" },
            ],
          },
          releaseNav(true),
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
