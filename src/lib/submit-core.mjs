// sow-510 phase 3b: the words of the /submit/ pages, and what they say back. Pure, so a test can read every sentence.
//
// The copy is the owner's pick (option C, 2026-12-31), used word for word. It promises an answer, never a place, and it
// states no turnaround, no price and no length of membership (test/submit-pages.test.mjs).
//
// The rules about what is wrong with a form are NOT here: they are membership/submission-kinds.mjs, which the Worker runs
// too, so the page and the Worker cannot disagree.
import { KIND_WORDS, kindOf } from '../../membership/submission-kinds.mjs';

/** The first page: one row for each kind, with what to have ready. */
export const PICKS = Object.freeze([
  { kind: 'project', title: 'A project', what: 'A tool, a plugin, an app or a library.', ready: 'Have its website or repository link ready.' },
  { kind: 'prompt', title: 'A prompt', what: 'Text you give to an AI tool.', ready: 'Have the whole prompt ready to paste.' },
  { kind: 'skill', title: 'A skill', what: 'Instructions an AI agent uses, in a SKILL.md file.', ready: 'Have the link to its folder ready, or the file.' },
  { kind: 'article', title: 'An article', what: 'Something you wrote, or are writing.', ready: 'Have a short summary ready, and its address if it is published.' },
]);

const PREPARED = 'If we accept it, we prepare its page and invite you to publish it under your own name.';
/** The line under each form's heading. */
export const LEADS = Object.freeze({
  pick: 'If we accept it, we invite you to publish it under your own name.',
  project: `A tool, a plugin, an app or a library. ${PREPARED}`,
  prompt: `Text you give to an AI tool. ${PREPARED}`,
  skill: `Instructions an AI agent uses, in a SKILL.md file. ${PREPARED}`,
  article: 'Send us a summary and what it is for. If we would like to publish it, we invite you to publish the full text under your own name.',
});

const ANSWER = 'We read what you sent and email you the answer. You also get a private link that shows where it stands.';
const PAGE_NEXT = Object.freeze([ANSWER, 'If we accept it, the email has an invitation to the page we prepared. You sign in with GitHub, read it through, add a short note of your own, and publish it. Publishing also makes you a member of the network, so you can publish more of your work. There is nothing to pay.']);
/** "What happens next", which differs because an article has no page for us to prepare. */
export const NEXT = Object.freeze({
  pick: Object.freeze([ANSWER, 'If we accept it, the email has a personal invitation. You sign in with GitHub, which makes you a member of the network, and publish it under your own name. For a project, a prompt or a skill, we prepare the page first and you add to it. For an article, you send the full text yourself. There is nothing to pay.']),
  project: PAGE_NEXT, prompt: PAGE_NEXT, skill: PAGE_NEXT,
  article: Object.freeze(['We read your summary and email you the answer. You also get a private link that shows where it stands.', 'If we would like to publish it, the email has a personal invitation. You sign in with GitHub, which makes you a member of the network, and your own AI agent sends us the full article as a draft. You check the preview and publish it under your name. There is nothing to pay.']),
});

/** The private link's fragment: `#status=<id>.<token>`, or null. A fragment reaches no server log and no Referer. */
export function statusFrom(hash) {
  const m = /^#status=([0-9a-f]{24})\.([0-9a-f]{48})$/.exec(String(hash ?? ''));
  return m ? { id: m[1], t: m[2] } : null;
}

const day = (v) => { const d = new Date(String(v || '')); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }); };

/** What the status view says: `{ title, text, note }`. `r` is the Worker's answer or null, `status` its HTTP code (0: none). */
export function statusWords(r, status = 0) {
  if (!r?.ok) {
    return {
      title: 'Your submission', note: '',
      text: status === 404 ? 'This link does not open a submission. It may have been cut short when it was copied, or the submission is no longer kept.'
        : 'We could not look that up just now. Please try again in a moment.',
    };
  }
  const { noun } = KIND_WORDS[kindOf(r.kind) || 'project'];
  const on = (v) => (day(v) ? ` on ${day(v)}` : '');
  const text = r.state === 'accepted' ? `Accepted${on(r.decidedAt)}. Your invitation is in the email we sent you.`
    : r.state === 'declined' ? `We are not adding it to the network this time. You are welcome to send us another ${noun}, or this one again later.`
      : `We received it${on(r.receivedAt)} and have not answered yet. We will write to you when we have.`;
  return { title: r.name, text, note: r.note || '' };
}

/**
 * What the form says after opening a link: `{ ok, title, text }`, or null for nothing. `filled` names the fields it wrote,
 * so it never claims to have filled in something the visitor had already typed.
 */
export function linkNote(kind, r, filled = []) {
  if (kind === 'skill') {
    if (!r?.found) return null;
    const n = Number(r.extras) || 0;
    const what = r.scripts === true ? 'script' : 'other file';
    return {
      ok: true, title: 'We found its SKILL.md',
      text: n > 0 ? `The folder also has ${n} ${what}${n === 1 ? '' : 's'}. The page shows the SKILL.md file and links to your repository for the rest.`
        : filled.length ? 'We filled in the name and what it does from the file. Change anything that is not right.' : '',
    };
  }
  if (kind === 'article') {
    if (!r?.found) return { ok: false, title: '', text: 'We could not open that page, so please fill in the title yourself. We keep the address as you gave it.' };
    if (filled.includes('url')) return { ok: true, title: 'We opened it', text: `That page names another address as the original, so we put that one here.${filled.includes('name') ? ' We filled in the title too.' : ''} Change anything that is not right.` };
    return { ok: true, title: 'We opened it', text: filled.includes('name') ? 'We filled in the title from that page. Change it if it is not right.' : '' };
  }
  if (!r?.found || !filled.length) return null;
  return {
    ok: true, title: 'We opened it',
    text: filled.length > 1 ? 'We filled in the name and what it does from that page. Change anything that is not right.'
      : `We filled in ${filled[0] === 'name' ? 'the name' : 'what it does'} from that page. Change it if it is not right.`,
  };
}
