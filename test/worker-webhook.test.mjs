// Tests the signup Worker's Stripe webhook handling (SOW-002): the dedupe split (FIX 2), the SOW-059 conversion
// freeze on a first invoice, and that no payment event touches a Discord role or anybody's membership (sow-510). No network, no secrets: in-memory fakes for KV
// and the injected Stripe / Discord clients. Split out of test/worker.test.mjs at the 900-line limit (owner,
// 2026-09-30); the shared fixtures live in test/lib/worker-fixtures.mjs. The entrypoint's bad-signature rejection
// stays in test/worker.test.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { isDuplicateEvent, markEventSeen, handleStripeEvent } from '../workers/signup/webhook.mjs';
import { fakeKv } from './lib/worker-fixtures.mjs';

// ---------------------------------------------------------------------------
// Webhook dedupe split (FIX 2) and renewal no-op (FIX 3)
// ---------------------------------------------------------------------------

/** A Discord client that fails the test if anything here touches it. */
const noDiscord = new Proxy({}, { get: () => () => { throw new Error('a payment event must not touch Discord'); } });

/** Fake Stripe client returning a fixed customer for getCustomer (the webhook reverse lookup). */
function fakeWebhookStripe(metadata) {
  return {
    async getCustomer() {
      return { id: 'cus_x', metadata };
    },
  };
}

test('isDuplicateEvent only READS (does not mark); markEventSeen persists separately (FIX 2)', async () => {
  const kv = fakeKv();
  // First check: not seen yet, and crucially NOT marked by the read.
  assert.equal(await isDuplicateEvent({ kv, eventId: 'evt_42' }), false);
  assert.equal(kv.store.has('evt:evt_42'), false, 'isDuplicateEvent must not write a seen-mark');
  // A second check still reports not-seen (a transient handler failure can safely re-process).
  assert.equal(await isDuplicateEvent({ kv, eventId: 'evt_42' }), false);
  // Only after the handler succeeds do we mark it; subsequent checks then report duplicate.
  assert.equal(await markEventSeen({ kv, eventId: 'evt_42' }), true);
  assert.equal(kv.store.get('evt:evt_42'), '1');
  assert.equal(await isDuplicateEvent({ kv, eventId: 'evt_42' }), true);
});

const invoice = (over = {}, created = 1700) => ({ type: 'invoice.payment_succeeded', created, data: { object: { customer: 'cus_x', billing_reason: 'subscription_create', ...over } } });
const run = (event, metadata, onConversion) => handleStripeEvent({ event, stripe: fakeWebhookStripe(metadata), discord: noDiscord, onConversion });

test('SOW-059 P1c-B: the FIRST invoice fires onConversion once, with paid_at as the conversion time', async () => {
  const seen = [];
  const summary = await run(invoice({ status_transitions: { paid_at: 1500 } }), { discord_user_id: 'd-1', github_id: '5', touch_session: 'x' }, async (a) => { seen.push(a); });
  assert.match(summary, /snapshot recorded/);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].githubId, '5');
  assert.equal(seen[0].conversionAt, 1500 * 1000); // paid_at (ms), not event.created, not now
  assert.equal(seen[0].customer.metadata.touch_session, 'x');
});

test('SOW-059 P1c-B: a snapshot that cannot be written never fails the webhook', async () => {
  assert.match(await run(invoice(), { github_id: '5' }, async () => { throw new Error('kv down'); }), /recorded/);
});

test('SOW-059 P1c-B: a renewal records nothing (only the first invoice does)', async () => {
  let fired = false;
  assert.match(await run(invoice({ billing_reason: 'subscription_cycle' }), { discord_user_id: 'd-1', github_id: '5' }, async () => { fired = true; }), /renewal/);
  assert.equal(fired, false);
});

test('sow-510: no payment event gives, takes or changes a role: not a first payment, a failure, or a subscription ending', async () => {
  for (const type of ['invoice.payment_succeeded', 'invoice.payment_failed', 'customer.subscription.deleted', 'customer.subscription.updated', 'customer.subscription.created', 'checkout.session.completed']) {
    const event = { ...invoice(), type };
    assert.ok(await run(event, { discord_user_id: 'd-1', github_id: '5' }, async () => {}), type); // noDiscord throws on any touch
  }
});
