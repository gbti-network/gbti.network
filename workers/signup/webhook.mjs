// OPTIONAL Stripe webhook (membership-and-access.md section 3). It verifies the Stripe signature manually (Web Crypto,
// no SDK), dedupes by event id, and is idempotent. It NEVER trusts the payload before the signature verifies.
//
// sow-510: A PAYMENT DECIDES NOTHING ABOUT MEMBERSHIP, so no event here gives or takes a Discord role, and a subscription
// ending unpublishes nothing. A donor whose repeating gift stops is exactly as much a member as they were before.
//
// Stripe signs the webhook with a header of the form:  t=<unix>,v1=<hexHmac>[,v0=...]
// The signed payload is `${t}.${rawBody}`; the HMAC is SHA-256 keyed by STRIPE_WEBHOOK_SECRET, hex.
// We reject stale timestamps (replay defense) and compare in constant time.
//
// Event handling:
//   invoice.payment_succeeded (first)  -> freeze the attribution snapshot (SOW-059; inert while its flag is off)
//   everything else                    -> ignored

const enc = new TextEncoder();

/** Constant-time compare of two equal-length hex strings. */
function timingSafeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function bytesToHex(buf) {
  const bytes = new Uint8Array(buf);
  let hex = '';
  for (const b of bytes) hex += b.toString(16).padStart(2, '0');
  return hex;
}

/** Parse the Stripe-Signature header into { t, v1: [..] }. Returns null if malformed. */
export function parseStripeSignatureHeader(header) {
  if (typeof header !== 'string') return null;
  let t = null;
  const v1 = [];
  for (const part of header.split(',')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k === 't') t = v;
    else if (k === 'v1') v1.push(v);
  }
  if (t === null || v1.length === 0) return null;
  return { t, v1 };
}

async function hmacSha256Hex(secret, message) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return bytesToHex(sig);
}

/**
 * Verify a Stripe webhook signature over the RAW request body. Returns the parsed event object on
 * success, or null on any failure (bad signature, stale timestamp, malformed header or body). Fail
 * closed: a null result means "do not act on this request".
 *
 * @param {object} a
 * @param {string} a.payload       the raw request body text (verify before JSON.parse).
 * @param {string} a.signature     the Stripe-Signature header value.
 * @param {string} a.secret        STRIPE_WEBHOOK_SECRET.
 * @param {number} [a.toleranceSeconds]  max age of t (default 300 = 5 minutes).
 * @param {number} [a.now]         epoch ms, for tests.
 */
export async function verifyStripeSignature({ payload, signature, secret, toleranceSeconds = 300, now = Date.now() }) {
  if (!payload || !secret) return null;
  const parsed = parseStripeSignatureHeader(signature);
  if (!parsed) return null;

  const tSec = Number(parsed.t);
  if (!Number.isFinite(tSec)) return null;
  const ageSeconds = Math.floor(now / 1000) - tSec;
  // Reject stale (replay) and also future-dated beyond tolerance (clock skew abuse).
  if (Math.abs(ageSeconds) > toleranceSeconds) return null;

  const expected = await hmacSha256Hex(secret, `${parsed.t}.${payload}`);
  const matched = parsed.v1.some((candidate) => timingSafeEqualHex(candidate, expected));
  if (!matched) return null;

  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}

/**
 * Check whether an event id was already processed, WITHOUT marking it. Returns true if this id has
 * already been recorded as seen. On any KV error returns false (process the event) because
 * double-processing is safe given the idempotent handlers below.
 *
 * Important: this is a read-only check. The seen-mark is persisted separately by markEventSeen, and
 * ONLY after the handler succeeds. Marking before the handler runs would let a transient handler
 * failure look like a duplicate on Stripe's retry. See FIX 2.
 */
export async function isDuplicateEvent({ kv, eventId }) {
  if (!kv || !eventId) return false;
  try {
    const seen = await kv.get(`evt:${eventId}`);
    return Boolean(seen);
  } catch {
    return false;
  }
}

/**
 * Persist the seen-mark for an event id with a TTL. Call this ONLY after handleStripeEvent has
 * succeeded, so a retried delivery is treated as a duplicate only once its side effects are durable.
 * Returns true if the mark was written, false on any KV error (the caller still returns success, and
 * a re-delivery just re-runs the idempotent handler).
 */
export async function markEventSeen({ kv, eventId, ttlSeconds = 60 * 60 * 24 }) {
  if (!kv || !eventId) return false;
  try {
    await kv.put(`evt:${eventId}`, '1', { expirationTtl: ttlSeconds });
    return true;
  } catch {
    return false;
  }
}

/**
 * Act on a verified event. Returns a one-line summary for the log.
 *
 * @param {object} a
 * @param {object} a.event          the verified event object.
 * @param {object} a.stripe         frozen Stripe client (getCustomer).
 * @param {function} [a.onConversion]  the SOW-059 snapshot, called once, for an account's first paid invoice.
 */
export async function handleStripeEvent({ event, stripe, onConversion }) {
  const type = event?.type;
  const obj = event?.data?.object ?? {};
  if (type !== 'invoice.payment_succeeded') return `ignored event: ${type}`;
  // Renewals fire this too, with billing_reason "subscription_cycle"; only the first invoice is a conversion.
  if (obj.billing_reason !== 'subscription_create') return `payment_succeeded: renewal (billing_reason=${obj.billing_reason ?? 'unknown'}), nothing to do`;

  const customerId = typeof obj.customer === 'string' ? obj.customer : obj.customer?.id;
  let customer = null;
  try { customer = customerId ? await stripe.getCustomer(customerId) : null; } catch { customer = null; }
  const githubId = customer?.metadata?.github_id ? String(customer.metadata.github_id) : null;
  if (!githubId || typeof onConversion !== 'function') return `payment_succeeded: nothing to record${githubId ? '' : ' (no github_id)'}`;
  // The invoice's paid time, NOT now, so the 90-day attribution window is exact. Fail soft: a snapshot that cannot be
  // written must not make Stripe retry the event.
  const paidAtSec = obj.status_transitions?.paid_at ?? obj.created ?? event?.created;
  const conversionAt = Number.isFinite(paidAtSec) ? paidAtSec * 1000 : undefined;
  try { await onConversion({ githubId, customer, conversionAt }); } catch { /* best effort */ }
  return 'payment_succeeded: snapshot recorded';
}
