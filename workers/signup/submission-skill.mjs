// sow-510 phase 3b: find the SKILL.md behind the link somebody gave for their skill, in a PUBLIC github.com repository.
//
// The link may be a repository, a folder in it, or the file itself. The nearest SKILL.md wins: one directly in the linked
// folder is the skill, whatever is deeper; otherwise every one below it is a candidate, and when there are several the
// maker is asked which. Nothing found is an answer the maker can act on (link to the folder, or paste the file).
//
// `private === false` IS THE GUARD, as in githubRepoCard: our App token can read our own private repositories and this
// answers an anonymous visitor, so a repository not stated to be public is treated as not there.
//
// The file is text and stays text: it is a stranger's instructions to an AI. Nothing here logs, and nothing throws.
// "Could not look" is `failed` and never `none`, so an outage does not tell a maker their skill is missing.

import { getInstallationToken } from './github-app.mjs';
import { githubGet, githubRepoOf } from './submission-maker.mjs';
import { SUBMISSION_LIMITS, asSent } from '../../membership/submission-kinds.mjs';

/** Offered at most this many, which is more than anybody would read through; a deeper link narrows it. */
export const SKILLS_OFFERED = 30;
const REF_PARTS = 3; // a branch name may hold slashes ("feature/x"), and the address does not say where it ends
const SCRIPT_RE = /\.(?:py|sh|bash|zsh|js|mjs|cjs|ts|rb|pl|ps1|php|go|lua)$/i;
const isSkillFile = (path) => /(?:^|\/)skill\.md$/i.test(path);
const dirOf = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const decoded = (s) => { try { return decodeURIComponent(s); } catch { return ''; } };

/** `{ owner, repo, rest }` of a link, `rest` being the branch and path segments after /tree/ or /blob/. Null when not GitHub. */
export function skillPlaceOf(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const seg = u.pathname.split('/').filter(Boolean).map(decoded);
  if (seg.some((s) => !s || s === '.' || s === '..' || s.includes('/'))) return null;
  if (host === 'raw.githubusercontent.com') {
    const at = githubRepoOf(`https://github.com/${seg[0] || ''}/${seg[1] || ''}`);
    const rest = seg.slice(seg[2] === 'refs' && seg[3] === 'heads' ? 4 : 2);
    return at && rest.length ? { ...at, rest } : null;
  }
  const at = githubRepoOf(url);
  if (!at) return null;
  return { ...at, rest: seg[2] === 'tree' || seg[2] === 'blob' ? seg.slice(3) : [] };
}

/** The tree of the linked branch and the path inside it, or `{ status }`. */
async function treeAt(get, base, rest, defaultBranch) {
  const tries = rest.length
    ? Array.from({ length: Math.min(REF_PARTS, rest.length) }, (_, i) => ({ ref: rest.slice(0, i + 1).join('/'), path: rest.slice(i + 1).join('/') }))
    : [{ ref: defaultBranch, path: '' }];
  for (const t of tries) {
    const res = await get(`${base}/git/trees/${encodeURIComponent(t.ref)}?recursive=1`);
    if (res.ok) {
      const body = await res.json();
      return { status: 'ok', path: t.path, cut: body?.truncated === true, files: (Array.isArray(body?.tree) ? body.tree : []).filter((e) => e?.type === 'blob' && e.mode !== '120000' && typeof e.path === 'string') };
    }
    if (res.status !== 404 && res.status !== 409 && res.status !== 422) return { status: 'failed' }; // 409: an empty repository
  }
  return { status: 'none' };
}

/** What each choice is called: its folder, or the whole path when two folders share a name. */
function labelled(files, repo) {
  const names = files.map((f) => dirOf(f.path).split('/').at(-1) || repo);
  return files.map((f, i) => ({ path: f.path, label: names.filter((n) => n === names[i]).length > 1 ? (dirOf(f.path) || repo) : names[i] }));
}

/**
 * `{ status: 'found', path, text, extras, scripts }`, `{ status: 'several', skills: [{ path, label }] }`, or
 * `{ status: 'none' | 'failed' | 'too_large' }`. `skillPath` is the one the maker chose out of several.
 */
export async function findSkill(env, { url, skillPath = '' } = {}, { fetchImpl = globalThis.fetch, getToken = getInstallationToken, kv = env?.SIGNUP_KV, timeoutMs = 7000 } = {}) {
  const at = skillPlaceOf(url);
  if (!at) return { status: 'none' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const get = await githubGet(env, { fetchImpl, getToken, kv, signal: controller.signal });
    const base = `/repos/${at.owner}/${at.repo}`;
    const res = await get(base);
    if (res.status === 404) return { status: 'none' };
    if (!res.ok) return { status: 'failed' };
    const repo = await res.json();
    if (repo?.private !== false) return { status: 'none' };
    const tree = await treeAt(get, base, at.rest, String(repo.default_branch || 'main'));
    if (tree.status !== 'ok') return { status: tree.status };

    const folder = isSkillFile(tree.path) ? dirOf(tree.path) : tree.path.replace(/\/+$/, '');
    const under = (p) => !folder || p.startsWith(`${folder}/`);
    const all = tree.files.filter((f) => isSkillFile(f.path) && under(f.path));
    const nearest = all.find((f) => dirOf(f.path) === folder);
    const pick = all.find((f) => f.path === skillPath) || nearest || (all.length === 1 ? all[0] : null);
    if (!pick) {
      if (all.length) return { status: 'several', skills: labelled(all.slice(0, SKILLS_OFFERED), at.repo) };
      return { status: tree.cut ? 'failed' : 'none' }; // a cut list may have left it out, so this is not "there is none"
    }
    if (Number(pick.size) > SUBMISSION_LIMITS.skillFile * 4) return { status: 'too_large' };
    const blob = await get(`${base}/git/blobs/${encodeURIComponent(pick.sha)}`);
    if (!blob.ok) return { status: 'failed' };
    const text = asSent(new TextDecoder().decode(Uint8Array.from(atob(String((await blob.json())?.content || '').replace(/\s+/g, '')), (c) => c.charCodeAt(0))));
    if (!text) return { status: 'none' };
    if (text.length > SUBMISSION_LIMITS.skillFile) return { status: 'too_large' };
    const home = dirOf(pick.path);
    const beside = tree.files.filter((f) => f.path !== pick.path && (!home || f.path.startsWith(`${home}/`)));
    return { status: 'found', path: pick.path, text, extras: beside.length, scripts: beside.length > 0 && beside.every((f) => SCRIPT_RE.test(f.path)) };
  } catch { return { status: 'failed' }; } finally { clearTimeout(timer); }
}
