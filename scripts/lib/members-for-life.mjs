// sow-510 phase 1: turn every membership that has an end date into one that has none. Run once, by hand, through
// .github/workflows/members-for-life.yml (scripts/members-for-life.mjs is the command). Reports until told to apply.
//
// Owner, 2026-12-16: "Members for life. Invitation free years, coupon years and the co-op group all lose their end dates.
// Bans stand."
//
// A membership is stored twice, and BOTH copies lose their date here: the entry on the member list every gate reads
// (`overrides:mirror`, section `grandfathered`), and the account's own grant (`coupon-grant:<id>`). The `redemption:`
// records keep theirs: they are the history of what each person was promised, and nothing derives a date from them.
//
// IT LOGS COUNTS AND NEVER A PERSON. The workflow's log is public, because the repository is.

import { bansFromParsed, isBanned, grandfatherActive, grandfathersFromParsed } from '../../membership/overrides-core.mjs';
import { memberGrantLive, grantForLife } from '../../membership/member-grant.mjs';
import { listKvByPrefix, putKvValue } from './kv-rest.mjs';
import { readOverridesMirrorRest, OVERRIDES_KV_KEY } from './kv-mirror.mjs';
import { takeBackup } from './kv-backup.mjs';

export const GRANT_PREFIX = 'coupon-grant:';
const hasDate = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const entriesOf = (mirror) => (Array.isArray(mirror?.grandfathered?.grandfathered) ? mirror.grandfathered.grandfathered : []);

/**
 * What would change, as a pure function of the two stores. Nothing that is not a live membership today is touched: a
 * banned account stays exactly as it is, a grant that already ended is not brought back, and a record that cannot be read
 * is counted, never repaired.
 */
export function planForLife({ mirror, grants = [], now = new Date() } = {}) {
  const bans = bansFromParsed(mirror?.bans);
  const list = grandfathersFromParsed(mirror?.grandfathered);
  const skipped = { banned: 0, ended: 0, damaged: 0 };
  const skip = (id, live, until) => {
    if (isBanned(id, bans)) { skipped.banned += 1; return true; }
    if (live) return false;
    skipped[Number.isNaN(new Date(until).getTime()) ? 'damaged' : 'ended'] += 1;
    return true;
  };

  let entries = 0;
  const nextList = entriesOf(mirror).map((e) => {
    if (!hasDate(e?.until) || skip(String(e.github_id), grandfatherActive(e.github_id, list, now), e.until)) return e;
    entries += 1;
    const { until: _until, ...rest } = e;
    return rest;
  });

  const writes = [];
  for (const { key, value } of grants) {
    if (value?.life === true) continue;
    if (skip(key.slice(GRANT_PREFIX.length), memberGrantLive(value, now), value?.until)) continue;
    writes.push({ key, value: grantForLife(value) });
  }
  return {
    members: list.size, entries, writes, skipped,
    nextMirror: entries ? { ...mirror, grandfathered: { ...mirror.grandfathered, grandfathered: nextList } } : mirror,
  };
}

/** Subscriptions Stripe would still charge for. After this release they make nobody a member, so there must be none. */
export async function liveSubscriptions(stripe) {
  let n = 0;
  for await (const c of stripe.listCustomers()) {
    for (const s of c?.subscriptions?.data ?? []) if (!['canceled', 'incomplete_expired'].includes(s.status)) n += 1;
  }
  return n;
}

const readBoth = async ({ env, fetchImpl }) => {
  const m = await readOverridesMirrorRest({ env, fetchImpl });
  if (!m.available || !m.mirror?.generatedAt || !Array.isArray(m.mirror?.grandfathered?.grandfathered) || !m.mirror?.bans) {
    throw new Error(`the member list could not be read (${m.reason || 'malformed'}); nothing was changed`);
  }
  const g = await listKvByPrefix({ prefix: GRANT_PREFIX, env, fetchImpl });
  if (!g.available || g.dropped) throw new Error(`the grants could not all be read (${g.reason || `${g.dropped} unreadable`}); nothing was changed`);
  return { mirror: m.mirror, grants: g.entries };
};

/**
 * Report, and with `apply` convert. `expect` is the number of dated entries the last report showed: applying against a
 * number that has moved is refused, so what is applied is what somebody looked at. Throws rather than half finish: the
 * backup is taken first, the grants go before the list (either copy alone keeps a person a member), and both are read
 * back. Running it again changes nothing.
 */
export async function membersForLife({
  apply = false, expect = null, env = process.env, fetchImpl = globalThis.fetch, now = new Date(), log = console.log,
  backup = takeBackup, wait = (ms) => new Promise((r) => { setTimeout(r, ms); }), subscriptions = 0,
} = {}) {
  const plan = planForLife({ ...(await readBoth({ env, fetchImpl })), now });
  const { banned, ended, damaged } = plan.skipped;
  log(`members-for-life: ${plan.members} on the member list; ${plan.entries} with an end date to remove; ${plan.writes.length} own grants to convert.`);
  log(`members-for-life: left alone: ${banned} banned, ${ended} already ended, ${damaged} damaged. Live subscriptions: ${subscriptions}.`);
  if (!apply) { log('members-for-life: REPORT ONLY, nothing was changed.'); return { applied: false, ...plan }; }

  if (subscriptions > 0) throw new Error('somebody still has a subscription, so nothing was changed. Ask the owner first.');
  if (Number(expect) !== plan.entries) throw new Error(`expected ${expect} dated entries and found ${plan.entries}, so nothing was changed. Run the report again.`);
  if (!plan.entries && !plan.writes.length) { log('members-for-life: nothing to do.'); return { applied: true, ...plan }; }

  const saved = await backup({ env, fetchImpl, now });
  if (!saved.stored) throw new Error(`the backup was not stored (${saved.reason}), so nothing was changed.`);
  log(`members-for-life: backed up ${saved.count} records first (${saved.key}).`);

  for (const w of plan.writes) await putKvValue({ key: w.key, value: JSON.stringify(w.value), env, fetchImpl });
  if (plan.entries) await putKvValue({ key: OVERRIDES_KV_KEY, value: JSON.stringify(plan.nextMirror), env, fetchImpl });

  // A read just after a write can still answer with the old value, so a mismatch is asked about again before it counts.
  for (let i = 0; ; i += 1) {
    const after = planForLife({ ...(await readBoth({ env, fetchImpl })), now });
    if (!after.entries && !after.writes.length && after.members === plan.members) break;
    if (i >= 8) throw new Error(`read back ${after.entries} dated entries, ${after.writes.length} dated grants and ${after.members} members; restore ${saved.key} if anything is wrong.`);
    await wait(8000);
  }
  log(`members-for-life: done and read back. ${plan.members} members, none with an end date.`);
  return { applied: true, backupKey: saved.key, ...plan };
}
