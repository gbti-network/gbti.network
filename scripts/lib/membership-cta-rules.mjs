// sow-510 (owner, 2026-12-16 and 2026-12-27): GBTI sells no memberships. People become members by being accepted, so
// nothing a reader sees may ask them to buy, compare, upgrade or renew one, and nothing may link to the two pages that
// did. This is the ONE list of what "asks" means, shared by the build check over the pages (check-membership-cta.mjs)
// and the test over the extension, agent and email text (test/membership-cta-rules.test.mjs), so the two cannot
// disagree about what is banned.
//
// The word "member" is not banned. "Comments are for members" states a fact; "Become a member" sells one.

/** An anchor to either retired page, in any spelling. The invite link (/membership/?ref=) is an address, not an anchor. */
export const RETIRED_LINK = /<a\b[^>]*\bhref\s*=\s*["'](?:https?:\/\/gbti\.network)?\/(?:membership|revenue-model)\/?(?:[?#][^"']*)?["']/gi;

/** Wording that sells, compares, upgrades or renews a membership. */
export const SELLING_PHRASES = Object.freeze([
  [/\bbecom(?:e|ing) a (?:paying |paid |network )?member\b/i, 'asks the reader to become a member'],
  [/\b(?:see|view|compare) (?:the )?membership/i, 'points at a membership offer'],
  [/\bwhat (?:a )?membership includes\b/i, 'advertises what a membership includes'],
  [/\bmembership options\b/i, 'offers membership options'],
  [/\brenew (?:your |the )?membership\b/i, 'asks the reader to renew'],
  [/\bupgrade (?:to a paid|at (?:https:\/\/)?gbti\.network|to publish)/i, 'asks the reader to upgrade'],
  [/\b(?:requires?|needs?|with) an? (?:active )?paid membership\b/i, 'says something needs a paid membership'],
  // The instruction, not the words: articles and projects describe the paid plans of other products.
  [/\bchoose a (?:paid )?plan\b/i, 'asks the reader to choose a plan'],
  [/\bnetwork supporter\b/i, 'names the retired plan'],
  [/\bearn up to \d/i, 'advertises the revenue share'],
  [/\bshare of the revenue\b/i, 'advertises the revenue share'],
  [/\$(?:50|150)\s?(?:\/|a |per )\s?(?:yr|year)\b/i, 'states a membership price'],
]);

/** Every rule `text` breaks, as `{ why, found }`. Pure. */
export function sellingProblems(text) {
  const out = [];
  for (const [re, why] of SELLING_PHRASES) {
    const m = re.exec(String(text ?? ''));
    if (m) out.push({ why, found: m[0] });
  }
  return out;
}

/** Visible words of a built page: no scripts, styles, templates, comments or tags. Pure. */
export function visibleText(html) {
  return String(html ?? '')
    .replace(/<(script|style|template)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

/** Source with its comments removed, so a note explaining what used to be sold is history, not copy. Pure. */
export function withoutComments(src) {
  return String(src ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}
