// sow-509: what each content type needs in images, in one table. The owner, 2026-12-15: "Our MCP should be very clear
// about the image requirments per content." Publishing is moving to the agent tools only (sow-508), so an agent has to
// learn the shapes from the tools, not from the WorkBench editor's field hints.
//
// The numbers are not restated here: the long-edge floor is the build's (scripts/lib/media-rules.mjs), the byte limits
// are the Worker's (membership/draft-images.mjs, membership/hosted-author.mjs), and the shapes are the ones the editor
// already promises (client/src/form-fields.mjs hints). test/agent-images.test.mjs fails when an image field the site
// renders (IMAGE_FIELD_KEYS) has no row here.
import { MIN_LONG_EDGE } from '../../scripts/lib/media-rules.mjs';
import { DRAFT_IMAGE_MAX_BYTES, DRAFT_IMAGES_MAX_COUNT, DRAFT_IMAGES_MAX_TOTAL_BYTES } from '../../membership/draft-images.mjs';
import { HOSTED_MAX_IMAGE_TOTAL_BYTES, HOSTED_MAX_FILES } from '../../membership/hosted-author.mjs';

const MB = (n) => `${Math.round((n / 1_048_576) * 10) / 10} MB`;

/** Every image, whatever field holds it. */
export const IMAGE_FILE_RULES = Object.freeze({
  formats: Object.freeze(['png', 'jpg', 'jpeg', 'webp', 'gif']),
  maxBytes: DRAFT_IMAGE_MAX_BYTES,
  perPublishBytes: HOSTED_MAX_IMAGE_TOTAL_BYTES,
  perPublishFiles: HOSTED_MAX_FILES,
  stagedMaxCount: DRAFT_IMAGES_MAX_COUNT,
  stagedMaxBytes: DRAFT_IMAGES_MAX_TOTAL_BYTES,
  text: `Every image: png, jpg, webp or gif (no svg), a lowercase file name of letters, digits, dots, dashes and underscores, `
    + `at most ${MB(DRAFT_IMAGE_MAX_BYTES)}. Refer to it as ./images/<name>. One publish carries at most ${MB(HOSTED_MAX_IMAGE_TOTAL_BYTES)} `
    + `of new images and ${HOSTED_MAX_FILES} files in all. Video files are never accepted: use the embed block or a project's video field. `
    + `Publishing replaces each image's metadata with the page it is published on, plus its credit and source when you send them; `
    + `nothing recording how an image was made is kept.`,
});

/**
 * Per type, each image field: whether it is required, its shape, and the plain sentence an agent reads. `ratio` is
 * [width, height]; `minEdge` is a minimum for both sides (icons); `minLongEdge` is the build's floor for the longest side.
 */
export const IMAGE_RULES = Object.freeze({
  project: Object.freeze([
    { field: 'icon', required: true, ratio: [1, 1], minEdge: 128,
      text: 'icon (required): square, 1:1, 128 by 128 or larger. Shown at 56 px on cards and 96 px on the project page.' },
    { field: 'iconLarge', required: false, ratio: [1, 1], minEdge: 192,
      text: 'iconLarge (optional): square, 1:1, 192 by 192 or 256 by 256. A sharper icon for the 96 px slot on the project page; icon is used when it is missing.' },
    { field: 'featuredImage', required: true, ratio: [16, 10], minLongEdge: MIN_LONG_EDGE,
      text: `featuredImage (required): 16:10, ideally 1280 by 800, at least ${MIN_LONG_EDGE} px on the long side. The cover on the homepage, feed cards and link previews.` },
    { field: 'banner', required: false, ratio: [3, 1],
      text: 'banner (optional): 3:1, ideally 1200 by 400, cropped to fill the strip behind the title. Or set bannerPreset to a colour instead.' },
    { field: 'gallery', required: false, list: true, minLongEdge: MIN_LONG_EDGE,
      text: `gallery (optional): screenshots, each { src: "./images/<name>", caption: "<one line>" }, each at least ${MIN_LONG_EDGE} px on the long side.` },
  ]),
  post: Object.freeze([
    { field: 'coverImage', required: false,
      text: 'coverImage (optional): the article cover. Set coverAlt (up to 250 characters) to describe it. Body images go in the markdown as ![alt](./images/<name>).' },
  ]),
  prompt: Object.freeze([
    { field: 'image', required: false, ratio: [4, 3],
      text: 'image (optional): the lead image, 4:3, ideally 1200 by 900.' },
  ]),
});

/** The rules for a type (`product` reads as project), or an empty list. */
export function imageRulesFor(type) {
  const t = type === 'product' ? 'project' : type;
  return IMAGE_RULES[t] ?? [];
}

/** The requirements as sentences, for a tool description or a reply. */
export function imageRulesText(type) {
  const rows = imageRulesFor(type).map((r) => r.text);
  return [...rows, IMAGE_FILE_RULES.text].join(' ');
}

/** The rule for one field of a type, or null. */
export function imageRuleFor(type, field) {
  return imageRulesFor(type).find((r) => r.field === field) ?? null;
}

/**
 * Problems with one measured image against its field's rule: `{ errors, publishErrors, warnings }`, each a list of
 * sentences. `info` is `{ kind, width, height }` from image-dims.mjs or null; `bytes` is the decoded size.
 *   errors:        size, format, a name that does not match the file. The Worker refuses these, so they always stop.
 *   publishErrors: a long edge under the build's floor (featured and gallery images). The build fails on these, so a
 *                  publish stops; a draft only warns, because an agent often stages a draft before the final artwork.
 *   warnings:      a shape off the recommended ratio, a small icon. The build does not enforce ratios today.
 */
export function checkImage({ type, field, name, bytes, info }) {
  const errors = [];
  const publishErrors = [];
  const warnings = [];
  const ext = String(name ?? '').toLowerCase().split('.').pop();
  if (!IMAGE_FILE_RULES.formats.includes(ext)) errors.push(`${name}: use png, jpg, webp or gif.`);
  if (Number.isFinite(bytes) && bytes > IMAGE_FILE_RULES.maxBytes) {
    errors.push(`${name} is ${MB(bytes)}; the limit is ${MB(IMAGE_FILE_RULES.maxBytes)}. Export it smaller, for example as webp.`);
  }
  const rule = imageRuleFor(type, field);
  if (!info) {
    warnings.push(`${name} could not be measured, so its size and shape were not checked. Use a valid png, jpg, webp or gif.`);
    return { errors, publishErrors, warnings };
  }
  const want = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', gif: 'gif', webp: 'webp' }[ext];
  if (want && info.kind !== want) errors.push(`${name} is named .${ext} but the file is ${info.kind.toUpperCase()}. Rename it to match.`);
  if (!rule) return { errors, publishErrors, warnings };
  const { width: w, height: h } = info;
  if (rule.minLongEdge && Math.max(w, h) < rule.minLongEdge) {
    publishErrors.push(`${field} ${name} is ${w}x${h}; it needs at least ${rule.minLongEdge} px on its longest side, or the site build refuses it.`);
  }
  if (rule.minEdge && Math.min(w, h) < rule.minEdge) {
    warnings.push(`${field} ${name} is ${w}x${h}; ${rule.minEdge} by ${rule.minEdge} or larger looks sharp.`);
  }
  if (rule.ratio) {
    const [rw, rh] = rule.ratio;
    const off = Math.abs(w / h - rw / rh) / (rw / rh);
    if (off > 0.03) warnings.push(`${field} ${name} is ${w}x${h}; it shows best at ${rw}:${rh}, so it will be cropped or letterboxed.`);
  }
  return { errors, publishErrors, warnings };
}
