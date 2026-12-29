// SOW-061 P1: the pure usage-analytics tier bucket + event vocabulary. No IO. The bucket must follow the SAME
// precedence as the real gate (ban > staff > member grant), so the analytics cohort never drifts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usageBucket, overridesFromMirror, isUsageEvent, USAGE_EVENTS, USAGE_BUCKETS } from '../membership/usage-bucket.mjs';

// The mirror section shapes match the gate's (see test/worker-membership-content.test.mjs freshMirror).
const mirror = (over = {}) => ({ roles: over.roles ?? {}, bans: over.bans ?? { bans: [] }, grandfathered: over.grandfathered ?? { grandfathered: [] } });

const maps = (over) => overridesFromMirror(mirror(over));

test('no github_id (no/invalid token) -> anonymous', () => {
  assert.equal(usageBucket({ githubId: null, overrides: maps() }), 'anonymous');
  assert.equal(usageBucket(), 'anonymous');
});

test('ban, then staff, then a grant; everybody else who signed in is none', () => {
  assert.equal(usageBucket({ githubId: '1', overrides: maps({ bans: { bans: [{ github_id: '1' }] }, grandfathered: { grandfathered: [{ github_id: '1' }] } }) }), 'banned');
  assert.equal(usageBucket({ githubId: '2', overrides: maps({ roles: { admins: [{ github_id: '2' }] } }) }), 'paid');
  assert.equal(usageBucket({ githubId: '3', overrides: maps({ grandfathered: { grandfathered: [{ github_id: '3' }] } }) }), 'paid');
  assert.equal(usageBucket({ githubId: '4', grant: { life: true }, overrides: maps() }), 'paid', 'accepted today, not on the list yet');
  assert.equal(usageBucket({ githubId: '9', overrides: maps() }), 'none');
});

test('with no list to read, an own grant still counts and anybody else is unknown', () => {
  assert.equal(usageBucket({ githubId: '4', grant: { life: true } }), 'paid');
  assert.equal(usageBucket({ githubId: '4', grant: { until: '2020-01-01' } }), 'unknown');
  assert.equal(usageBucket({ githubId: '9' }), 'unknown');
});

test('overridesFromMirror returns null on a missing/incomplete mirror (the caller then says it could not look)', () => {
  assert.equal(overridesFromMirror(null), null);
  assert.equal(overridesFromMirror({ bans: { bans: [] } }), null); // missing roles + grandfathered
  assert.ok(overridesFromMirror(mirror())); // complete -> maps
});

test('the event vocabulary is closed', () => {
  assert.equal(isUsageEvent('status_check'), true);
  assert.equal(isUsageEvent('publish_attempt'), true);
  assert.equal(isUsageEvent('nope'), false);
  assert.equal(isUsageEvent(''), false);
  assert.deepEqual([...USAGE_EVENTS].sort(), ['browse_activity', 'follow', 'news_view', 'publish_attempt', 'save', 'status_check']);
});

test('every produced bucket is in the closed tier vocabulary', () => {
  for (const b of [usageBucket(), usageBucket({ githubId: '1' }), usageBucket({ githubId: '1', overrides: maps() }), usageBucket({ githubId: '1', grant: { life: true } }),
    usageBucket({ githubId: '1', overrides: maps({ bans: { bans: [{ github_id: '1' }] } }) })]) assert.ok(USAGE_BUCKETS.includes(b), `${b} is a known bucket`);
});
