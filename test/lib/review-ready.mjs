// sow-511: a fake answer for GET /membership/draft-acceptance, for the tests whose fake network publishes. It says the
// draft is ready (every condition met, acceptance not yet required), which is the state those tests were written for.
// The review gate itself is tested in test/draft-acceptance.test.mjs and test/agent-publish-flow.test.mjs.
export const REVIEW_PATH = '/membership/draft-acceptance';

export function readyReview(url, over = {}) {
  const q = new URL(String(url)).searchParams;
  const body = {
    ok: true, required: false, state: 'awaiting', ready: true, conditionsMet: true, conditions: [], version: 'v1', canAccept: true,
    type: q.get('type'), slug: q.get('slug'), store: q.get('store') === 'repo' ? 'repo' : 'kv',
    ...(q.get('path') ? { path: q.get('path') } : {}), previewUrl: 'https://gbti.network/workbench/preview/', ...over,
  };
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}
