#!/usr/bin/env node
// sow-510 phase 1: remove the end date from every membership. See scripts/lib/members-for-life.mjs.
//
//   node scripts/members-for-life.mjs                        report only
//   node scripts/members-for-life.mjs --apply --expect 28    convert, if the report still says 28
//
// Needs CF_ACCOUNT_ID, CF_KV_NAMESPACE_ID, CF_API_TOKEN and STRIPE_SECRET_KEY, and KV_BACKUP_KEY to apply. Run it through the
// members-for-life workflow: a local STRIPE_SECRET_KEY is the test-mode one, and would count the wrong subscriptions.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStripeClient } from '../clients/stripe.mjs';
import { membersForLife, liveSubscriptions } from './lib/members-for-life.mjs';

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const at = args.indexOf('--expect');
  const expect = at !== -1 && /^\d+$/.test(args[at + 1] ?? '') ? Number(args[at + 1]) : null;
  if (apply && expect === null) throw new Error('--apply needs --expect <the number of end dates the report showed>');
  if (!process.env.STRIPE_SECRET_KEY) throw new Error('STRIPE_SECRET_KEY is required, to make sure nobody has a subscription');
  const subscriptions = await liveSubscriptions(createStripeClient({ apiKey: process.env.STRIPE_SECRET_KEY }));
  await membersForLife({ apply, expect, subscriptions });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(`members-for-life: ${err?.message ?? err}`); process.exitCode = 1; });
}
