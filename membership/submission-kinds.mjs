// sow-510 phase 3b: what somebody may send us, and what is wrong with it. A project, a prompt, a skill or an article.
//
// EACH KIND IS A DIFFERENT THING, so each asks for different fields. A project is a link. A prompt is text, often with no
// link anywhere. A skill is a SKILL.md file, sent as a link to the folder that holds it or pasted. An article is a SUMMARY
// and what it is for, never the text (owner, 2026-12-31: "we do not accept the article"), plus the address where it first
// appeared when it is already published.
//
// A RECORD WITHOUT A KIND IS A PROJECT: everything received before 2027, and the page as it was before the kinds existed.
//
// Node-free and pure: the Worker, the pages and the tests all run this. The record, the emails and the decisions are in
// project-submission.mjs, which re-exports everything here.

import { isEmailShape } from './sponsor-inquiry.mjs';

export const SUBMISSION_KINDS = Object.freeze(['project', 'prompt', 'skill', 'article']);

/** The kind a form or a record names: 'project' when it names none, '' when it names one we do not know. */
export function kindOf(v) {
  if (v === undefined || v === null || v === '') return 'project';
  return SUBMISSION_KINDS.includes(v) ? v : '';
}

/** The words that differ by kind. `sent` is what the maker sent us, which for an article is its summary. */
export const KIND_WORDS = Object.freeze({
  project: Object.freeze({ label: 'Project', noun: 'project', sent: 'project', maker: 'I made or maintain this project.', confirm: 'Please confirm that you made or maintain this project.' }),
  prompt: Object.freeze({ label: 'Prompt', noun: 'prompt', sent: 'prompt', maker: 'I wrote this prompt.', confirm: 'Please confirm that you wrote this prompt.' }),
  skill: Object.freeze({ label: 'Skill', noun: 'skill', sent: 'skill', maker: 'I made or maintain this skill.', confirm: 'Please confirm that you made or maintain this skill.' }),
  article: Object.freeze({ label: 'Article', noun: 'article', sent: 'summary', maker: 'I wrote this article, or I am writing it.', confirm: 'Please confirm that you wrote this article, or are writing it.' }),
});

/**
 * The tools each form offers. The LABELS of house/ai-tools.yml, because the label is what a published page stores
 * (test/submission-kinds.test.mjs holds these to that file). A short list on purpose: it is a question to a visitor, and
 * the reviewer can add any other tool in the editor.
 */
export const KIND_TOOLS = Object.freeze({
  prompt: Object.freeze(['Claude', 'ChatGPT', 'Gemini', 'Claude Code', 'Codex', 'Cursor', 'GitHub Copilot', 'Any LLM']),
  skill: Object.freeze(['Claude Code', 'Codex', 'Cursor', 'Gemini', 'GitHub Copilot', 'OpenClaw']),
});

/** Bounds on a public endpoint, not editorial judgement. `text` and `skillFile` fit the published file limit (100 KB). */
export const SUBMISSION_LIMITS = Object.freeze({
  url: 300, name: 100, title: 150, description: 300, image: 600, why: 1000, person: 100, email: 254, github: 39, note: 1000,
  text: 20000, skillFile: 60000, skillPath: 300, summary: 1000, intent: 1000,
});

export const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));
export const trim = (v) => str(v).trim();
/** One line of text: control characters and runs of whitespace collapse to a space. */
export const oneLine = (v) => trim(v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ');
/** A few paragraphs: newlines survive, other control characters and long blank runs do not. */
export const asMessage = (v) => trim(v)
  .replace(/\r\n?/g, '\n')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
  .replace(/\n{3,}/g, '\n\n');
/** A prompt or a skill file, exactly as sent: only line endings, a byte order mark and stray control characters change. */
export const asSent = (v) => str(v)
  .replace(/^\ufeff/, '')
  .replace(/\r\n?/g, '\n')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
  .replace(/^(?:[ \t]*\n)+/, '')
  .trimEnd();

/** An http(s) address as the URL parser reads it, without credentials or a fragment, or ''. */
export function cleanUrl(raw, max = SUBMISSION_LIMITS.url) {
  const s = trim(raw);
  if (!s || s.length > max || /\s/.test(s)) return '';
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`); } catch { return ''; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
  if (u.username || u.password || !u.hostname.includes('.')) return '';
  u.hash = '';
  return u.toString();
}

/** Hosts whose addresses are code repositories, for naming a link and a project. */
export const REPO_HOSTS = new Set(['github.com', 'gitlab.com', 'codeberg.org', 'bitbucket.org']);

export function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

/** A GitHub account name from what somebody typed (a name, an @name, or a profile address), or ''. */
export function githubLoginFrom(raw) {
  const s = trim(raw).replace(/^https?:\/\/(?:www\.)?github\.com\//i, '').replace(/^@/, '').replace(/\/+$/, '');
  return /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i.test(s) ? s : '';
}

/** A ticked box, from JSON (true) or from a plain form post ("on", "yes", "1", "true"). */
export const isTicked = (v) => v === true || /^(?:on|yes|1|true)$/i.test(trim(v));

/** The ticked tools of a kind, from a list or a comma-joined string: only ones the form offers, each once, in its order. */
export function toolsOf(kind, raw) {
  const offered = KIND_TOOLS[kind];
  if (!offered) return [];
  const given = new Set((Array.isArray(raw) ? raw : trim(raw).split(',')).map((v) => trim(v)));
  return offered.filter((t) => given.has(t));
}

/** Whether an article is already published: 'yes', 'no', or '' when the question was not answered. */
export function publishedOf(raw) {
  if (raw === true || /^(?:yes|true|1|on)$/i.test(trim(raw))) return 'yes';
  if (raw === false || /^(?:no|not yet|false|0)$/i.test(trim(raw))) return 'no';
  return '';
}

/** The path of the chosen SKILL.md inside a repository, or '' for anything that is not one. */
export function skillPathOf(raw) {
  const s = trim(raw);
  if (!s || s.length > SUBMISSION_LIMITS.skillPath || /[\u0000-\u001f\\]/.test(s) || s.startsWith('/')) return '';
  const parts = s.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..')) return '';
  return /^skill\.md$/i.test(parts.at(-1)) ? s : '';
}

/**
 * What a SKILL.md says about itself: `{ name, description }`, each '' when it does not. It reads the two lines our form
 * fills in (one line, quoted, folded over several lines, or a `>` or `|` block) and nothing else, so the page can do it
 * without a YAML library and the Worker answers the same thing.
 */
export function skillFacts(text) {
  const m = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(asSent(text));
  if (!m) return { name: '', description: '' };
  const lines = m[1].split('\n');
  const read = (key) => {
    const at = lines.findIndex((l) => l.startsWith(`${key}:`));
    if (at < 0) return '';
    const more = [];
    for (let i = at + 1; i < lines.length && (/^\s+\S/.test(lines[i]) || !lines[i].trim()); i += 1) more.push(lines[i].trim());
    const first = lines[at].slice(key.length + 1).trim();
    const v = oneLine([/^[>|][+-]?\d*$/.test(first) ? '' : first, ...more].join(' '));
    const q = /^(["'])([\s\S]*)\1$/.exec(v);
    if (!q) return v;
    return q[1] === '"' ? q[2].replace(/\\(["\\])/g, '$1') : q[2].replace(/''/g, "'");
  };
  return { name: read('name'), description: read('description') };
}

/** A title from a skill's own name: "changelog-from-commits" reads "Changelog from commits". */
export function skillTitle(name) {
  const t = oneLine(str(name).replace(/[-_]+/g, ' '));
  return t ? t[0].toUpperCase() + t.slice(1) : '';
}

/** At most `max` characters of `text` as one line, ending at a sentence when there is one in the second half, else at a word. */
export function shortened(text, max) {
  const t = oneLine(text);
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  if (stop >= max / 2) return cut.slice(0, stop + 1);
  const space = cut.slice(0, max - 3).lastIndexOf(' ');
  return `${cut.slice(0, space > 0 ? space : max - 3).replace(/[,;:]$/, '')}...`;
}

const count = (n) => n.toLocaleString('en-US');

/** What the link field says when a skill cannot be read from it. Used by the page and by the Worker. */
export const SKILL_LINK_SAYS = Object.freeze({
  none: 'We could not find a SKILL.md file there. Link to the folder that holds it, or paste the file below.',
  failed: 'We could not reach GitHub just now. Try again in a moment, or paste the file below.',
  too_large: `The SKILL.md file there is longer than ${count(SUBMISSION_LIMITS.skillFile)} characters, which is more than a page here can hold.`,
  choose: 'There is more than one skill there. Please choose the one you are sending.',
});

/** The address field's own rules, which differ by kind. '' when nothing is wrong. */
function urlProblem(kind, input) {
  const given = trim(input.url);
  const ok = cleanUrl(input.url);
  if (kind === 'project') {
    if (!given) return 'Please give a link to your project.';
    return ok ? '' : 'The project link should be a full web address, such as https://example.com.';
  }
  if (kind === 'article') {
    if (publishedOf(input.published) !== 'yes') return '';
    if (!given) return 'Please give the address where it first appeared.';
    return ok ? '' : 'The original address should be a full web address, such as https://example.com/my-article.';
  }
  if (kind === 'skill' && !given) return trim(input.skillFile) ? '' : 'Please give a link to your skill, or paste its SKILL.md file.';
  return !given || ok ? '' : 'The link should be a full web address, such as https://example.com.';
}

/**
 * What is wrong, as sentences a person can act on, each with the field it belongs to. All of them at once: a form
 * that reveals its objections one submit at a time is how somebody gives up on the third try. In page order, because the
 * page puts the cursor in the first one.
 *
 * A skill given as a link is only half checked here: whether a SKILL.md is really there needs GitHub, so the Worker asks
 * (submission-skill.mjs) and answers in this same shape.
 */
export function submissionProblems(input = {}) {
  const kind = kindOf(input.kind);
  if (!kind) return [{ field: 'kind', message: 'Please choose what you are sending us.' }];
  const out = [];
  const add = (field, message) => { if (message) out.push({ field, message }); };
  const L = SUBMISSION_LIMITS;
  const over = (v, n) => v.length > n;
  const w = KIND_WORDS[kind];

  if (kind === 'article' && !publishedOf(input.published)) add('published', 'Please say whether it is already published somewhere.');
  if (kind !== 'prompt') add('url', urlProblem(kind, input));

  if (kind === 'prompt') {
    const text = asSent(input.text);
    if (!text) add('text', 'Please paste your prompt.');
    else if (over(text, L.text)) add('text', `The prompt is longer than ${count(L.text)} characters.`);
  }
  if (kind === 'skill' && over(asSent(input.skillFile), L.skillFile)) add('skillFile', `The file is longer than ${count(L.skillFile)} characters.`);

  const name = oneLine(input.name);
  if (kind === 'article') {
    if (!name) add('name', 'Please give the title of your article.');
    else if (over(name, L.title)) add('name', `The title is longer than ${L.title} characters.`);
    const summary = asMessage(input.summary);
    if (!summary) add('summary', 'Please give a short summary.');
    else if (over(summary, L.summary)) add('summary', `This is longer than ${count(L.summary)} characters. Send a summary here, and keep the article for later.`);
    const intent = asMessage(input.intent);
    if (!intent) add('intent', 'Please say what it is for.');
    else if (over(intent, L.intent)) add('intent', `What it is for is longer than ${count(L.intent)} characters.`);
  } else {
    if (!name) add('name', `Please give the name of your ${w.noun}.`);
    else if (over(name, L.name)) add('name', `The ${w.noun} name is longer than ${L.name} characters.`);
    const description = oneLine(input.description);
    if (!description) add('description', `Please describe your ${w.noun} in a sentence.`);
    else if (over(description, L.description)) add('description', `The description is longer than ${L.description} characters.`);
    if (KIND_TOOLS[kind] && !toolsOf(kind, input.tools).length) add('tools', kind === 'skill' ? 'Please tick at least one tool it is made for.' : 'Please tick at least one tool it works with.');
    if (kind === 'prompt') add('url', urlProblem(kind, input));
    if (over(asMessage(input.why), L.why)) add('why', `What makes it interesting is longer than ${count(L.why)} characters.`);
  }

  if (!isTicked(input.maker)) add('maker', w.confirm);

  const person = oneLine(input.person);
  if (!person) add('person', 'Please give your name.');
  else if (over(person, L.person)) add('person', `Your name is longer than ${L.person} characters.`);

  if (!trim(input.email)) add('email', 'Please give an email address, so we can send you the answer.');
  else if (!isEmailShape(input.email)) add('email', 'That does not look like an email address.');

  if (trim(input.github) && !githubLoginFrom(input.github)) add('github', 'That does not look like a GitHub username.');
  return out;
}

const MAKER_STATUS = new Set(['owner', 'fork', 'contributor', 'none', 'unchecked']);
export const normalizeMakerCheck = (v) => (MAKER_STATUS.has(v?.status) ? { status: v.status, ...(v.why ? { why: String(v.why) } : {}) } : { status: 'unchecked', why: 'failed' });

/**
 * What the GitHub look-up found, for the reviewer (workers/signup/submission-maker.mjs): `{ warn, text }`. `warn` marks
 * the two answers that need a second look. An unchecked one says why, so it is never read as a pass. A prompt and an
 * article usually have no repository to ask about, so they say what a person can look at instead.
 */
export function makerCheckText(rec) {
  const who = rec?.github || 'The account';
  const kind = kindOf(rec?.kind);
  const did = kind === 'prompt' || kind === 'article' ? 'wrote' : 'made';
  const c = normalizeMakerCheck(rec?.makerCheck);
  switch (c.status) {
    case 'owner': return { warn: false, text: `${who} owns the linked repository.` };
    case 'contributor': return { warn: false, text: `${who} has commits in the linked repository.` };
    case 'fork': return { warn: true, text: `${who} owns the linked repository, but it is a fork of another one. Check who made the original.` };
    case 'none': return { warn: true, text: `${who} does not own the linked repository and has no commits in it. Check who ${did} it before accepting.` };
    default:
  }
  const start = `Who ${did} it was not checked`;
  if (c.why === 'not_a_repository') {
    if (kind === 'prompt') return { warn: false, text: `${start}: a prompt has no repository to look at.` };
    if (kind === 'article') return { warn: false, text: rec?.url ? `${start}. Open the original and look at its byline.` : `${start}: it is not published anywhere yet.` };
    if (!rec?.url) return { warn: false, text: `${start}: no link was given.` };
  }
  return {
    warn: false,
    text: `${start}: ${{
      not_a_repository: 'the link is not a GitHub repository.', no_account: 'no GitHub account was given.',
      no_repository: 'GitHub has no public repository at the link.',
    }[c.why] || 'GitHub did not answer.'}`,
  };
}

/** The fields a stored record carries for its kind, cleaned and bounded. The caller has already checked them. */
export function kindFields(input = {}) {
  const L = SUBMISSION_LIMITS;
  const kind = kindOf(input.kind) || 'project';
  const url = cleanUrl(input.url);
  if (kind === 'article') {
    const published = publishedOf(input.published) === 'yes';
    return {
      kind, url: published ? url : '', published, name: oneLine(input.name).slice(0, L.title), description: '', image: '', why: '',
      summary: asMessage(input.summary).slice(0, L.summary), intent: asMessage(input.intent).slice(0, L.intent),
    };
  }
  const image = kind === 'project' ? cleanUrl(input.image, L.image) : '';
  return {
    kind, url,
    name: oneLine(input.name).slice(0, L.name),
    description: oneLine(input.description).slice(0, L.description),
    image: image.startsWith('https://') ? image : '',
    why: asMessage(input.why).slice(0, L.why),
    ...(kind === 'prompt' ? { text: asSent(input.text).slice(0, L.text), tools: toolsOf(kind, input.tools) } : {}),
    ...(kind === 'skill' ? {
      skillFile: asSent(input.skillFile).slice(0, L.skillFile), tools: toolsOf(kind, input.tools),
      skillPath: skillPathOf(input.skillPath), skillExtras: Math.max(0, Math.min(9999, Math.trunc(Number(input.skillExtras)) || 0)),
    } : {}),
  };
}
