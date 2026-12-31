// sow-510 right-to-erasure for the projects a member once submitted through /submit-project/ (`submission:<id>`).
//
// A submission is made without signing in, so no record carries a github_id. The person is found by any of these marks:
//   - the ADDRESS: the record holds mailHash(address), the same keyed hash the digest's subscriber keys use, so the
//     hashes of this member's own subscriber records match it, and so does the hash of their Stripe address;
//   - the GITHUB NAME they gave, compared with the login their Stripe record or members folder carries;
//   - the PREPARED LISTING it was accepted into, when that listing is tied to or claimed by them.
// An article has no listing. It records who JOINED through its invitation, which is a fourth mark and an exact one.
// The listing mark is read from invite-listing:*, which the `prepared-listings` step changes, so this runs BEFORE it.
//
// Fails like its neighbours: a record or a scan that could not be read is reported as INCOMPLETE, never as "none found".

import { SUBMISSION_PREFIX } from '../../membership/project-submission.mjs';
import { LISTING_KEY_PREFIX } from '../../membership/prepared-listings.mjs';
import { mailHash } from '../../membership/mail-suppress.mjs';
import { findMemberSubscriberHashes } from './erase-mail.mjs';
import * as kvRest from './kv-rest.mjs';

export async function eraseSubmissions({ githubId, username = null, stripe = null, env = process.env, fetchImpl = globalThis.fetch, kvOps = null } = {}) {
  if (!githubId) throw new Error('a github_id is required');
  const { listKvByPrefix, deleteKvKey, kvRestShim } = { ...kvRest, ...(kvOps || {}) };
  const id = String(githubId);
  const subs = await listKvByPrefix({ prefix: SUBMISSION_PREFIX, env, fetchImpl });
  if (!subs.available) return { skipped: true, reason: subs.reason };
  let unreadable = subs.unreadable || 0;
  const scanned = subs.keys.length;
  if (!scanned) return { matched: 0, scanned: 0 };

  const problems = [];
  let customer = null;
  if (stripe) {
    try { customer = await stripe.findCustomerByGithubId(id); } catch (e) { problems.push(`Stripe lookup failed: ${e?.message || e}`); }
  }
  const hashes = new Set();
  const scan = await findMemberSubscriberHashes(kvRestShim({ env, fetchImpl }), { githubId: id, customerId: customer?.id ?? null });
  for (const h of scan.hashes) hashes.add(h);
  if (!scan.ok || scan.truncated) problems.push(scan.error || 'the subscriber scan was cut short');
  if (env.MAIL_SUPPRESS_KEY && customer?.email) {
    const h = await mailHash(env.MAIL_SUPPRESS_KEY, customer.email);
    if (h) hashes.add(h);
  }
  const names = new Set([customer?.metadata?.github_login, username].filter(Boolean).map((s) => String(s).toLowerCase()));

  const listings = await listKvByPrefix({ prefix: LISTING_KEY_PREFIX, env, fetchImpl });
  unreadable += listings.unreadable || 0;
  const mine = new Set();
  for (const { value: l } of listings.entries ?? []) {
    if (l && [l.boundGithubId, l.claimedBy, l.claimPendingBy].some((v) => v != null && String(v) === id)) mine.add(String(l.id));
  }

  let matched = 0; // the audit summary reads `matched` as "deleted" or "skipped"
  for (const { key, value: r } of subs.entries ?? []) {
    if (!r) continue;
    const hit = (r.emailHash && hashes.has(r.emailHash)) || (r.github && names.has(String(r.github).toLowerCase())) || (r.listingId && mine.has(String(r.listingId))) || (r.joinedBy && String(r.joinedBy) === id);
    if (!hit) continue;
    await deleteKvKey({ key, env, fetchImpl });
    matched += 1;
  }
  if (unreadable) problems.push(`${unreadable} record(s) could not be read`);
  return { matched, scanned, ...(problems.length ? { incomplete: true, unreadable, reason: problems.join('; ') } : {}) };
}
