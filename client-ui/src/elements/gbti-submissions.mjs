// <gbti-submissions> (sow-510): what makers sent through /submit/, and the answer to each. SUPERADMIN:
// only a superadmin client carries `submissionList`, the admin page imports this module only for one, and the Worker
// checks again on every call.
//
// ACCEPT IS A LINK, NOT A BUTTON. It opens the prepared editor filled in from the submission, and saving the page there
// is what accepts it, in the same request (saveListing in membership-prepared-admin.mjs). A maker is told nothing until Send invitation is
// pressed here, so a page can be prepared, checked and changed first.
//
// AN ARTICLE HAS NO PAGE TO PREPARE, so its button says "Accept and invite" and is the whole decision: the author gets a
// personal invitation and publishes the article themselves.
//
// A PROMPT AND A SKILL FILE ARE SHOWN WHOLE, AS TEXT, so they are read before they are accepted: they are instructions to
// an AI. They go in as text and never through a Markdown or HTML renderer.
//
// EVERYTHING SHOWN WAS TYPED BY A STRANGER, so every value is escaped and a link is drawn only for a web address
// (safeHref). Nothing here logs.

import { GbtiElement, define, esc } from '../base.mjs';
import {
  acceptHref, pageHref, submissionsLoadPlan, submissionLanes, submissionLane, submissionSummary, safeHref, makerCheckText, reservedText,
  rowKind, kindLabel, toolsText, skillNotes, articleProgress,
} from '../submissions-core.mjs';

// Every button class names its OWN hover background: BASE_CSS gives a bare `button:hover` the brand green, which
// outranks a single class. An anchor wearing a button class also needs text-decoration:none.
const CSS = `
  :host { display:block; }
  [hidden] { display:none !important; }
  .sb-sum { font-size:13px; color:var(--muted); margin:0 0 16px; }
  .sb-msg { font-size:13px; color:var(--accent); margin:0 0 14px; }
  .sb-msg.warn { color:var(--danger); }
  .sb-lane { margin:0 0 24px; }
  .sb-lane-h { margin:0 0 10px; font-family:var(--font-body); font-size:12.5px; font-weight:700; letter-spacing:.05em; text-transform:uppercase; color:var(--muted); }
  .sb-list { display:grid; grid-template-columns:repeat(auto-fit, minmax(min(340px, 100%), 1fr)); gap:16px; align-items:start; }
  .sb-card { background:var(--panel); border:1px solid var(--line); border-radius:10px; padding:18px 20px; min-width:0; }
  .sb-card.busy { opacity:.55; pointer-events:none; }
  .sb-top { display:flex; flex-wrap:wrap; align-items:center; gap:6px 10px; margin:0 0 8px; }
  .sb-kind { font-family:var(--font-mono, ui-monospace, monospace); font-size:11.5px; font-weight:700; line-height:1; letter-spacing:.06em; text-transform:uppercase; color:#fff; background:#45424d; border-radius:4px; padding:6px 8px; }
  .sb-kind.prompt { background:#0f6f40; }
  .sb-kind.skill { background:#6b4fb0; }
  .sb-kind.article { background:#8a4b12; }
  .sb-title { font-weight:600; font-size:17px; line-height:1.35; color:var(--fg); overflow-wrap:anywhere; min-width:0; }
  .sb-url { font-size:13px; color:var(--accent); overflow-wrap:anywhere; }
  .sb-p { margin:6px 0 0; font-size:14px; line-height:1.5; color:var(--fg); overflow-wrap:anywhere; white-space:pre-line; }
  .sb-part { margin:12px 0 0; }
  .sb-part-h { margin:0; font-family:var(--font-body); font-size:13px; font-weight:600; line-height:1.5; color:var(--muted); letter-spacing:normal; text-transform:none; }
  .sb-part .sb-p { margin:2px 0 0; }
  .sb-src { margin:12px 0 0; border:1px solid var(--line); border-radius:8px; overflow:hidden; }
  .sb-src-h { margin:0; padding:9px 14px; font-size:13px; font-weight:600; color:var(--muted); background:var(--hover); border-bottom:1px solid var(--line); }
  .sb-src pre { margin:0; padding:14px; max-height:460px; overflow:auto; font-family:var(--font-mono, ui-monospace, monospace); font-size:12.5px; line-height:1.6; color:var(--fg); background:var(--panel); white-space:pre-wrap; overflow-wrap:anywhere; }
  .sb-src pre:focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
  .sb-done { margin:14px 0 0; padding:12px 14px; border-radius:6px; background:var(--accent-tint, var(--hover)); color:var(--fg); font-size:14px; line-height:1.5; overflow-wrap:anywhere; }
  .sb-meta { margin:8px 0 0; font-size:12.5px; color:var(--fg-mute); overflow-wrap:anywhere; }
  .sb-meta.warn { color:var(--danger); font-weight:600; }
  .sb-acts { display:flex; gap:8px; flex-wrap:wrap; margin-top:12px; }
  .sb-btn { display:inline-flex; align-items:center; border:1px solid var(--line-2); background:var(--panel); color:var(--fg); border-radius:8px; font:inherit; font-size:12.5px; font-weight:500; padding:6px 12px; cursor:pointer; text-decoration:none; }
  .sb-btn:hover { background:var(--hover); border-color:var(--line-2); color:var(--fg); }
  .sb-btn:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
  .sb-btn.sb-go { background:var(--accent); border-color:var(--accent); color:var(--on-accent); font-weight:600; }
  .sb-btn.sb-go:hover { background:var(--accent); border-color:var(--fg); color:var(--on-accent); }
  .sb-note { margin-top:12px; }
  .sb-note label { display:block; font-size:12.5px; font-weight:600; color:var(--fg); margin:0 0 5px; }
  .sb-note textarea { width:100%; box-sizing:border-box; min-height:84px; font:inherit; font-size:13.5px; line-height:1.5; color:var(--fg); background:var(--panel); border:1px solid var(--line-2); border-radius:8px; padding:8px 10px; resize:vertical; }
  .sb-empty { border:1px dashed var(--line-2); border-radius:10px; padding:18px; text-align:center; color:var(--fg-mute); font-size:13px; }
`;

const day = (v) => { const d = new Date(v || NaN); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); };

class GbtiSubmissions extends GbtiElement {
  async load() {
    const client = this.client;
    this._loadedFor = client;
    this._status = 'loading';
    let res = null;
    try { res = await client.submissionList(); } catch { res = null; }
    if (client !== this.client) return; // a newer client arrived; its own load is the one that counts
    this._rows = Array.isArray(res?.submissions) ? res.submissions : null;
    this._unreadable = Number(res?.unreadable) || 0;
    this._older = res?.older === true;
    this._status = this._rows ? 'ready' : 'failed';
    this.render();
  }

  render() {
    const plan = submissionsLoadPlan({ status: this._status, loadedFor: this._loadedFor, client: this.client });
    if (!plan.available) { this.set(''); return; }
    if (plan.reset) { this._status = 'idle'; this._rows = null; this._declineId = null; this._openId = null; }
    if (plan.load) this.load();
    const msg = this._msg ? `<p class="sb-msg${this._msgWarn ? ' warn' : ''}" role="status">${esc(this._msg)}</p>` : '';
    if (this._status !== 'ready') {
      const failed = this._status === 'failed';
      this.set(this.css(CSS) + msg + (failed
        ? '<div class="sb-card"><div class="sb-title">The submissions did not load.</div><p class="sb-p">Nothing was changed.</p><div class="sb-acts"><button type="button" class="sb-btn" data-retry>Try again</button></div></div>'
        : '<p class="sb-sum">Loading the submissions...</p>'));
      if (failed) this.$('[data-retry]')?.addEventListener('click', () => { this._status = 'idle'; this._msg = null; this.render(); });
      return;
    }
    const lanes = submissionLanes(this._rows);
    const lane = (key, title, empty) => (lanes[key].length || empty
      ? `<section class="sb-lane" data-lane="${key}" aria-label="${esc(title)}"><h3 class="sb-lane-h">${esc(title)}</h3>
        <div class="sb-list">${lanes[key].map((r) => this._card(r)).join('') || `<div class="sb-empty">${esc(empty)}</div>`}</div></section>`
      : '');
    this.set(this.css(CSS) + `<p class="sb-sum">${esc(submissionSummary(lanes, this._unreadable, this._older))}</p>${msg}`
      + lane('waiting', 'Waiting for an answer', 'New submissions land here.')
      + lane('ready', 'Page prepared, not invited yet', '')
      + lane('answered', 'Answered', ''));
    this._wire();
  }

  /** What they sent, which is a different set of things for each kind. Every value is escaped here. */
  _sent(r, kind) {
    const link = safeHref(r.url);
    const anchor = link ? `<a class="sb-url" href="${esc(link)}" target="_blank" rel="noopener nofollow noreferrer">${esc(link)}</a>` : '';
    const part = (title, html) => `<div class="sb-part"><h4 class="sb-part-h">${esc(title)}</h4>${html}</div>`;
    if (kind === 'article') {
      return part('Original address', anchor || `<p class="sb-p">${esc(r.url || 'Not published yet')}</p>`)
        + part('Summary', `<p class="sb-p">${esc(r.summary)}</p>`) + part('What it is for', `<p class="sb-p">${esc(r.intent)}</p>`);
    }
    const file = (title, text) => `<div class="sb-src"><p class="sb-src-h">${esc(title)}</p><pre tabindex="0" aria-label="${esc(title)}">${esc(text)}</pre></div>`;
    return (anchor || (r.url ? `<span class="sb-meta">${esc(r.url)}</span>` : ''))
      + `<p class="sb-p">${esc(r.description)}</p>${r.why ? `<p class="sb-p">${esc(r.why)}</p>` : ''}`
      + (kind === 'prompt' ? file('The prompt they sent', r.text) : '') + (kind === 'skill' ? file('SKILL.md, as it was when they sent it', r.skillFile) : '');
  }

  _acts(r, kind, where) {
    const decline = `<button type="button" class="sb-btn" data-decline="${esc(r.id)}">Decline</button>`;
    if (where === 'ready') return `<button type="button" class="sb-btn sb-go" data-invite="${esc(r.id)}">Send invitation</button><a class="sb-btn" href="${esc(pageHref(r) || '#')}">Edit the page</a>${decline}`;
    if (where !== 'waiting') return '';
    if (kind === 'article') {
      // GitHub has no account by the name they gave: say so (the message above) and offer the one way on.
      const open = this._openId === r.id ? `<button type="button" class="sb-btn" data-invite="${esc(r.id)}" data-open>Invite without reserving it</button>` : '';
      return `<button type="button" class="sb-btn sb-go" data-invite="${esc(r.id)}">Accept and invite</button>${open}${decline}`;
    }
    const href = acceptHref(r);
    return `${href ? `<a class="sb-btn sb-go" href="${esc(href)}">Accept and prepare the page</a>` : ''}${decline}`;
  }

  _card(r) {
    const where = submissionLane(r);
    const kind = rowKind(r);
    const busy = this._busyId === r.id;
    const from = [r.person, r.email || (r.addressStored ? 'address could not be read' : 'no address stored'), r.github ? `GitHub: ${r.github}` : 'no GitHub name given', day(r.at) ? `sent ${day(r.at)}` : ''].filter(Boolean).join(', ');
    const tools = toolsText(r);
    const meta = tools ? tools + '. ' + from : from;
    const acts = this._acts(r, kind, where);
    const progress = articleProgress(r, day);
    const answered = where !== 'answered' ? '' : progress
      ? `<p class="sb-done"><b>${esc(progress.lead)}</b> ${esc(progress.rest)}</p>`
      : `<p class="sb-meta">${esc(r.invitedAt ? `Invited ${day(r.invitedAt)}` : `Declined ${day(r.decidedAt)}${r.note ? `: ${r.note}` : ''}`)}</p>`;
    const decline = this._declineId !== r.id ? '' : `<div class="sb-note"><label for="sb-n">A note to ${esc(r.person)} (optional)</label>
      <textarea id="sb-n" maxlength="1000" placeholder="It goes in the email, as you write it.">${esc(this._note || '')}</textarea>
      <div class="sb-acts"><button type="button" class="sb-btn sb-go" data-decline-send="${esc(r.id)}">Send the answer</button><button type="button" class="sb-btn" data-decline-cancel>Cancel</button></div></div>`;
    const facts = where === 'answered' ? [] : [...skillNotes(r), makerCheckText(r), reservedText(r)].filter(Boolean);
    return `<article class="sb-card${busy ? ' busy' : ''}" data-id="${esc(r.id)}">
      <div class="sb-top"><span class="sb-kind ${esc(kind)}">${esc(kindLabel(r))}</span><div class="sb-title">${esc(r.name)}</div></div>
      ${this._sent(r, kind)}
      <p class="sb-meta">${esc(meta)}</p>${facts.map((t) => `<p class="sb-meta${t.warn ? ' warn' : ''}">${esc(t.text)}</p>`).join('')}${r.image && safeHref(r.image) && where !== 'answered' ? `<p class="sb-meta"><a href="${esc(safeHref(r.image))}" target="_blank" rel="noopener nofollow noreferrer">The image their page declares</a></p>` : ''}${answered}
      ${acts && !decline ? `<div class="sb-acts">${acts}</div>` : ''}${decline}
    </article>`;
  }

  _wire() {
    const each = (sel, fn) => this.root?.querySelectorAll?.(sel)?.forEach((el) => el.addEventListener('click', () => fn(el)));
    each('[data-invite]', (el) => this._decide({ op: 'invite', id: el.dataset.invite, ...(el.dataset.open !== undefined ? { unreserved: true } : {}) }, 'The invitation was sent.'));
    each('[data-decline]', (el) => { this._declineId = el.dataset.decline; this._note = ''; this._msg = null; this.render(); this.$('#sb-n')?.focus?.(); });
    each('[data-decline-cancel]', () => { this._declineId = null; this.render(); });
    each('[data-decline-send]', (el) => { this._note = this.$('#sb-n')?.value || ''; this._decide({ op: 'decline', id: el.dataset.declineSend, note: this._note }, 'The answer was sent.'); });
  }

  async _decide(body, said) {
    if (this._busyId) return; // one letter per press, however fast the presses come
    this._busyId = body.id;
    const had = this._rows.find((x) => x.id === body.id)?.page;
    this._msg = null;
    this.render();
    try {
      const r = await this.client.submissionDecide(body);
      if (r?.submission?.id) this._rows = this._rows.map((x) => (x.id === r.submission.id ? r.submission : x));
      this._declineId = null;
      this._openId = null;
      this._msg = body.op === 'decline' && had ? `${said} The page prepared for it is still in Invitations; delete it there if you do not need it.` : said;
      this._msgWarn = false;
    } catch (err) {
      this._msg = err?.message || 'That did not go through. Nothing was changed.';
      this._msgWarn = true;
      this._openId = err?.code === 'unknown_github_login' ? body.id : null;
    }
    this._busyId = null;
    this.render();
  }
}

define('gbti-submissions', GbtiSubmissions);
export { GbtiSubmissions };
