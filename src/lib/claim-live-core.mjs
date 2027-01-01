// sow-518: from "the pull request merged" to "the page opens". Pure, unit-tested in test/claim-live-core.test.mjs.
//
// THE PAGE EXISTS ONLY AFTER THE NEXT DEPLOY, about three minutes after the merge. The claim page used to offer
// "View your project" at the merge, so the button opened a 404 until then (reported by members on 2026-10-13 and
// 2027-01-01). The address itself is now the only thing that says a page is live: it is asked, and it answers 200.
import { safeHref } from './claim-core.mjs';
import { itemPath } from '../../membership/item-path.mjs';

/** Publish to live, measured on 20 deploys in December 2026: most near 3:10 after a merge that takes about 30 seconds. */
export const USUAL_MS = 210 * 1000;
/** The slowest of those 20 took about six minutes, so past this the page says it is taking longer. */
export const SLOW_MS = 7 * 60 * 1000;
export const LIVE_CHECK_MS = 10 * 1000;
/** A tab left open stops asking on its own; the person can ask again by hand. */
export const LIVE_GIVE_UP_MS = 30 * 60 * 1000;

/** The path to ask, from the full address the claim status gives, or '' when it is not one of our item pages. */
export function livePath(projectUrl) {
  const url = safeHref(projectUrl);
  if (!url) return '';
  try { return itemPath(new URL(url).pathname); } catch { return ''; }
}

/** "AsCited: Open-Source AI Visibility Tracking" is called AsCited in a heading; a long name with no colon is not used. */
export function shortName(title) {
  const t = String(title ?? '').trim();
  const head = t.split(/:\s/)[0].trim();
  return head.length > 0 && head.length <= 48 ? head : '';
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#x27': "'" };
/** The item's title from its own page, for someone who returns after the claim, when the listing is no longer readable. */
export function titleFromPage(html) {
  const m = /<title>([^<]*)<\/title>/i.exec(String(html ?? ''));
  return m ? m[1].replace(/&(amp|lt|gt|quot|#39|#x27);/g, (_, k) => ENTITIES[k]).replace(/\s*\|\s*GBTI Network\s*$/, '').trim() : '';
}

/** How much of the usual time has passed. It stops short of full: only the page itself says it is live. */
export function progressPct(elapsedMs, usualMs = USUAL_MS) {
  const ms = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  return Math.min(95, Math.round((ms / usualMs) * 100));
}

export function remainingPhrase(elapsedMs) {
  const left = USUAL_MS - (Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0);
  if (left > 150 * 1000) return 'in about 3 minutes';
  if (left > 90 * 1000) return 'in about 2 minutes';
  if (left > 30 * 1000) return 'in about a minute';
  return 'any moment now';
}

/**
 * What the page says. `phase` is 'checking' (someone came back to the link: the first answer is not in yet), 'waiting'
 * or 'live'. `stopped` is a tab that no longer asks by itself.
 */
export function publishedView({ phase = 'waiting', elapsedMs = 0, name = '', noun = 'project', stopped = false } = {}) {
  const subject = name || `Your ${noun}`;
  if (phase === 'live') return { title: `${subject} is live`, status: 'Anyone can open it now.', busy: false, progress: null, slow: false, recheck: false, live: true, todo: 'What is next' };
  if (phase === 'checking') return { title: `${subject} is published`, status: 'Checking your page', busy: true, progress: null, slow: false, recheck: false, live: false, todo: 'While you wait' };
  const slow = stopped || elapsedMs >= SLOW_MS;
  return {
    title: `${subject} is on its way`,
    status: slow
      ? `This is taking longer than usual. Your ${noun} is saved, and it keeps publishing if you close this page.`
      : `Your page goes live ${remainingPhrase(elapsedMs)}`,
    busy: !stopped && !slow, progress: progressPct(elapsedMs), slow, recheck: slow, live: false, todo: 'While you wait',
  };
}

/** The setup steps as this page offers them, in the order it offers them. Each opens the welcome steps at that step. */
const STEP_ROWS = Object.freeze([
  { key: 'discord', title: 'Say hello in Discord', text: 'Your member role opens the channels.', label: 'Join Discord' },
  { key: 'socials', title: 'Finish your profile', text: 'Add your links so readers can find you.', label: 'Add links' },
  { key: 'follow', title: 'Follow a few members', text: 'Their new work shows up in your feed.', label: 'Find members' },
  { key: 'topics', title: 'Pick your topics', text: 'Your feed leans toward what you choose.', label: 'Choose topics' },
  { key: 'subreddit', title: 'Follow the network channels', text: 'See where your work gets shared.', label: 'See channels' },
]);
export const MAX_STEP_ROWS = 2;

/**
 * The rows under "While you wait". `progress` is membership/onboarding.mjs onboardingProgress: a step that is done or
 * that the person skipped is left out, and an unknown progress shows none, because a list of finished work is worse
 * than no list. A brand new account (`welcome`) whose progress could not be read still gets its way to the steps.
 */
export function waitRows({ progress = null, welcome = false, canShare = false } = {}) {
  const rows = [];
  if (progress?.known) {
    const todo = new Set(progress.steps.filter((s) => s.state === 'todo').map((s) => s.key));
    for (const s of STEP_ROWS) {
      if (rows.length < MAX_STEP_ROWS && todo.has(s.key)) rows.push({ kind: 'link', title: s.title, text: s.text, label: s.label, href: `/welcome/?step=${s.key}` });
    }
  } else if (welcome) {
    rows.push({ kind: 'link', title: 'Set up your membership', text: 'Discord, your profile links and who to follow.', label: 'Start', href: '/welcome/' });
  }
  if (canShare) rows.push({ kind: 'copy', title: 'Tell people about it', text: 'A short post with your link, ready to paste.', label: 'Copy post' });
  return rows;
}

/** The post to paste: a plain fact and the link. It never speaks for the member. */
export function shareLine({ name = '', title = '', noun = 'project', url = '' } = {}) {
  const href = safeHref(url);
  return href ? `${name || title || `A new ${noun}`} is on GBTI Network: ${href}` : '';
}
