// sow-158 Phase 1a: build-time sanitization of member-authored markdown. Every site sink for member
// bodies (the Content components AND every entry.rendered.html set:html) renders through the ONE
// markdown config in astro.config.mjs, so this pair of rehype passes closes the stored-XSS platform
// memo in one place. Order matters and is enforced by astro.config.mjs:
//   rehypeRaw FIRST (parses the raw-HTML nodes the callout/embed fences and Shiki emit into real
//   elements; without it the sanitizer would silently DELETE the legitimate embeds), then
//   rehypeSanitize(sanitizeSchema), then iframe host allowlisting (below) as the backstop.
// No existing member or house body hand-writes raw HTML (audited 2026-07-25: every apparent tag sits
// inside code fences), so the allowlist breaks nothing that authors wrote.
import { defaultSchema } from 'rehype-sanitize';
import { IMAGE_LAYOUT_CLASS_RE } from '../../client/src/image-attrs.mjs'; // the five image layout classes
import { LIST_STYLE_CLASS_RE } from '../../client/src/list-attrs.mjs';    // the six list marker style classes (sow-322)
import { AUDIO_SERVED_RE, AUDIO_TYPES } from '../../client/src/content-blocks.mjs'; // the ```audio block's sources, as served

/**
 * sow-322: the ONE className rule for a list. hast-util-sanitize honours only the FIRST className entry on a tag
 * (measured 2026-09-15: a second entry appended after the default's yields class=""), and the default schema
 * already carries ['className', 'contains-task-list'] on ul and ol for GFM task lists, so the list style classes
 * are MERGED into that entry rather than added beside it. Every other attribute the default allows stays.
 */
const LIST_CLASS_RULE = ['className', 'contains-task-list', LIST_STYLE_CLASS_RE];
const withListClassRule = (attrs) => [...(attrs ?? []).filter((a) => a !== 'className' && !(Array.isArray(a) && a[0] === 'className')), LIST_CLASS_RULE];

/** The only hosts an <iframe> may point at: the shared embedUrl() providers (client/src/video-embed.mjs)
 *  plus the tweet-embed host reserved for sow-261. hast-util-sanitize filters protocols, not hosts, so
 *  rehypeIframeHostAllowlist below enforces this list as a dedicated pass. */
export const IFRAME_HOSTS = new Set([
  'www.youtube.com',
  'player.vimeo.com',
  'www.tiktok.com',
  'rumble.com',
  'platform.twitter.com',
  // sow-483: the ```audio block's providers, each in its own player (client/src/audio-embed.mjs).
  'w.soundcloud.com',
  'open.spotify.com',
  'embed.podcasts.apple.com',
]);

/**
 * The sanitize schema: hast-util-sanitize's GitHub-flavored default, extended for the constructs the
 * pipeline legitimately produces:
 *   - the callout/embed fence output (div.callout*, div.embed-wrap, iframe with the player attrs)
 *   - Shiki-highlighted code (pre/code/span carry class + inline style; style attributes cannot run
 *     script in any modern browser, and no author-written raw HTML exists to abuse them)
 *   - GFM footnotes: the default schema already allows the data-footnote attrs; clobberPrefix is
 *     DISABLED so the generated fn/fnref id + href pairs keep matching (the default user-content-
 *     prefix rewrites ids but not hrefs, which would break every footnote anchor). The id attribute
 *     is allowed ONLY on the elements the footnote system emits (li, a, section, sup, h2-h6), which
 *     bounds the DOM-clobbering surface the disabled prefix would otherwise open.
 */
export const sanitizeSchema = {
  ...defaultSchema,
  clobberPrefix: '',
  tagNames: [...new Set([...(defaultSchema.tagNames ?? []), 'iframe', 'section', 'sup', 'figure', 'figcaption', 'audio', 'source', 'nav'])], // figure: a captioned image; audio: the ```audio block; nav: the picture contents block (sow-516)
  attributes: {
    ...defaultSchema.attributes,
    div: [...(defaultSchema.attributes?.div ?? []), ['className', /^callout(-(info|note|warning|tip|body|small))?$|^embed-wrap$|^embed-lightbox$|^md-tweet$|^md-footnotes$|^sortlist(-youtube)?$|^gbti-(tags|bar|bar-head|bar-note|fact|button-row|stats|stats-caption|stats-row|stat|reveal|reveal-weights|reveal-legend|reveal-note|reveal-body|audio|audio-card|audio-head|audio-embed|audio-embed-(soundcloud|spotify|apple)(-tall)?|faq|faq-a|cards|cards-3|card|bars|bars-fonts|bars-caption|bars-row|bars-head|bars-note|row|row-items|row-caption|dialog|dialog-large)$/]], // sow-514: ```dialog; sow-513: ```footnotes; sow-506: ```row; sow-504: ```bars; sow-497: ```cards; sow-495: ```faq; sow-261: a comment's tweet block; sow-452: a sortable list
    iframe: [['src'], 'loading', 'allowFullScreen', 'title', 'allow', 'sandbox'],
    // sow-453: ```button adds one class. The default schema already lists a className rule for footnote links, and a
    // second className entry is ignored, so the two are merged into one rule.
    a: [...(defaultSchema.attributes?.a ?? []).filter((x) => !(Array.isArray(x) && x[0] === 'className')), 'target', ['rel', 'noopener', 'nofollow', 'noreferrer'], ['className', 'data-footnote-backref', /^gbti-button(-primary)?$|^gbti-audio-link$|^gbti-card$|^gbti-contents-tile$|^gbti-contents-at-(left|right)$/]], // sow-497: a linked card; sow-516: a contents tile and its poster crop
    dl: [['className', /^gbti-facts$/]], // sow-453: ```facts
    // sow-516: the picture contents block. Its three looks and its label; nothing an author writes can widen it.
    nav: [['className', /^gbti-contents(-(posters|stills|list))?$/], 'ariaLabel'],
    details: [...(defaultSchema.attributes?.details ?? []), ['className', /^gbti-reveal-more$|^gbti-faq-item$/]], // sow-455: ```reveal; sow-495: ```faq
    summary: [...(defaultSchema.attributes?.summary ?? []), ['className', /^gbti-reveal-toggle$|^gbti-faq-q$/]],
    // The ```audio block (2026-10-26): the browser's own player, loading nothing until play, and ONLY gbti.network's
    // own /media/podcasts/ files. An audio tag an author writes by hand gets the same rule, so it cannot autoplay,
    // preload or point anywhere else.
    audio: [['className', /^gbti-audio-player$/], 'controls', ['preload', 'none'], 'ariaLabel'],
    source: [['src', AUDIO_SERVED_RE], ['type', ...Object.values(AUDIO_TYPES)]], // sow-483: /media/podcasts/ or an item's /media/audio/
    pre: [...(defaultSchema.attributes?.pre ?? []), 'style', 'tabIndex', 'dataLanguage'],
    code: [...(defaultSchema.attributes?.code ?? []), 'style'],
    span: [...(defaultSchema.attributes?.span ?? []), 'style', 'className'],
    // The image layout classes (client/src/image-attrs.mjs: {full} / {left wrap} on an image line) and NOTHING
    // else on an image's class. A raw <img class="anything"> in member markdown loses its class here.
    img: [...(defaultSchema.attributes?.img ?? []), 'loading', 'decoding', 'srcSet', 'sizes', 'width', 'height', 'style', ['className', IMAGE_LAYOUT_CLASS_RE]],
    // A figure (a captioned image) carries the same five layout classes and nothing else.
    figure: [['className', IMAGE_LAYOUT_CLASS_RE]],
    // sow-470: the author's table sort override (<!-- sort: on|off --> before the table, read by
    // remark-table-sort.mjs). Exactly these two values; nothing an author writes can widen it.
    table: [...(defaultSchema.attributes?.table ?? []), ['dataSort', 'on', 'off']],
    li: [...(defaultSchema.attributes?.li ?? []), 'id'],
    // A list carries its GFM task-list class and one of the six marker style classes, nothing else (see above).
    ul: withListClassRule(defaultSchema.attributes?.ul),
    ol: withListClassRule(defaultSchema.attributes?.ol),
    section: ['dataFootnotes', 'className'],
  },
  protocols: {
    ...defaultSchema.protocols,
    src: ['https'],
  },
};

/**
 * The iframe host backstop: after sanitize, any iframe whose src host is not an allowlisted embed
 * provider is removed entirely. The fence system only ever emits provider URLs, so this fires only on
 * a hand-written raw-HTML iframe that survived the attribute schema.
 */
export function rehypeIframeHostAllowlist() {
  const walk = (node, parent, index) => {
    if (node.tagName === 'iframe') {
      let host = null;
      try { host = new URL(String(node.properties?.src ?? '')).hostname; } catch { host = null; }
      if (!host || !IFRAME_HOSTS.has(host)) {
        parent.children.splice(index, 1);
        return true; // removed: the caller re-visits this index
      }
    }
    if (Array.isArray(node.children)) {
      for (let i = 0; i < node.children.length; i++) {
        if (walk(node.children[i], node, i)) i--;
      }
    }
    return false;
  };
  return (tree) => { walk(tree, null, 0); };
}

/**
 * The style-attribute backstop (added after the sow-158 adversarial red-team). hast-util-sanitize passes
 * `style` through as an OPAQUE string (it never parses CSS), which left three CSS-only abuse classes
 * alive on the allowed style-bearing tags (pre/code/span/img/div): legacy script-in-CSS
 * (`expression()` / `-moz-binding`, inert on modern engines but a real defense-in-depth gap),
 * clickjacking overlays (`position:fixed` + `inset` + `z-index`), and external `url()` beacons (there is
 * no CSP to stop them). This pass keeps ONLY a safe allowlist of presentational declarations (the
 * color / background-color / overflow / font / text properties Shiki + markdown legitimately emit; this
 * site inlines Shiki colors, no `--shiki-*` custom props) and drops everything else, so no positioning,
 * url(), or legacy CSS vector can reach the page.
 */
export const SAFE_STYLE_PROPS = new Set([
  'color', 'background-color', 'font-weight', 'font-style', 'font-family', 'font-size', 'font-variant',
  'text-decoration', 'text-decoration-line', 'text-decoration-color', 'text-decoration-style',
  'text-align', 'text-transform', 'text-indent', 'line-height', 'letter-spacing', 'word-spacing',
  'white-space', 'tab-size', 'overflow', 'overflow-x', 'overflow-y', 'vertical-align', 'list-style-type',
]);
const UNSAFE_STYLE_VALUE = /url\(|expression\(|image-set\(|-moz-binding|behavior\s*:|@import|javascript:|vbscript:|[<\\]/i;
export function safeStyle(value) {
  const kept = [];
  for (const decl of String(value ?? '').replace(/\/\*[\s\S]*?\*\//g, '').split(';')) {
    const i = decl.indexOf(':');
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim().toLowerCase();
    const val = decl.slice(i + 1).trim();
    if (!SAFE_STYLE_PROPS.has(prop) || !val || UNSAFE_STYLE_VALUE.test(val)) continue;
    kept.push(`${prop}:${val}`);
  }
  return kept.join(';');
}
export function rehypeStyleAllowlist() {
  const walk = (node) => {
    if (node.properties && typeof node.properties.style === 'string') {
      const safe = safeStyle(node.properties.style);
      if (safe) node.properties.style = safe; else delete node.properties.style;
    }
    if (Array.isArray(node.children)) for (const c of node.children) walk(c);
  };
  return (tree) => walk(tree);
}

/**
 * The id/name safety backstop (added after the red-team found DOM clobbering). The schema disables
 * clobberPrefix so the GFM footnote id/href pairs keep matching (the default `user-content-` prefix
 * rewrites ids but not hrefs, breaking every footnote anchor). That leaves author-written `id`/`name`
 * UNPREFIXED and able to clobber page globals or shadow a real element id (a member body with
 * `<div id="gbti-signin-dialog">` could shadow the sign-in dialog once the site has one; `id="__proto__"`
 * etc.). The ONLY legitimate ids a member markdown body emits are the footnote system's
 * `user-content-fn*` ids (this pipeline runs no rehype-slug, so headings carry no id), so this pass
 * keeps exactly those and strips every other id, and strips all name attributes.
 */
export function rehypeIdSafety() {
  const walk = (node) => {
    const p = node.properties;
    if (p) {
      if (p.id != null && !/^user-content-fn/.test(String(p.id))) delete p.id;
      if (p.name != null) delete p.name;
    }
    if (Array.isArray(node.children)) for (const c of node.children) walk(c);
  };
  return (tree) => walk(tree);
}
