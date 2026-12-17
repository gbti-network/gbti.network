// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import sitemap from '@astrojs/sitemap';
import mdx from '@astrojs/mdx';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize from 'rehype-sanitize';
import { remarkContentBlocks } from './src/lib/remark-content-blocks.mjs';
import { remarkTableSort } from './src/lib/remark-table-sort.mjs'; // sow-470: <!-- sort: on|off --> before a table
import fs from 'node:fs';
import yaml from 'js-yaml';
import { contentFlagsFromParsed, sitemapExcludes } from './membership/content-flags.mjs'; // sow-189: unindexed articles leave the sitemap
import { membersOnlyPagePaths } from './membership/members-only-pages.mjs'; // sow-323 Phase 3
import { contentLastmod, withLastmod } from './membership/content-lastmod.mjs'; // sow-462: <lastmod> per content page
import { sanitizeSchema, rehypeIframeHostAllowlist, rehypeStyleAllowlist, rehypeIdSafety } from './src/lib/markdown-sanitize.mjs';
import { rehypeSponsoredLinks } from './src/lib/rehype-sponsored-links.mjs'; // sow-281: partner redirect links in bodies are rel=sponsored
import { rehypeExternalLinks } from './src/lib/rehype-external-links.mjs'; // sow-378: a body link that leaves the site opens in a new tab
import { rehypeTableScroll } from './src/lib/rehype-table-scroll.mjs'; // sow-470: a body table gets its scroll container at build, not from a browser script
import { outboundRows, outboundKeywords } from './scripts/lib/outbound-links-store.mjs'; // sow-289: the partner redirect paths
import { rehypeKeywordLinks } from './src/lib/rehype-keyword-links.mjs'; // 2026-10-28: a partner's name in a body links to its masked path

// SOW-001: static site for gbti.network, deployed on Cloudflare Pages.
// Output is the default `static` — Pages serves `dist/` directly; no adapter needed.

// Each content page's .astro template owns the single page <h1> (the title). Some migrated Markdown bodies
// also open with a `# ` heading, which would emit a SECOND h1 and break the document outline (WCAG 1.3.1).
// This rehype pass demotes any body h1 to h2 so the page keeps exactly one h1. Manual tree walk, no new dep.
function rehypeDemoteBodyH1() {
  return (tree) => {
    const walk = (node) => {
      if (node && node.type === 'element' && node.tagName === 'h1') node.tagName = 'h2';
      if (node && Array.isArray(node.children)) for (const c of node.children) walk(c);
    };
    walk(tree);
  };
}

const UNINDEXED = (() => { try { return sitemapExcludes(contentFlagsFromParsed(yaml.load(fs.readFileSync('house/content-flags.yml', 'utf8')))); } catch { return new Set(); } })();
// sow-323 Phase 3: a published members-only item keeps its page but leaves the sitemap until a superadmin approves it.
const MEMBERS_ONLY = membersOnlyPagePaths(process.cwd());
// sow-462: each content page's own last-revision date, so search engines refetch what changed. A failed scan leaves
// every page undated (the sitemap is still written); withLastmod itself never throws, because the plugin answers a
// throw from serialize by writing no sitemap at all.
const LASTMOD = (() => { try { return contentLastmod(process.cwd()); } catch { return new Map(); } })();

export default defineConfig({
  site: 'https://gbti.network',
  // The About and Co-op pages were retired and folded into the Revenue Model lander; keep old links working.
  // One key per source (no trailing slash): with trailingSlash:'ignore' each serves both /x and /x/, and a
  // second key for the same path would collide ("route defined more than once" build warning).
  // The interactive /news/ member app was retired into the unified feeds view (owner, 2026-08-27); /news/
  // now 301s to /feeds/news/. This key covers /news and /news/ but NOT /news/item/ (a distinct route the
  // news feed deep-links into), so the news-detail page keeps working.
  // sow-323: /creator-application 301s to /submit-content. The Curator plan stopped being offered on
  // 2026-09-12 (the owner collapsed the two paid plans into one), so the intake page is deleted in this SAME
  // change. It has to be the same change: this map is static, and a redirect key that collides with a live
  // page is the /model collision sow-010 already paid for. A private link to the application is in
  // circulation, so the address forwards rather than 404ing.
  // 2026-12-17 (owner): the revenue model page these three pointed at is unpublished with the membership page, so
  // they land on the homepage like every other link to it (public/_redirects carries /revenue-model/ itself).
  redirects: { '/model': '/', '/about': '/', '/co-op': '/', '/news': '/feeds/news', '/creator-application': '/submit-content' },
  // SOW-062 5d: remarkContentBlocks renders the body ```callout / ```embed fences (runs on mdast, before Shiki).
  // sow-158 Phase 1a: member markdown is SANITIZED at build. ORDER IS LOAD-BEARING: rehypeRaw first
  // (parses the raw-HTML nodes the fences + Shiki emit into real elements; sanitize alone would DELETE
  // the legitimate embeds), then the allowlist sanitize, then the backstops for what the attribute
  // schema cannot express: the iframe host allowlist, the style-attribute allowlist (hast-util-sanitize
  // never parses CSS, so this kills clickjacking / url() beacons / legacy expression()/-moz-binding),
  // and the id/name safety pass (neutralizes DOM clobbering while keeping the footnote anchors). All
  // three were hardened after an adversarial red-team (see markdown-sanitize.mjs). Every member body
  // sink (Content + rendered.html) flows through this one config.
  markdown: {
    remarkPlugins: [remarkContentBlocks, remarkTableSort],
    // sow-281: LAST, after the sanitizer, because the sanitizer's rel allowlist does not know `sponsored`. Bounded to
    // the exact partner redirect paths in house/outbound-links.yml, so no other link is ever marked.
    // The keyword linker sits before both link passes, so a mention it links is marked sponsored like any partner link.
    rehypePlugins: [rehypeDemoteBodyH1, rehypeRaw, [rehypeSanitize, sanitizeSchema], rehypeIframeHostAllowlist, rehypeStyleAllowlist, rehypeIdSafety, [rehypeKeywordLinks, { keywords: outboundKeywords(process.cwd()) }], rehypeExternalLinks, rehypeTableScroll, [rehypeSponsoredLinks, { paths: outboundRows(process.cwd()).map(([p]) => p) }]],
  },
  // Dev-only Astro toolbar — hidden so local testing matches the published view.
  devToolbar: { enabled: false },
  integrations: [
    mdx(),
    // Keep the auth shell / noindex stubs (and the archived v1 homepage) out of the sitemap so crawl
    // budget goes to public content.
    // sow-230: linkedin-invite joins the unlisted set for the same reason codeable-invite is in it. An invite
    // landing carries a live free-year coupon in plain sight, so indexing it turns a private invitation into a
    // public giveaway. Both pages also set a noindex meta; this filter is the second half, and they are not
    // redundant (the meta asks a crawler, the sitemap stops advertising the URL in the first place).
    // sow-189: an unindexed article (house/content-flags.yml) emits noindex, follow AND leaves the sitemap; the
    // two halves are not redundant (the meta asks a crawler, the sitemap stops advertising the URL).
    // sow-323 Phase 3: a members-only item (it also sends robots noindex from its own page).
    // EVERY UNINDEXED ROUTE BELONGS HERE. A page carrying <meta name="robots" content="noindex"> and a sitemap
    // entry at the same time publishes the address of a private surface in the one file crawlers read, and then
    // tells them to go away when they arrive. Astro's filter runs before any page is written, so it cannot read
    // the robots meta and this list cannot be derived; scripts/check-sitemap-noindex.mjs compares the two after
    // the build and fails with the route to add. It found EIGHT already here when it was written (the admin
    // tools, the WorkBench and its two sub-pages, sign-in, browse, embed, account notifications), which is what
    // a hand-maintained list does when nothing checks it.
    // sow-427: `claim` is the prepared-listing invitation page, /claim/?code=<CODE>, a bearer link for one person.
    // sow-434: `claim\/profile` is its example profile page, /claim/profile/?code=<CODE>, read with the same code.
    sitemap({ filter: (page) => !/\/(account|account\/notifications|admin|browse|claim(\/profile)?|community(\/entry)?|embed|login|sponsorship|welcome|workbench|workbench\/mcp|workbench\/preview|codeable-invite(\/v1)?|member-invite|curator-invite|home\/v1|news\/item)\/?$/.test(page) && !UNINDEXED.has(new URL(page).pathname) && !MEMBERS_ONLY.has(new URL(page).pathname), serialize: withLastmod(LASTMOD) }),
  ],
  image: {
    // The legacy archive includes oversized animated GIFs (~40 MB across 12 files). Don't let
    // sharp's pixel guard fail the build. Proper handling — convert to YouTube/Vimeo embeds or
    // optimized loops + a CI size cap — is SOW-001 Phase 5 (media pipeline) per content-schemas.md.
    service: { entrypoint: 'astro/assets/services/sharp', config: { limitInputPixels: false } },
    // Responsive images: emit srcset + sizes for <Image>/<Picture> AND Markdown content images, so a heavy
    // full-resolution content image (some legacy posts shipped multi-MB pages) serves a right-sized variant
    // per viewport instead of the full original. Astro generates the smaller widths already; this makes the
    // rendered <img> actually reference them.
    layout: 'constrained',
    responsiveStyles: true,
  },
  vite: {
    plugins: [tailwindcss()],
  },
});
