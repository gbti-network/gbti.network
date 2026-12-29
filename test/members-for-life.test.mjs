// sow-510 phase 1: the conversion that removes every membership's end date (scripts/lib/members-for-life.mjs). An in-memory
// store behind the same REST calls the real run makes; no network, no secrets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planForLife, membersForLife, liveSubscriptions, GRANT_PREFIX } from '../scripts/lib/members-for-life.mjs';
import { effectiveStatus, bansFromParsed, grandfathersFromParsed, rolesFromParsed } from '../membership/overrides-core.mjs';

const NOW = new Date('2026-12-29T12:00:00Z');
const env = { CF_ACCOUNT_ID: 'a', CF_KV_NAMESPACE_ID: 'n', CF_API_TOKEN: 't', KV_BACKUP_KEY: 'k' };
const YEAR = '2027-09-01T00:00:00.000Z';

const world = () => ({
  'overrides:mirror': {
    generatedAt: NOW.toISOString(),
    roles: { superadmins: [{ github_id: '1' }] },
    bans: { bans: [{ github_id: '9', source: 'kv' }] },
    grandfathered: { grandfathered: [
      { github_id: '10', login: 'coop', reason: 'co-op' },
      { github_id: '11', login: 'year', reason: 'coupon:AAA', until: YEAR, tier: 'member', source: 'kv' },
      { github_id: '12', reason: 'coupon:BBB', until: '2026-01-01T00:00:00.000Z', source: 'kv' },
      { github_id: '13', reason: 'coupon:CCC', until: 'garbage', source: 'kv' },
      { github_id: '9', reason: 'coupon:DDD', until: YEAR, source: 'kv' },
    ] },
  },
  'coupon-grant:11': { code: 'AAA', redeemedAt: '2026-09-01T00:00:00.000Z', until: YEAR, tier: 'member' },
  'coupon-grant:9': { code: 'DDD', until: YEAR },
  'coupon-grant:14': { code: 'EEE', life: true },
});

function kvFetch(store, { stale = 0 } = {}) {
  const puts = [];
  let old = null;
  let staleLeft = stale;
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/keys')) {
      const p = u.searchParams.get('prefix');
      return { ok: true, status: 200, json: async () => ({ result: Object.keys(store).filter((k) => k.startsWith(p)).map((name) => ({ name })), result_info: {} }) };
    }
    const key = decodeURIComponent(u.pathname.split('/values/')[1]);
    if (init.method === 'PUT') { if (key === 'overrides:mirror') old = store[key]; puts.push(key); store[key] = JSON.parse(init.body); return { ok: true, status: 200 }; }
    let v = store[key];
    if (key === 'overrides:mirror' && old && staleLeft > 0) { staleLeft -= 1; v = old; }
    if (v === undefined) return { ok: false, status: 404 };
    return { ok: true, status: 200, json: async () => structuredClone(v), text: async () => JSON.stringify(v) };
  };
  return { fetchImpl, puts };
}
const opts = (over = {}) => ({ env, now: NOW, log: () => {}, wait: async () => {}, backup: async () => ({ stored: true, key: 'backup:x', count: 3 }), ...over });
const statusIn = (store, id) => {
  const m = store['overrides:mirror'];
  return effectiveStatus(id, store[`${GRANT_PREFIX}${id}`] ?? null, { bans: bansFromParsed(m.bans), roles: rolesFromParsed(m.roles), grandfathers: grandfathersFromParsed(m.grandfathered) }, new Date('2030-01-01T00:00:00Z')).status;
};

test('the report counts what would change and writes nothing', async () => {
  const store = world();
  const before = structuredClone(store);
  const { fetchImpl, puts } = kvFetch(store);
  const r = await membersForLife(opts({ fetchImpl }));
  assert.equal(r.applied, false);
  assert.equal(r.members, 5);
  assert.equal(r.entries, 1);
  assert.equal(r.writes.length, 1);
  assert.deepEqual(r.skipped, { banned: 2, ended: 1, damaged: 1 });
  assert.deepEqual(puts, []);
  assert.deepEqual(store, before);
});

test('applied, a member with a year is a member in 2030, and nobody else changes', async () => {
  const store = world();
  const before = world();
  const { fetchImpl } = kvFetch(store);
  await membersForLife(opts({ fetchImpl, apply: true, expect: 1 }));
  assert.equal(statusIn(before, '11'), 'none', 'the control: before this, the year runs out');
  assert.equal(statusIn(store, '11'), 'paid');
  assert.equal(statusIn(store, '10'), 'paid');
  assert.equal(statusIn(store, '9'), 'banned', 'a ban still wins');
  assert.equal(statusIn(store, '12'), 'none', 'a grant that had ended is not brought back');
  assert.equal(statusIn(store, '13'), 'none', 'a damaged grant is not repaired');
  const list = store['overrides:mirror'].grandfathered.grandfathered;
  assert.deepEqual(list[1], { github_id: '11', login: 'year', reason: 'coupon:AAA', tier: 'member', source: 'kv' }, 'where they came from is kept');
  assert.deepEqual(list.filter((_, i) => i !== 1), before['overrides:mirror'].grandfathered.grandfathered.filter((_, i) => i !== 1));
  assert.deepEqual(store['coupon-grant:9'], before['coupon-grant:9']);
  assert.equal(store['overrides:mirror'].generatedAt, before['overrides:mirror'].generatedAt, 'the freshness mark belongs to the sync');
});

test('a second run changes nothing', async () => {
  const store = world();
  await membersForLife(opts({ fetchImpl: kvFetch(store).fetchImpl, apply: true, expect: 1 }));
  const once = structuredClone(store);
  const again = kvFetch(store);
  let backups = 0;
  await membersForLife(opts({ fetchImpl: again.fetchImpl, apply: true, expect: 0, backup: async () => { backups += 1; return { stored: true }; } }));
  assert.deepEqual(again.puts, []);
  assert.equal(backups, 0);
  assert.deepEqual(store, once);
});

test('it refuses, with nothing written, when anything is not as it was read', async () => {
  const cases = [
    ['the number moved', { expect: 2 }, /expected 2/],
    ['a subscription exists', { expect: 1, subscriptions: 1 }, /subscription/],
    ['the backup failed', { expect: 1, backup: async () => ({ stored: false, reason: 'no key' }) }, /backup/],
  ];
  for (const [name, over, re] of cases) {
    const store = world();
    const { fetchImpl, puts } = kvFetch(store);
    await assert.rejects(membersForLife(opts({ fetchImpl, apply: true, ...over })), re, name);
    assert.deepEqual(puts, [], name);
  }
  const noList = world(); delete noList['overrides:mirror'];
  await assert.rejects(membersForLife(opts({ fetchImpl: kvFetch(noList).fetchImpl, apply: true, expect: 0 })), /could not be read/);
});

test('an old answer just after the write is asked about again, and one that never changes is an error', async () => {
  await membersForLife(opts({ fetchImpl: kvFetch(world(), { stale: 3 }).fetchImpl, apply: true, expect: 1 }));
  await assert.rejects(membersForLife(opts({ fetchImpl: kvFetch(world(), { stale: 99 }).fetchImpl, apply: true, expect: 1 })), /restore backup:x/);
});

test('the log names nobody', async () => {
  const lines = [];
  await membersForLife(opts({ fetchImpl: kvFetch(world()).fetchImpl, apply: true, expect: 1, log: (l) => lines.push(l) }));
  assert.doesNotMatch(lines.join('\n'), /coop|year|AAA|\b1[0-4]\b on|github/i);
});

test('subscriptions still being charged are counted, ended ones are not', async () => {
  const stripe = { async* listCustomers() { yield { subscriptions: { data: [{ status: 'active' }, { status: 'canceled' }] } }; yield { subscriptions: { data: [{ status: 'past_due' }] } }; yield {}; } };
  assert.equal(await liveSubscriptions(stripe), 2);
});

test('planForLife on an empty store plans nothing', () => {
  const p = planForLife({ mirror: { grandfathered: { grandfathered: [] }, bans: {} }, now: NOW });
  assert.equal(p.entries + p.writes.length, 0);
});
