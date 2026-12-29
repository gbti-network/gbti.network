#!/usr/bin/env node
// sow-230, reworked by sow-510: print every OPEN personal invitation with its link, ready to send.
//
// A LINK IS FOR ONE PERSON. This used to print one shared link per campaign. The owner closed those on 2026-12-28
// ("Personal links only"): a shared code makes nobody a member, so printing one would hand out a link that opens a page
// saying it has closed. Issue a new invitation in Admin, under Campaigns (or Invitations for a prepared project), and it
// appears here.
//
// WHY A SCRIPT RATHER THAN A NOTE SOMEWHERE. A link is a code paired with the page that describes what it does, and that
// page depends on the campaign. Assembling one by hand is how somebody gets sent to the wrong page. Here the code, the
// tier and the page are resolved together, and an invitation that cannot be paired is reported rather than printed.
//
// Reads KV through the Cloudflare REST API: set CF_ACCOUNT_ID / CF_KV_NAMESPACE_ID / CF_API_TOKEN. It fails loudly
// without them, and it prints live invitations, so its output is not for a log or a public place.
//
// Usage:
//   node scripts/invite-links.mjs              open invitations, newest first
//   node scripts/invite-links.mjs --all        used, revoked and claimed ones too, with their state
//   node scripts/invite-links.mjs --json       machine-readable
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { couponsFromParsed, normalizeCouponCode } from '../membership/coupons.mjs';
import { landerFor, destinationFor, inviteLink, inviteSummary, INVITE_STATE, INVITE_KEY_PREFIX } from '../membership/invites.mjs'; // sow-231 P3: ONE mapping
import { readCouponsConfigRest } from './lib/kv-mirror.mjs';
import { collectSnapshot } from './lib/kv-backup.mjs';

const SITE = process.env.SITE_BASE_URL || 'https://gbti.network';

/** The page that describes what a campaign's invitations give, or null when nothing does. Pure. */
export function resolveLander(campaign) {
  if (!campaign || !campaign.code) return null;
  return landerFor({ id: campaign.id, code: campaign.code, tier: campaign.tier });
}

/**
 * sow-457: where a campaign's links actually go. For a campaign with a destination (the YouTube creators open the article
 * they were featured in, with a dialog over it) that is not the lander. Falls back to the lander.
 */
export function resolveDestination(campaign) {
  if (!campaign || !campaign.code) return null;
  return destinationFor({ id: campaign.id, code: campaign.code, tier: campaign.tier });
}

/**
 * One invitation as a row. `campaign` is its registry entry, or null when that is gone: the invitation still works then,
 * so it falls back to the page for members rather than being reported as broken. A prepared project opens its own page.
 */
export function inviteRow(rec, campaign, now = new Date()) {
  const s = inviteSummary(rec, now);
  if (!s) return null;
  const c = campaign ?? { id: s.campaign, code: s.campaign, tier: 'member' };
  const page = s.listingId ? null : resolveDestination(c);
  const url = s.listingId ? `${SITE}/claim/?code=${encodeURIComponent(s.code)}` : page ? inviteLink(SITE, s.code, page) : null;
  return {
    code: s.code, campaign: s.campaign, state: s.state, open: s.state === INVITE_STATE.issued, issuedAt: s.issuedAt, issuedByLogin: s.issuedByLogin,
    note: s.note, project: Boolean(s.listingId), url,
    warning: url ? null : `tier "${c.tier}" has no page in membership/invites.mjs LANDER_BY_TIER, so nothing describes what this gives`,
  };
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) main().catch((e) => { console.error(`invite-links: ${e?.message ?? e}`); process.exit(1); });

async function main() {
  const args = new Set(process.argv.slice(2));
  const now = new Date();
  const registry = await readCouponsConfigRest({ env: process.env });
  if (!registry.available) throw new Error(`could not read the campaigns from KV (${registry.reason}). Set CF_ACCOUNT_ID / CF_KV_NAMESPACE_ID / CF_API_TOKEN.`);
  const campaigns = couponsFromParsed(registry.config);
  const got = await collectSnapshot({ env: process.env, now, prefixes: [INVITE_KEY_PREFIX] });
  if (!got.available) throw new Error(`could not read the invitations from KV (${got.reason})`);

  const rows = got.snapshot.records
    .map((r) => { let rec = null; try { rec = JSON.parse(r.value); } catch { /* reported below by its absence */ } return rec && inviteRow(rec, campaigns.get(normalizeCouponCode(rec.campaign)) ?? null, now); })
    .filter(Boolean)
    .sort((a, b) => String(b.issuedAt).localeCompare(String(a.issuedAt)));
  const shown = args.has('--all') ? rows : rows.filter((r) => r.open);
  if (args.has('--json')) { console.log(JSON.stringify({ generatedAt: now.toISOString(), invitations: shown }, null, 2)); return; }

  console.log(`${rows.filter((r) => r.open).length} open invitations of ${rows.length}\n`);
  for (const r of shown) {
    console.log(`  ${r.note || '(no note)'}  [${r.campaign}${r.project ? ', prepared project' : ''}, ${String(r.issuedAt).slice(0, 10)}${r.issuedByLogin ? ` by ${r.issuedByLogin}` : ''}${r.open ? '' : `, ${r.state}`}]`);
    console.log(`    ${r.url ?? `WARNING: ${r.warning}`}\n`);
  }
  if (shown.some((r) => r.open)) console.log('Each link works once, for whoever opens it first, and makes them a member. Send each to its own person and post none of them.');
}
