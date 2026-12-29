// The billing routes: Stripe Checkout and its success landing, Stripe Connect onboarding for referral payouts, the
// Stripe webhook and the Resend bounce webhook. Moved out of index.mjs at the 900-line limit (owner, 2026-09-30).
// index.mjs calls handleBillingRoutes at the point in its router where these checks stood.

import { verifySession, readSessionCookie } from './session.mjs';
import { resolveCustomerId } from './checkout.mjs';
import { startOnboarding } from './connect.mjs';
import { verifyStripeSignature, isDuplicateEvent, markEventSeen, handleStripeEvent } from './webhook.mjs';
import { verifyResendSignature, handleResendBounceEvent } from './resend-webhook.mjs'; // sow-324: auto-unsubscribe on email bounce
import { freezeAndPersist } from './conversion-snapshot-store.mjs'; // SOW-059 P1c-B: freeze the attribution at conversion
import { requireOrigin } from './csrf.mjs'; // sow-158 Phase 1b: Origin-only for form-POST routes
import { json, redirect, clientsFromEnv } from './route-helpers.mjs';

// sow-510: MEMBERSHIPS ARE NOT SOLD. The subscription checkout used to be here, and an active subscription used to make
// an account a member. The address still answers, so an old page or bookmark is told rather than given a 404, and
// somebody returning from an old Stripe page lands on their account. Donations get their own routes.
const checkoutRetired = () => json({ error: 'memberships_not_sold', message: 'GBTI Network does not sell memberships. People are invited, or submit a project they made.' }, 410);

// SOW-007: Stripe Connect Express onboarding for referral payouts. Gated behind REFERRAL_ENABLED (an
// env flag the owner sets to mirror house/referral-config.yml `enabled` when the feature goes live), so
// the onboarding entry point stays dark until referrals are advertised. Both /start (a POST from the
// account page) and /refresh (Stripe's redirect when an Account Link expires) mint a fresh onboarding
// link for the session's own customer. Fail closed: no session or no customer means no onboarding.
async function handleConnectOnboard(request, env) {
  if (env.REFERRAL_ENABLED !== 'true') return json({ error: 'referral_disabled' }, 403);
  // Same shape as /checkout: cookie-authenticated, state-changing, reached without the CSRF choke point.
  const origin = requireOrigin(request, env);
  if (!origin.ok) return json(origin.body, origin.status);
  const session = await verifySession(readSessionCookie(request.headers.get('Cookie')), env.SESSION_SECRET);
  if (!session) return json({ error: 'no_session' }, 401);

  const { stripe } = clientsFromEnv(env);
  const customerId = await resolveCustomerId({ githubId: session.github_id, kv: env.SIGNUP_KV, stripe });
  if (!customerId) return json({ error: 'no_customer' }, 409); // fail closed
  const customer = await stripe.getCustomer(customerId);

  const { url } = await startOnboarding({ stripe, customer, email: customer.email, baseUrl: env.PUBLIC_BASE_URL });
  return redirect(url);
}

// The return_url after onboarding finishes (or the referrer backs out). Onboarding completeness is
// verified server-side by the payout job (it reads the Connect account's payouts_enabled), so here we
// only need to land the browser somewhere sane.
async function handleConnectReturn(request, env) {
  return redirect(`${env.SITE_BASE_URL}/account?connect=done`);
}

async function handleWebhook(request, env) {
  const payload = await request.text();
  const event = await verifyStripeSignature({
    payload,
    signature: request.headers.get('Stripe-Signature'),
    secret: env.STRIPE_WEBHOOK_SECRET,
  });
  if (!event) return json({ error: 'invalid_signature' }, 400); // fail closed

  // FIX 2: check-seen BEFORE processing (return early on a true duplicate), but persist the seen-mark
  // ONLY AFTER the handler succeeds. If the handler throws (for example a transient Discord failure),
  // we do NOT mark the event seen and we return a non-2xx so Stripe retries; the retry then re-runs
  // the idempotent handler.
  if (await isDuplicateEvent({ kv: env.SIGNUP_KV, eventId: event.id })) {
    return json({ ok: true, duplicate: true });
  }

  const { stripe } = clientsFromEnv(env);
  let summary;
  try {
    summary = await handleStripeEvent({
      event,
      stripe,
      // SOW-059 P1c-B: at a first payment, freeze + persist the attribution snapshot (flag-gated + idempotent).
      onConversion: async ({ customer, conversionAt }) => {
        await freezeAndPersist({ env, customer, conversionAt });
      },
    });
  } catch (err) {
    // Do NOT mark the event seen. Return non-2xx so Stripe retries the delivery; the idempotent
    // handler re-runs on the next attempt. Fail closed: no seen-mark is persisted on a failed handler.
    console.error('webhook handler failed', event.id, err?.message);
    return json({ error: 'handler_failed' }, 500);
  }

  // Handler succeeded: now it is safe to record the event id so future retries short-circuit.
  await markEventSeen({ kv: env.SIGNUP_KV, eventId: event.id });
  return json({ ok: true, summary });
}

// sow-324: the Resend bounce/complaint webhook. Mirrors handleWebhook: verify the svix signature over the raw
// body BEFORE parsing, fail closed, dedupe on the svix id, and mark the event seen only after the handler
// succeeds so a transient failure is retried rather than dropped. A permanent bounce or a spam complaint writes
// the same suppression marker a one-click unsubscribe writes, so the drain skips the address on every send.
async function handleResendWebhook(request, env) {
  const payload = await request.text();
  const svixId = request.headers.get('svix-id');
  const event = await verifyResendSignature({
    id: svixId,
    timestamp: request.headers.get('svix-timestamp'),
    signatureHeader: request.headers.get('svix-signature'),
    secret: env.RESEND_WEBHOOK_SECRET,
    body: payload,
  });
  // Fail closed. This is also the state before the owner provisions RESEND_WEBHOOK_SECRET, so the route is inert
  // until then and safe to ship first.
  if (!event) return json({ error: 'invalid_signature' }, 400);

  if (await isDuplicateEvent({ kv: env.SIGNUP_KV, eventId: svixId })) {
    return json({ ok: true, duplicate: true });
  }

  let summary;
  try {
    summary = await handleResendBounceEvent({ event, kv: env.SIGNUP_KV, secret: env.MAIL_SUPPRESS_KEY });
  } catch (err) {
    console.error('resend webhook handler failed', svixId, err?.message);
    return json({ error: 'handler_failed' }, 500);
  }

  await markEventSeen({ kv: env.SIGNUP_KV, eventId: svixId });
  return json({ ok: true, summary });
}

/**
 * The checkout, referral payout and webhook checks from the router, in the order they stood there. Returns the
 * Response for a path and method this group serves, or null so the router goes on to its next check.
 */
export async function handleBillingRoutes(request, env, ctx, { pathname, method }) {
  if (method === 'POST' && pathname === '/checkout') return checkoutRetired();
  if (method === 'GET' && pathname === '/checkout/success') return redirect(`${env.SITE_BASE_URL}/account/`);

  if (method === 'POST' && pathname === '/referral/connect/start') return await handleConnectOnboard(request, env);
  if (method === 'GET' && pathname === '/referral/connect/refresh') return await handleConnectOnboard(request, env);
  if (method === 'GET' && pathname === '/referral/connect/return') return await handleConnectReturn(request, env);

  if (method === 'POST' && pathname === '/webhook') return await handleWebhook(request, env);
  if (method === 'POST' && pathname === '/resend/webhook') return await handleResendWebhook(request, env); // sow-324: auto-unsubscribe on bounce
  return null;
}
