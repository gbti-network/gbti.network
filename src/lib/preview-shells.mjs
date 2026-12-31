/**
 * Reshape the workbench preview's project Doc Shell into the page a given content type actually publishes as.
 *
 * The preview page (src/pages/workbench/preview.astro) ships ONE document, the project detail shell, and
 * injects a staged draft into it. That was fine while projects were the only authorable type. It stopped
 * being fine the moment articles and prompts existed: a post preview showed a project hero, and a prompt
 * preview showed a Contents rail, a sticky spec bar and a pricing badge, none of which those pages have.
 *
 * Every branch here RESHAPES rather than re-emits. The preview's rail wiring, body injection, contents
 * scroll-spy, as-a-member toggle and the sow-235 edit path are bound to the elements already in that
 * document, so replacing it would break working behaviour in order to share markup that is not where the
 * drift hurt. What made the previews look like different pages is the geometry and the lead, and those come
 * from the per-type contracts in article-page.mjs and prompt-page.mjs, each held to its published page by a
 * drift test.
 *
 * Lifted out of preview.astro so that file stays inside the 900-line cap with room to work in; it was at 896
 * with both branches inline. This module is where the NEXT type's reshape goes.
 *
 * DOM-dependent by nature, so it is exercised through the preview rather than in the node suite; what IS
 * unit-tested is the contract each branch reads.
 */
import { ARTICLE_LAYOUTS, articleShell, buildArticleLeadHtml } from './article-page.mjs';
import {
  PROMPT_SHELL, buildPromptHeadHtml, buildPromptResultHtml, buildPromptBlockHtml, promptImageFraming,
} from './prompt-page.mjs';
import { SKILL_SHELL, buildSkillFileHtml, wireSkillPage } from './skill-page.mjs'; // sow-425: a skill previews as a skill
import { KIND_LABEL } from '../../membership/prompt-kind.mjs';
import { loadSkillBoxFromText } from '../../client-ui/src/skill-reader.mjs';

/**
 * sow-425: fill a skill preview's install box and file block. The steps come from the site's /skill-install.json and
 * the name from the file, exactly as the published page and the reader build them. `skillFile` is the draft's own
 * file (a draft saved from the editor carries it); `readSkillFile` reads the one beside a committed draft. With no
 * file at all the preview shows the author's text only, as a published skill without steps does.
 */
export async function fillSkillPreview(doc, { fm = {}, skillFile = null, readSkillFile = null, site = globalThis.location?.origin || '', fetchImpl = globalThis.fetch } = {}) {
  let text = typeof skillFile === 'string' && skillFile.trim() ? skillFile : null;
  if (!text && readSkillFile) { try { text = (await readSkillFile()) || null; } catch { text = null; } }
  const boxSlot = doc.querySelector('[data-pv-skill-box]');
  const fileSlot = doc.querySelector('[data-pv-skill-file]');
  if (!text) { boxSlot?.remove(); fileSlot?.remove(); return false; }
  const fileHref = (t) => { try { return URL.createObjectURL(new Blob([t], { type: 'text/markdown' })); } catch { return ''; } };
  let box = null;
  try { box = await loadSkillBoxFromText({ site, targets: Array.isArray(fm.targets) ? fm.targets : [], text, fileHref, fetchImpl }); } catch { box = null; }
  if (boxSlot) { if (box?.html) boxSlot.outerHTML = box.html; else boxSlot.remove(); }
  if (fileSlot) fileSlot.outerHTML = buildSkillFileHtml({ text });
  wireSkillPage(doc);
  return true;
}

/**
 * Does this type's published page carry a Contents rail?
 *
 * A prompt page does not: it is one enclosed prompt block, and a rail over it is project chrome. The
 * reshape below hides the nav, but the preview page's buildRail (preview-page.ts) runs AFTERWARDS and ends with
 * `nav.hidden = toc.length === 0`, which un-hid it again the moment a body carried two h2s. That is
 * exactly what shipped, and the drift test missed it because it asserts class names, not visibility.
 *
 * So the decision lives here, in one pure function both callers ask, rather than as a hide that a later
 * pass can silently undo.
 */
export function shellHasToc(type) {
  return type !== 'prompt';
}

/**
 * @param {Document} document the preview document to reshape in place
 * @param {object} ctx
 * @param {string} ctx.type      'post' | 'prompt' | anything else (a project, which needs no reshape)
 * @param {object} ctx.fm        the draft's frontmatter
 * @param {string} ctx.slug      used as the title fallback
 * @param {string[]} ctx.cats    category keys, in breadcrumb order
 * @param {Record<string,string>} ctx.labels  category key to display label
 * @param {string} ctx.catPath   the same categories already joined for an eyebrow
 * @param {{image: any, alt: string}} ctx.hero  resolveHeroForType's answer for this type
 * @param {(s: string) => string} ctx.esc       the caller's HTML escape
 * @param {(v: any, itemPath: string) => string} ctx.asset  resolves a repo-relative image to a URL
 * @param {string} ctx.itemPath  the draft's repo path, for `asset`
 */
export function applyPreviewShell(document, { type, fm, slug, cats, labels, catPath, hero, esc, asset, itemPath, skillFile = null, signupBase = '', ref = '', promptRaw = null }) {
  // sow-214: an ARTICLE is not a project, and until now the preview rendered it as one. The published
  // page picks ArticleJournal / ArticleEditorial / ArticleCard from `layout`; this preview rendered every
  // type through the project Doc Shell, so an article preview was a different page from the article and
  // the editor's layout picker changed nothing on screen.
  //
  // Reshaped rather than rebuilt: the rail, the body injection, the contents scroll-spy and the
  // as-a-member toggle are already wired to these elements, so replacing the document would break
  // working behaviour to share markup that is not where the drift hurt. What made the two look like
  // different pages was the LEAD (a full-bleed hero with the title over it, versus a heading followed by
  // an inset cover and caption) and the grid geometry. Both now come from the shared contract in
  // article-page.mjs, which ArticleJournal.astro is held to by the drift test in test/article-page.test.mjs.
  if (type === 'post') {
    const layout = ARTICLE_LAYOUTS.includes(fm.layout) ? fm.layout : 'journal';
    const shell = articleShell(layout);
    // The project chrome has no article equivalent: no hero band, no sticky spec bar.
    (document.querySelector('.pd-hero'))?.setAttribute('hidden', '');
    (document.querySelector('.pd-bar'))?.setAttribute('hidden', '');
    // Adopt the real article geometry. These classes already ship on this page: .art-* lives in
    // gbti-v3-article.css, which global.css imports and BaseLayout loads, so this needs no new CSS.
    const grid = document.querySelector('.pd-grid');
    const rail = document.querySelector('.pd-rail');
    const col = document.querySelector('.pd-col');
    // sow-215 Check B: adopt the published page's OUTER band too, not only the grid.
    //
    // This was the article branch's half of a fix the PROMPT branch already made below, and the omission was
    // invisible because nothing asserted applied output. `.pd-wrap` is the project measure (1000px, 34px
    // padding); `shell.grid` carries `art-wrap` (1140px, 34px). Leaving the wrapper in place nested the two,
    // so every article preview rendered 140px narrower with doubled side padding than the page it previewed.
    // The published markup is `section.art-shell.band > div.art-j-grid.art-wrap` with nothing between, and
    // `shell.section` is the contract's own record of that outer class, previously the one shell field this
    // branch never read. Line breaks and column width are things an author previews, which is the same
    // reasoning the prompt branch states for its own version of this.
    const wrap = grid?.parentElement;
    if (wrap && shell.section) wrap.className = shell.section;
    if (grid) grid.className = shell.grid;
    if (col) (col).className = shell.column;
    // Card has no contents rail on the published page, so the preview must not invent one. Hiding rather
    // than removing keeps the element for the toc wiring below, which queries it unconditionally.
    if (rail) {
      if (shell.rail) { rail.className = shell.rail; rail.hidden = false; }
      else { rail.hidden = true; }
    }
    // sow-214 stage two: Editorial's grid is THREE columns (a narrow actions strip, the reading column,
    // then the aside) and grid children take columns in source order. The preview has only two of those
    // three, so without this the aside would land in the ~60px actions strip and the column would sit
    // where the aside belongs. Emit the missing strip empty (the published page fills it with the
    // save/share controls, which a draft preview deliberately omits) and move the rail to last.
    if (grid && shell.spacer && !grid.querySelector(`.${shell.spacer}`)) {
      const strip = document.createElement('div');
      strip.className = shell.spacer;
      grid.insertBefore(strip, grid.firstChild);
    }
    if (grid && rail && shell.railLast) grid.appendChild(rail);
    // The lead, built from the shared helper so its shape cannot diverge from the published layout.
    // Card carries its classes on the <img> itself; the other two wrap it, hence shell.cover here.
    const coverCls = layout === 'card' ? ` class="${shell.cover}"` : '';
    const coverHtml = hero.image ? `<img${coverCls} src="${esc(asset(hero.image, itemPath))}" alt="${esc(hero.alt || fm.title || '')}" />` : '';
    const lead = buildArticleLeadHtml({
      layout, title: fm.title || slug, coverHtml, caption: hero.alt || '', eyebrow: catPath,
    });
    // Editorial hoists its lead ABOVE the grid as a full-bleed hero, a sibling of it exactly as the
    // published section has it; the other two open the reading column with it. `leadIn` is the contract's
    // own record of which, so the two hosts cannot disagree about it.
    const anchor = shell.leadIn === 'section' ? grid : document.getElementById('pd-overview');
    if (anchor && lead) anchor.insertAdjacentHTML('beforebegin', lead);
  } else if (type === 'prompt') {
    // sow-214 fixed the ARTICLE preview and left every other type on the project Doc Shell. A prompt is
    // the next worst fit: the project hero, the sticky spec bar, the Contents rail and the pricing badge
    // are chrome a prompt page does not have, and the one thing it does have, the enclosed prompt block,
    // was missing entirely. Same treatment and the same reason as sow-214: RESHAPE rather than re-emit,
    // so the body injection, the sow-235 edit path and the member toggle stay bound to the elements they
    // already know. Every class below comes from PROMPT_SHELL, which test/prompt-page.test.mjs holds
    // against the published page.
    const pg = document.querySelector('.pd-grid');
    const prail = document.querySelector('.pd-rail');
    const pcol = document.querySelector('.pd-col');
    (document.querySelector('.pd-hero'))?.setAttribute('hidden', '');
    (document.querySelector('.pd-bar'))?.setAttribute('hidden', '');
    // The published page sits its header and grid inside one tinted band. The preview has no such
    // element, so wrap the content column in one rather than leaving the header on a bare background.
    const pwrap = pg?.parentElement;
    if (pwrap?.parentElement && !pwrap.parentElement.classList.contains('band')) {
      const band = document.createElement('section');
      band.className = PROMPT_SHELL.section;
      pwrap.parentElement.insertBefore(band, pwrap);
      band.appendChild(pwrap);
    }
    // The published page lays the prompt out inside the site .wrap; .pd-wrap is the narrower project
    // measure (1000px), which made the preview's reading column ~20% narrower than the real one and so
    // wrapped the prompt's lines somewhere else. Line breaks are one of the things an author previews.
    if (pwrap) pwrap.className = PROMPT_SHELL.wrap;
    if (pg) { pg.className = PROMPT_SHELL.grid; pg.removeAttribute('data-side'); }
    if (pcol) (pcol).className = PROMPT_SHELL.main;
    // The reading column comes FIRST on the published page and grid children take columns in source
    // order, so the rail moves last; without this the sidebar would take the wide track.
    if (prail && pg) { prail.className = PROMPT_SHELL.aside; pg.appendChild(prail); }
    // A prompt page has no Contents rail, so the preview must not invent one. Hidden rather than
    // removed, because the toc wiring further down queries it unconditionally.
    const ptoc = document.querySelector('[data-pd-toc]');
    if (ptoc && !shellHasToc(type)) ptoc.hidden = true;
    // The header, above the grid and full width, exactly where the page has it. The inert byline notice
    // MOVES into it rather than being duplicated: a draft has no publication date and no price, so the
    // preview says so where the real byline would be instead of inventing one.
    const pbyline = document.querySelector('.pd-byline');
    // sow-425: a skill previews as the skill page it publishes as: its SKILL label beside the byline, the install box,
    // the author's text and the skill file, and no prompt block (the page never wraps a skill in one).
    const isSkill = fm.kind === 'skill';
    const kindBadge = isSkill ? `<span class="kind-badge kind-skill"><svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><use href="#ico-kind-skill"/></svg>${esc(KIND_LABEL.skill)}</span>` : '';
    const head = buildPromptHeadHtml({
      title: fm.title || slug,
      crumbs: [{ label: 'AI Prompts', href: '/prompts/' },
        ...cats.map((c) => ({ label: labels[c] || c, href: `/prompts/?cat=${encodeURIComponent(c)}` }))],
      metaHtml: (pbyline ? pbyline.innerHTML : '') + kindBadge,
      lead: fm.shortDescription || fm.exampleOutput || '',
    });
    if (pbyline) pbyline.remove();
    if (pg) pg.insertAdjacentHTML('beforebegin', head);
    // Enclose the body in the prompt block. The block is emitted EMPTY and the existing #pd-overview is
    // moved inside it, so every listener already attached to that element survives the reshape. The mode
    // switch and Copy act on a published prompt, so the preview asks for the bar without them.
    const povw = document.getElementById('pd-overview');
    if (isSkill && povw?.parentElement) {
      // The body is the author's page text, wrapped as the page wraps it; then the file, then how to install it, in the
      // order the page has had since sow-448 (the install box moved below the file, and this preview had kept it on top).
      const notes = document.createElement('div');
      notes.className = SKILL_SHELL.notes;
      povw.parentElement.insertBefore(notes, povw);
      notes.appendChild(povw);
      notes.insertAdjacentHTML('afterend', '<div data-pv-skill-file></div><div data-pv-skill-box></div>');
      const framing = promptImageFraming(fm);
      const fig = buildPromptResultHtml({
        imgHtml: hero.image ? `<img src="${esc(asset(hero.image, itemPath))}" alt="${esc(framing.alt)}" />` : '',
        caption: framing.caption,
      });
      if (fig) notes.insertAdjacentHTML('beforebegin', fig);
      // A committed draft carries no file of its own; a PUBLIC skill's file sits beside it. A members-only skill's is
      // encrypted, and the preview does not decrypt it: that preview shows the author's text only.
      const skillPath = /\/index\.md$/.test(String(itemPath || '')) && !fm.encryptedSkill ? String(itemPath).replace(/index\.md$/, 'SKILL.md') : null;
      const readSkillFile = skillPath && signupBase ? async () => {
        const res = await fetch(`${signupBase}/membership/file?path=${encodeURIComponent(skillPath)}&ref=${encodeURIComponent(ref || 'main')}`, { credentials: 'include' });
        return res.ok ? (await res.json())?.text ?? null : null;
      } : null;
      void fillSkillPreview(document, { fm, skillFile, readSkillFile });
    } else if (povw?.parentElement) {
      // `promptRaw` decides whether this is a LOOK at a prompt or a USABLE one.
      //
      // The WorkBench draft preview passes nothing and gets the bar without controls, which is right: its body is
      // the live editing surface (sow-235), and a Copy there would hand over text the author is still changing.
      // The INVITATION passes the raw markdown, because the whole point of a prompt is that a reader takes it
      // away, and an invitation that shows a prompt you cannot copy is asking someone to retype it by hand.
      //
      // The raw element is built as a NODE with textContent rather than interpolated into the HTML string. The
      // invitation page's standing rule is that no listing string ever reaches innerHTML, and a prompt body is
      // the most attacker-shaped string on that page.
      const interactive = typeof promptRaw === 'string';
      povw.insertAdjacentHTML('beforebegin', buildPromptBlockHtml({ interactive }));
      const pbody = document.querySelector(`.${PROMPT_SHELL.body}`);
      if (pbody) {
        const view = document.createElement('div');
        view.className = PROMPT_SHELL.view;
        view.setAttribute('data-view', 'visual');
        pbody.appendChild(view);
        view.appendChild(povw);
        if (interactive) {
          const pre = document.createElement('pre');
          pre.className = PROMPT_SHELL.raw;
          pre.setAttribute('data-view', 'markdown');
          pre.setAttribute('data-prompt-raw', '');
          pre.hidden = true;
          pre.textContent = promptRaw;
          pbody.appendChild(pre);
        }
      }
      // The lead image, above the block. resolveHeroForType already resolved fm.image into hero.image for
      // a prompt, and the hero band it would otherwise have filled is hidden above.
      const framing = promptImageFraming(fm);
      const fig = buildPromptResultHtml({
        imgHtml: hero.image ? `<img src="${esc(asset(hero.image, itemPath))}" alt="${esc(framing.alt)}" />` : '',
        caption: framing.caption,
      });
      const pblock = document.querySelector(`.${PROMPT_SHELL.block}`);
      if (fig && pblock) pblock.insertAdjacentHTML('beforebegin', fig);
    }
  }}
