// sow-510 phase 1: THE ONE RULE FOR "IS THIS MEMBERSHIP LIVE", and the one shape a new grant is written in.
//
// Owner, 2026-12-16: somebody who is accepted is a member for life. Nothing about a membership ends by itself; only a
// ban, or a superadmin removing the grant, takes it away. Money has no part in it: a donation is a gift, and a Stripe
// subscription is how a repeating gift is billed, so no payment record may ever be read as membership.
//
// A grant lives in two places, and both are judged here:
//   coupon-grant:<githubId>             the Worker's own copy, written the moment an invitation is accepted. It says
//                                       `life: true`. It must SAY so: a record with neither that nor a date is damaged,
//                                       and a damaged record grants nothing.
//   overrides:mirror `grandfathered`    the durable list every gate reads. There, no `until` at all has always meant
//                                       permanent (grandfatherActive in overrides-core.mjs), and that stays.
//
// A DATE IS STILL READ, because grants written before this carried one, and a co-op entry may be given one by hand.
// Node-free, so the Worker, the gate, reconcile and the conversion script share it.

const msOf = (now) => (now instanceof Date ? now : new Date(now)).getTime();

/** True while `until` is a readable date still ahead of `now`. Anything unreadable is false. */
export function dateAhead(until, now = new Date()) {
  if (typeof until !== 'string' || until.trim() === '') return false;
  const t = new Date(until).getTime();
  return !Number.isNaN(t) && msOf(now) < t;
}

/** True when a grant RECORD makes its account a member now: marked for life, or dated and not over. */
export function memberGrantLive(grant, now = new Date()) {
  if (!grant || typeof grant !== 'object' || Array.isArray(grant)) return false;
  return grant.life === true || dateAhead(grant.until, now);
}

/** The same record with its end date taken off and its life mark on. Every other field is kept as it is. */
export function grantForLife(grant) {
  const { until: _until, ...rest } = grant;
  return { ...rest, life: true };
}
