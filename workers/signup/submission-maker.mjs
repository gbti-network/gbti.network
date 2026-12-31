// sow-510: does the GitHub account on a submission own, or contribute to, the repository it links? A HINT FOR THE
// REVIEWER, never a decision. Anybody can type anybody's account name, so a match does not prove who sent the form. What
// proves it is the claim: an invitation tied to that account opens for nobody else. The case this catches is the other
// one, somebody sending a repository that is not theirs under their own name.
//
// Only github.com repositories can be asked about. Everything else, and every failure, is `unchecked` with the reason,
// so "could not look" never reads as "looked and found nothing". Never throws, and gives up after a few seconds: a
// maker is waiting for the form to answer.

import { getInstallationToken } from './github-app.mjs';

const API = 'https://api.github.com';
const TIMEOUT_MS = 4000;
const NAME = /^[A-Za-z0-9_.-]{1,100}$/;

/** `{ owner, repo }` of a github.com repository address, or null. */
export function githubRepoOf(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.hostname.replace(/^www\./, '').toLowerCase() !== 'github.com') return null;
  const [owner, name] = u.pathname.split('/').filter(Boolean);
  const repo = String(name || '').replace(/\.git$/, '');
  return owner && repo && NAME.test(owner) && NAME.test(repo) && !/^\.+$/.test(repo) ? { owner, repo } : null;
}

/** A GET against the GitHub API with our App's token when there is one. A public repository reads without. */
export async function githubGet(env, { fetchImpl, getToken, kv, signal }) {
  let token = null;
  try { token = await getToken(env, { fetchImpl, kv }); } catch { token = null; }
  return (path) => fetchImpl(API + path, {
    signal,
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'gbti-network-signup', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
}

/**
 * What GitHub says a PUBLIC repository is called and does, as `{ name, description, image }`, or null. The prefill asks
 * here first: github.com turns away some of the Worker's page fetches (seen live on 2026-12-27, about one in five), and
 * a repository is the likeliest link on the form.
 *
 * `private === false` IS THE GUARD. Our token can read our own private repositories, and this answers an anonymous
 * visitor, so anything not stated to be public is treated as not there.
 */
export async function githubRepoCard(env, url, { fetchImpl = globalThis.fetch, getToken = getInstallationToken, kv = env?.SIGNUP_KV, signal } = {}) {
  const at = githubRepoOf(url);
  if (!at) return null;
  try {
    const get = await githubGet(env, { fetchImpl, getToken, kv, signal });
    const res = await get(`/repos/${at.owner}/${at.repo}`);
    if (!res.ok) return null;
    const r = await res.json();
    if (r?.private !== false || !r.name) return null;
    return { name: String(r.name), description: String(r.description || ''), image: `https://opengraph.githubassets.com/1/${at.owner}/${at.repo}` };
  } catch { return null; }
}

/** `{ status: 'owner' | 'fork' | 'contributor' | 'none' | 'unchecked', why? }`. The words are makerCheckText's. */
export async function checkMaker(env, { url, github } = {}, { fetchImpl = globalThis.fetch, getToken = getInstallationToken, kv = env?.SIGNUP_KV, timeoutMs = TIMEOUT_MS } = {}) {
  const unchecked = (why) => ({ status: 'unchecked', why });
  const at = githubRepoOf(url);
  if (!at) return unchecked('not_a_repository');
  if (!github) return unchecked('no_account');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const get = await githubGet(env, { fetchImpl, getToken, kv, signal: controller.signal });
    const res = await get(`/repos/${at.owner}/${at.repo}`);
    if (res.status === 404) return unchecked('no_repository');
    if (!res.ok) return unchecked('failed');
    const repo = await res.json();
    if (String(repo?.owner?.login || '').toLowerCase() === String(github).toLowerCase()) return { status: repo.fork === true ? 'fork' : 'owner' };
    const commits = await get(`/repos/${at.owner}/${at.repo}/commits?author=${encodeURIComponent(github)}&per_page=1`);
    if (!commits.ok) return unchecked('failed');
    const list = await commits.json();
    if (!Array.isArray(list)) return unchecked('failed');
    return { status: list.length ? 'contributor' : 'none' };
  } catch { return unchecked('failed'); } finally { clearTimeout(timer); }
}
