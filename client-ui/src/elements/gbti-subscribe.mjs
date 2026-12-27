// <gbti-subscribe> (SOW-023): upgrades the inert "Subscribe to activity" control baked by SubscribeButton.astro.
// The public static build ships `<gbti-subscribe data-gbti-username=..>` wrapping a button + a membership-gated
// dialog in its light DOM (the visitor path). When a host loads @gbti/client-ui, this element upgrades into a
// real follow toggle: it reads the caller's follow list (client.getFollows) and, for any SIGNED-IN member
// (SOW-060: following is a free-tier perk, not paid-only), toggles client.setFollow({ username, on }) against the
// deletable edge store via the Worker (never a PR; the GitHub token never reaches the page). A signed-out visitor
// (the Worker denies the read) falls back to the membership route. The followed username is observed, so the
// JS-driven prompts directory hero can set it.
import { GbtiElement, define } from '../base.mjs';
import { openNotifyModal } from './gbti-notify-modal.mjs'; // SOW-186 C3: the tune button opens the per-follow modal

// SOW-143: route the signed-out fallback safely from ANY host. On gbti.network keep the relative nav. Inside an
// extension page (chrome-extension:// origin, this element's first non-site mount via <gbti-member-view>), a relative
// '/login/' resolves to a dead chrome-extension://<id>/login/ that would replace the whole tab, so open the absolute
// URL in a new tab instead. Following is free, so sign-in is all a reader needs (sow-510).
const SIGNIN_URL = 'https://gbti.network/login/';
function goSignin() {
  try {
    if (typeof location !== 'undefined' && /^https?:$/.test(location.protocol)) { window.location.href = `/login/?return_to=${encodeURIComponent(location.pathname + location.search)}`; return; }
  } catch { /* no location: fall through to the absolute open */ }
  try { window.open(SIGNIN_URL, '_blank', 'noopener'); } catch { /* nothing more we can do */ }
}

// Megaphone inlined: a Shadow-DOM <use href="#ico-mega"> cannot reach the page sprite across the shadow boundary.
const mega = `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" style="margin-right:6px"><path d="M3 11v2a1 1 0 0 0 1 1h2l3.5 3.5V6.5L6 10H4a1 1 0 0 0-1 1zM14 8v8c1.7-.6 3-2.4 3-4s-1.3-3.4-3-4zm0-4.2v2.1c2.9.9 5 3.7 5 6.1s-2.1 5.2-5 6.1v2.1c4-.9 7-4.4 7-8.2s-3-7.3-7-8.2z" fill="currentColor"/></svg>`;
// SOW-186 C3: sliders glyph for the tune split-button (shown only while following).
const tune = `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h8M16 18h4"/><circle cx="16" cy="6" r="2" fill="currentColor" stroke="none"/><circle cx="8" cy="12" r="2" fill="currentColor" stroke="none"/><circle cx="14" cy="18" r="2" fill="currentColor" stroke="none"/></g></svg>`;

const CSS = `
  /* sow-362: FILL whatever the host was given. The host is inline-flex, so on a page that leaves it alone this
     is still content width; on a page that stretches it (the share page's sidebar card sets width:100% on
     .subscribe-wrap) the button stretches with it. Before this the wrap was content-width inside a stretched
     host with justify-content:center, so the moment the control upgraded for a signed-in member the button
     shrank and jumped to the middle of the card, while a signed-out visitor kept the full-width one. */
  .wrap { display:inline-flex; align-items:center; gap:8px; width:100%; }
  .btn { display:inline-flex; align-items:center; justify-content:center; flex:1 1 auto; cursor:pointer;
    font-family:var(--font-body);
    font-size:14px; font-weight:600; border-radius:10px; padding:9px 16px;
    border:1.5px solid var(--brand); background:var(--brand); color:#08231a;
    transition:background .15s ease, color .15s ease, border-color .15s ease; }
  .btn:hover { background:var(--brand-dark); border-color:var(--brand-dark); }
  .btn.on { background:transparent; color:var(--brand); }
  .btn.on:hover { border-color:var(--danger); color:var(--danger); }
  .btn[disabled] { opacity:.6; cursor:default; }
  /* sow-362: the OUTLINED treatment, for a host that asked for it (data-gbti-variant="ghost"). The website's
     author box and sidebar cards bake a ghost button; without this the upgraded control came back solid green
     and the same card looked different to a member and to a visitor. The default is unchanged, so every
     extension surface keeps the filled button it has today. */
  :host([data-gbti-variant="ghost"]) .btn { background:transparent; color:var(--fg); border-color:var(--line); }
  :host([data-gbti-variant="ghost"]) .btn:hover { background:transparent; border-color:var(--brand); color:var(--brand); }
  :host([data-gbti-variant="ghost"]) .btn.on { color:var(--brand); border-color:var(--brand); }
  :host([data-gbti-variant="ghost"]) .btn.on:hover { border-color:var(--danger); color:var(--danger); }
  /* The member profile header bakes a WHITE button, because it sits on the dark hero. Same reasoning as ghost:
     without this the header's button turned green the moment the page recognised the reader. */
  :host([data-gbti-variant="white"]) .btn { background:#fff; color:#25232b; border-color:#fff; }
  :host([data-gbti-variant="white"]) .btn:hover { background:#f3f2f0; border-color:#f3f2f0; }
  :host([data-gbti-variant="white"]) .btn.on { background:transparent; color:#fff; border-color:rgba(255,255,255,.5); }
  :host([data-gbti-variant="white"]) .btn.on:hover { border-color:var(--danger); color:var(--danger); }
  .tune { display:inline-flex; align-items:center; justify-content:center; cursor:pointer; width:38px; height:38px;
    border-radius:10px; border:1.5px solid var(--line); background:var(--panel); color:var(--muted);
    transition:color .15s ease, border-color .15s ease; }
  .tune:hover { color:var(--brand); border-color:var(--brand); }
`;

class GbtiSubscribe extends GbtiElement {
  static get observedAttributes() { return ['data-gbti-username', 'data-gbti-variant']; }
  attributeChangedCallback(name, oldV, newV) {
    if (name === 'data-gbti-variant' && oldV !== newV) { if (this.isConnected) this.render(); return; }
    if (name === 'data-gbti-username' && oldV !== newV) {
      this._loaded = false;
      this._following = undefined;
      if (this.isConnected) this.render();
    }
  }

  get _username() {
    const u = (this.dataset?.gbtiUsername || '').trim().toLowerCase();
    return /^[a-z0-9](?:-?[a-z0-9])*$/.test(u) ? u : '';
  }

  render() {
    const username = this._username;
    const following = this._following === true;
    const known = this._following !== undefined; // we have resolved the caller's follow state (paid)
    const label = !known ? 'Subscribe to activity' : following ? 'Following' : 'Subscribe to activity';
    const onCls = following ? 'on' : '';
    // SOW-186 C3: while following, a tune split-button opens the per-follow notification modal (what this member
    // sends you). It appears only once the live follow state is resolved (a signed-in follower), never on the
    // visitor fallback path.
    const tuneBtn = following && this._canFollow !== false
      ? `<button class="tune" type="button" data-tune aria-label="Notification settings for this member">${tune}</button>`
      : '';
    this.set(
      this.css(CSS) +
        `<span class="wrap"><button class="btn ${onCls}" type="button" aria-pressed="${following}" ${username ? '' : 'disabled'} aria-label="${label}">${mega}<span class="t">${label}</span></button>${tuneBtn}</span>`,
    );
    this.on('.btn', 'click', () => this._onClick());
    this.on('[data-tune]', 'click', () => { if (username) openNotifyModal(username, () => this._loadState(username)); });
    // Lazily resolve the caller's follow state once (paid members get the live toggle; others fall back).
    if (this.client && username && !this._loaded) this._loadState(username);
  }

  async _loadState(username) {
    this._loaded = true;
    try {
      const r = await this.client.getFollows();
      const list = Array.isArray(r) ? r : (r?.following ?? []);
      this._following = list.some((e) => (e?.username || '').toLowerCase() === username);
      this._canFollow = true;
    } catch {
      // The Worker denies a trial/visitor (paid-only). Leave the visitor path (route to membership on click).
      this._canFollow = false;
    }
    this.render();
  }

  _onClick() {
    const username = this._username;
    if (!username) return;
    if (!this.client || this._canFollow === false) { goSignin(); return; }
    this._toggle(username);
  }

  async _toggle(username) {
    const next = !(this._following === true);
    this._following = next; // optimistic
    this.render();
    try {
      const r = await this.client.setFollow({ username, on: next });
      const list = Array.isArray(r) ? r : (r?.following ?? null);
      if (list) this._following = list.some((e) => (e?.username || '').toLowerCase() === username);
      this.render();
    } catch (err) {
      this._following = !next; // revert
      this.render();
      if (err?.code === 'not-authenticated' || err?.code === 'follows-failed' || /paid|sign in/i.test(err?.message || '')) {
        goSignin();
      }
    }
  }
}

define('gbti-subscribe', GbtiSubscribe);
export { GbtiSubscribe };
