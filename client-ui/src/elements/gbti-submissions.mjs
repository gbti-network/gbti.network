// <gbti-submissions> (sow-510): projects makers sent through /submit-project/, and the answer to each. SUPERADMIN:
// only a superadmin client carries `submissionList`, the admin page imports this module only for one, and the Worker
// checks again on every call.
//
// ACCEPT IS A LINK, NOT A BUTTON. It opens the prepared editor filled in from the submission, and saving the page there
// is what accepts it, in the same request (saveListing in membership-prepared-admin.mjs). A maker is told nothing until Send invitation is
// pressed here, so a page can be prepared, checked and changed first.
//
// EVERYTHING SHOWN WAS TYPED BY A STRANGER, so every value is escaped and a link is drawn only for a web address
// (safeHref). Nothing here logs.

import { GbtiElement, define, esc } from '../base.mjs';
import { acceptHref, pageHref, submissionsLoadPlan, submissionLanes, submissionLane, submissionSummary, safeHref, makerCheckText, reservedText } from '../submissions-core.mjs';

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
  .sb-list { display:flex; flex-direction:column; gap:10px; }
  .sb-card { background:var(--panel); border:1px solid var(--line); border-radius:10px; padding:14px 16px; min-width:0; }
  .sb-card.busy { opacity:.55; pointer-events:none; }
  .sb-title { font-weight:600; font-size:15px; color:var(--fg); overflow-wrap:anywhere; }
  .sb-url { font-size:13px; color:var(--accent); overflow-wrap:anywhere; }
  .sb-p { margin:6px 0 0; font-size:14px; line-height:1.5; color:var(--fg); overflow-wrap:anywhere; white-space:pre-line; }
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
    if (plan.reset) { this._status = 'idle'; this._rows = null; this._declineId = null; }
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

  _card(r) {
    const where = submissionLane(r);
    const link = safeHref(r.url);
    const busy = this._busyId === r.id;
    const from = [r.person, r.email || (r.addressStored ? 'address could not be read' : 'no address stored'), r.github ? `GitHub: ${r.github}` : 'no GitHub name given', day(r.at) ? `sent ${day(r.at)}` : ''].filter(Boolean).join(' · ');
    const acts = where === 'waiting'
      ? `<a class="sb-btn sb-go" href="${esc(acceptHref(r) || '#')}">Accept and prepare the page</a><button type="button" class="sb-btn" data-decline="${esc(r.id)}">Decline</button>`
      : where === 'ready'
        ? `<button type="button" class="sb-btn sb-go" data-invite="${esc(r.id)}">Send invitation</button><a class="sb-btn" href="${esc(pageHref(r) || '#')}">Edit the page</a><button type="button" class="sb-btn" data-decline="${esc(r.id)}">Decline</button>`
        : '';
    const answered = where !== 'answered' ? '' : `<p class="sb-meta">${esc(r.invitedAt ? `Invited ${day(r.invitedAt)}` : `Declined ${day(r.decidedAt)}${r.note ? `: ${r.note}` : ''}`)}</p>`;
    const decline = this._declineId !== r.id ? '' : `<div class="sb-note"><label for="sb-n">A note to ${esc(r.person)} (optional)</label>
      <textarea id="sb-n" maxlength="1000" placeholder="It goes in the email, as you write it.">${esc(this._note || '')}</textarea>
      <div class="sb-acts"><button type="button" class="sb-btn sb-go" data-decline-send="${esc(r.id)}">Send the answer</button><button type="button" class="sb-btn" data-decline-cancel>Cancel</button></div></div>`;
    return `<article class="sb-card${busy ? ' busy' : ''}" data-id="${esc(r.id)}">
      <div class="sb-title">${esc(r.name)}</div>
      ${link ? `<a class="sb-url" href="${esc(link)}" target="_blank" rel="noopener nofollow noreferrer">${esc(link)}</a>` : `<span class="sb-meta">${esc(r.url)}</span>`}
      <p class="sb-p">${esc(r.description)}</p>${r.why ? `<p class="sb-p">${esc(r.why)}</p>` : ''}
      <p class="sb-meta">${esc(from)}</p>${where === 'answered' ? '' : [makerCheckText(r), reservedText(r)].filter(Boolean).map((t) => `<p class="sb-meta${t.warn ? ' warn' : ''}">${esc(t.text)}</p>`).join('')}${r.image && safeHref(r.image) && where !== 'answered' ? `<p class="sb-meta"><a href="${esc(safeHref(r.image))}" target="_blank" rel="noopener nofollow noreferrer">The image their page declares</a></p>` : ''}${answered}
      ${acts && !decline ? `<div class="sb-acts">${acts}</div>` : ''}${decline}
    </article>`;
  }

  _wire() {
    const each = (sel, fn) => this.root?.querySelectorAll?.(sel)?.forEach((el) => el.addEventListener('click', () => fn(el)));
    each('[data-invite]', (el) => this._decide({ op: 'invite', id: el.dataset.invite }, 'The invitation was sent.'));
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
      this._msg = body.op === 'decline' && had ? `${said} The page prepared for it is still in Invitations; delete it there if you do not need it.` : said;
      this._msgWarn = false;
    } catch (err) {
      this._msg = err?.message || 'That did not go through. Nothing was changed.';
      this._msgWarn = true;
    }
    this._busyId = null;
    this.render();
  }
}

define('gbti-submissions', GbtiSubmissions);
export { GbtiSubmissions };
