// What is left of the membership checkout (sow-510: memberships are not sold): finding an account's Stripe Customer, and
// the repository_dispatch nudge that asks reconcile to look at ONE member now instead of at the next daily run.

/**
 * Resolve a member's Stripe customer id from the KV index first (instant + consistent), then fall
 * back to Search (eventually consistent). Returns the customer id or null. Fail closed: callers
 * treat null as "no customer" rather than guessing.
 */
export async function resolveCustomerId({ githubId, kv, stripe }) {
  if (kv) {
    try {
      const cached = await kv.get(`gh:${githubId}`);
      if (cached) return cached;
    } catch {
      // fall through to Search
    }
  }
  try {
    const customer = await stripe.searchCustomerByGithubId(String(githubId));
    return customer?.id ?? null;
  } catch {
    return null; // fail closed
  }
}

/**
 * Kick a targeted re-gate for one github_id, for example right after they accept an invitation. Mechanism: a GitHub
 * repository_dispatch to the content repo with event_type "regate" and the github_id as the client
 * payload. The SOW-005 reconcile listens for that dispatch and reconciles ONLY that member: it
 * releases their held content PRs (flips the required check to pass) and gives them the Discord
 * Member role. This avoids waiting for the daily scheduled reconcile and needs no inbound
 * webhook endpoint. Injectable fetch; fail soft (a failed nudge is harmless because the daily
 * reconcile heals it, so we never block the user on it).
 *
 * @param {object} a
 * @param {string} a.githubId
 * @param {string} a.dispatchToken  a GitHub token with repository_dispatch permission (REGATE_DISPATCH_TOKEN).
 * @param {string} a.contentRepo    "owner/name" of the public content repo.
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<boolean>} true if the dispatch was accepted (204), false on any failure.
 */
export async function kickRegate({ githubId, dispatchToken, contentRepo }, fetchImpl = globalThis.fetch) {
  return kickDispatch({ eventType: 'regate', githubId, dispatchToken, contentRepo }, fetchImpl);
}

/**
 * The shared repository_dispatch sender (SOW-157): 'regate' (look at this member now) and 'enroll' (hosted
 * authoring hit a member with no members-index entry) ride the same token + API. Fail soft: the daily
 * scheduled reconcile heals any missed nudge, so a failed dispatch never blocks the member.
 */
export async function kickDispatch({ eventType, githubId, dispatchToken, contentRepo }, fetchImpl = globalThis.fetch) {
  if (!eventType || !githubId || !dispatchToken || !contentRepo) return false;
  try {
    const res = await fetchImpl(`https://api.github.com/repos/${contentRepo}/dispatches`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${dispatchToken}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'gbti-network-signup',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ event_type: String(eventType), client_payload: { github_id: String(githubId) } }),
    });
    return res.status === 204;
  } catch {
    return false; // fail soft; the daily reconcile heals any missed nudge
  }
}
