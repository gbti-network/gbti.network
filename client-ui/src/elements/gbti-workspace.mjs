// <gbti-workspace> (SOW-033): the member's management surface inside the extension. A tabbed view of everything
// they own (Articles / Prompts / Projects) plus (superadmins only, sow-404) their pull requests with live gate status, and a pinned profile
// row. Each content row opens the item IN PLACE in an embedded <gbti-content-editor> (open-inside-the-extension,
// the SOW-031 tie), reusing the exact gbti-content-list -> editor.load flow. PR rows classify into Proposed /
// Needs changes / Accepted / Declined via the pure classifyPull helper. Host-agnostic (consumes only the
// injected client) so it runs in the extension now and the npm CMS later. Fail-soft: every read falls back to an
// empty state, never throws.
import { GbtiElement, define, esc } from '../base.mjs';
import { classifyDraft, prLifecycle, prEvent, sortPullsByEvent, parseWorkspaceTab, editingFromHash, preparedRestore, parseWorkspaceEdit, parseWorkspaceEditShare, parseWorkspaceDraft, planHashRoute, buildingTag, tabScrollLeft, typeForContentPath, publicPathFor, submitAck, sortItems, filterByStatus, mergeTypeItems, sortModeFor, WORKSPACE_SORT_KEY, WORKSPACE_SCOPE_KEY, authoringEnabled, visibleTabs, resolveTab, visibleTiles, trialBanner, audienceTag, authorsIn, filterByAuthor, authorOf, profileStrip, isProfilePath, pageWindow, WORKSPACE_PAGE_SIZE, followPublishedItem, opensAsSavedDraft } from '../workspace-core.mjs';
import { relTime, absTime } from '../time-core.mjs'; // sow-221: the shared "time ago" + its tooltip stamp
import { readStored } from '../storage.mjs'; // sow-347: a stored-setting read that cannot throw

const SITE = 'https://gbti.network'; // SOW-173: the live site origin, prefixed onto a View link from the extension host
import { glyphFor } from '../cat-glyph.mjs'; // SOW-062: the SOW-049 type glyph, reused on the WorkBench list rows
import './gbti-content-editor.mjs';
import './gbti-share-list.mjs'; // sow-304: the Shares tab
import './gbti-saved.mjs';
import './gbti-subscriptions.mjs';
import './gbti-onboarding-progress.mjs'; // sow-343: the onboarding card in the Overview banner slot
import './gbti-profile-editor.mjs'; // sow-346: the Profile tab
import { openPreparedInto, preparedChanged } from '../prepared-editor.mjs'; // sow-427: prepared mode lives there, not here
import { WORKSPACE_CSS as CSS } from './workspace-css.mjs'; // the stylesheet, split out at the 900-line limit
import { withWorkspaceData } from './workspace-data.mjs'; // the loaders and caches, split out at the 900-line limit
import { checkDraftBehind, staleDraftRowMessage, openPublishedInto, rowDraftParts, BEHIND_ROW_CSS } from '../draft-behind.mjs'; // sow-482: a draft the article moved past
import { viewRowHtml, wireCopyPrompts, VIEW_ROWS_CSS, viewOnlyEditorState } from './workspace-view-rows.mjs'; // sow-508: the handbook's view-only rows

const TABS = [
  { id: 'overview', label: 'Overview' }, // SOW-052: the WorkBench hub (tiles + counts; PRs needing attention for a superadmin, sow-404)
  { id: 'post', label: 'Articles', type: 'post', authoring: true },
  { id: 'prompt', label: 'Prompts', type: 'prompt', authoring: true },
  { id: 'project', label: 'Projects', type: 'project', authoring: true },
  { id: 'share', label: 'Shares', authoring: true }, // sow-304: the member's own shares, edited through the composer (no `type`: the tab is a self-loading list, not a content-type list)
  { id: 'profile', label: 'Profile', authoring: true }, // sow-346: <gbti-profile-editor>, one instance kept across renders
  // SOW-085: the standalone Drafts tab is retired; fork-staged drafts (SOW-082) now merge into their content
  // type's list (a draft article under Articles), reached by the per-type Drafts filter.
  { id: 'prs', label: 'Pull requests', superadminOnly: true }, // sow-404: "Only superadmins should be interested in pull requests" (owner, 2026-09-25)
  { id: 'saved', label: 'Saved' }, // SOW-037: favorites + collections
  { id: 'subs', label: 'Following' }, // SOW-037: follows + membership (network members + news channels)
  { id: 'earnings', label: 'Earnings' }, // SOW-052: placeholder for referrals + rewards (SOW-007/008)
];

// sow-204: `authoring: true` above marks the tabs the owner's Option A removes from the EXTENSION
// (Articles, Prompts, Projects, Shares; the contribution Inbox that was also flagged is gone, sow-274). Saved and Following are deliberately NOT flagged: they are the
// curation surface the same ruling keeps, and they exist nowhere else in the extension, so flagging them
// would delete favorites, collections and follows from that host entirely. The decision logic is pure and
// lives in workspace-core (authoringEnabled / visibleTabs / resolveTab) so it is testable without a browser.
const isExtensionHost = () => typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);

// SOW-052: the overview tiles — each is a section of the WorkBench. `count` is filled from the loaded data;
// `href` deep-links (the workbench rail + the element both honor #tab=). Settings/Admin are separate pages.
const MEMBERSHIP_LABEL = { paid: 'Paid member', trial: 'Trial', trialing: 'Trial', expired: 'Expired', cancelled: 'Cancelled', none: 'Not a member', banned: 'Suspended', unknown: 'Not signed in' };

class GbtiWorkspace extends withWorkspaceData(GbtiElement) {
  connectedCallback() {
    // Initialize state BEFORE super.connectedCallback(), which synchronously calls render() (base.mjs) -> _body()
    // dereferences this._cache/_tab, so they must exist first; otherwise a TypeError aborts the whole mount and
    // the workspace renders nothing. (The same fix gbti-browse had before sow-502 removed it.)
    // SOW-036 P4: open on the tab named by the deep-link hash (workspace.html#tab=prompt), falling back to 'post'.
    // Lets the avatar menu route the member straight to "My prompts" / "My projects" / "My pull requests".
    this._tab = (typeof location !== 'undefined' && parseWorkspaceTab(location.hash)) || 'overview'; // SOW-052 default
    this._cache = {};   // type -> items[]
    this._prs = null;   // { prs }
    this._pollTimer = null; // SOW-072 P3: the single live PR-list poll timer id
    this._pollTries = 0;    // SOW-072 P3: poll attempts this viewing session (bounds a never-merging PR)
    this._overview = null; // SOW-052: { membership, role, counts, attention[] }
    // SOW-064 + sow-427: a #new=<type> deep link opens a BLANK editor (in prepared mode for #new=project&prepare=1).
    this._editing = editingFromHash(typeof location !== 'undefined' ? location.hash : '');
    // SOW-106 QA fix: an #edit=<path> / #draft=<type>:<slug> deep-link restores the open editor after a refresh.
    // Consumed by render() once the client exists (the SOW-070 client-arrival pattern).
    const hash = typeof location !== 'undefined' ? location.hash : '';
    this._restore = this._editing ? null : (() => {
      const path = parseWorkspaceEdit(hash);
      if (isProfilePath(path)) { this._tab = 'profile'; return null; } // sow-346: the generic editor mishandles profile links
      if (path) return { edit: path };
      const d = parseWorkspaceDraft(hash);
      return d ? { draft: d } : preparedRestore(hash); // sow-427: #prepare=<listing id> opens once the client arrives
    })();
    this._editShareId = parseWorkspaceEditShare(hash); // sow-304: `#tab=share&edit-share=<id>` opens that share in the composer
    this._page = 0; // SOW-062: the current content-list page (client-side paging; resets on tab switch)
    // SOW-085: the content-list controls. The SORT persists across sessions (one device-local pref); the STATUS
    // filter resets to All on each tab switch. `_viewList` is the merged+sorted+filtered list for the current
    // content tab, the index target the row action handlers read.
    this._sort = sortModeFor(readStored(WORKSPACE_SORT_KEY)); // sow-347: a blocked storage must not stop the WorkBench
    this._statusFilter = 'all';
    this._authorFilter = ''; // sow-317: the Network content author filter (session-only, like the status filter)
    this._viewList = [];
    // SOW-145: the content SCOPE (My content / Network content), superadmin-only. Unresolved (null) until the Overview
    // arrives with the caller's role + personal counts; treated as 'member' until then (a non-superadmin and the
    // pre-overview paint always list the member folder). `scopeFor` resolves it; persisted device-local like the sort.
    this._scope = null;
    this._scopeResolved = false;
    super.connectedCallback?.(); // base now renders the initial view with fields in place
    // sow-304: a live Shares list has looked for the deep-link id (found or not): stop re-issuing it.
    this.shadowRoot?.addEventListener('gbti-share-list-loaded', (e) => {
      const id = this._editShareId;
      this._editShareId = null;
      // A superadmin's Edit link on ANOTHER member's share page lands here in member scope, where My shares
      // cannot hold the id (2026-09-11). Once the role is known, move to Network shares for this visit only and
      // re-issue the id; the re-mounted list finds it there and opens the composer. A non-superadmin never
      // moves (scopeFor pins them to member and the Worker refuses network shares regardless), and a list that
      // has not resolved its role yet keeps the id for the render the resolve triggers.
      if (id && !e?.detail?.consumed) {
        if (!this._scopeResolved) { this._editShareId = id; return; }
        if (this._canScope() && this._scopeNow() === 'member') { this._editShareId = id; this._setScope('house', { persist: false }); }
      }
    });
    this.shadowRoot?.addEventListener('gbti-profile-saved', (e) => { this._ownProfile = { state: 'found', item: { frontmatter: e.detail?.frontmatter || {} } }; }); // sow-346
    this._loadProfile();
    this._ensureTab(this._tab);
    // SOW-145: the Overview carries the caller's role + personal counts, which resolve the content SCOPE and gate
    // the superadmin toggle. _ensureTab loads it only on the Overview tab, so a deep-link straight to a content
    // tab (the avatar menu's "My prompts" etc.) would never resolve the scope — load it eagerly in that case.
    if (this._tab !== 'overview') this._ensureOverview();
    // SOW-052: the WorkBench rail deep-links to #tab=<id>; switch the tab on a same-document hash change.
    this._onHash = () => {
      const h = typeof location !== 'undefined' ? location.hash : '';
      // SOW-104: planHashRoute (pure, tested) decides the action. A rail nav to a plain tab while an editor
      // pane is open is an explicit EXIT (matching the Back button, which also discards silently); a #new= opens the
      // editor; a different plain tab switches. The editor encodes &edit= in the hash, so a rail click to #tab=<t>
      // is a real hashchange even for the current tab.
      const plan = planHashRoute(h, { editing: !!this._editing, tab: this._tab });
      this._editShareId = parseWorkspaceEditShare(h); // sow-304: consumed by the Shares tab render
      // sow-304: a deep link arriving on the Shares tab from the SAME document (the share page opened in this
      // tab, or a bookmarked link pasted while here) is a plain hash change the planner reads as "none"; the
      // list must still be re-mounted so it hands the id to the composer.
      if (plan.action === 'none' && this._editShareId && this._tab === 'share' && !this._editing) { this.render(); return; }
      if (plan.action === 'exit') {
        this._editing = null;
        this._tab = plan.tab; this._page = 0; this._statusFilter = 'all'; this.render(); this._ensureTab(plan.tab);
      } else if (plan.action === 'openNew') {
        this._editing = editingFromHash(h); this.render(); // SOW-064 + sow-427
      } else if (plan.action === 'switchTab') {
        this._tab = plan.tab; this._page = 0; this._statusFilter = 'all'; this.render(); this._ensureTab(plan.tab);
      }
    };
    if (typeof window !== 'undefined') window.addEventListener('hashchange', this._onHash);
    this._wireStorageSync(); // SOW-073: cross-tab cache invalidation sync
  }

  disconnectedCallback() {
    if (typeof window !== 'undefined' && this._onHash) window.removeEventListener('hashchange', this._onHash);
    try { if (this._onStorage) globalThis.chrome?.storage?.onChanged?.removeListener?.(this._onStorage); } catch { /* ignore */ }
    this._clearPolls(); // SOW-072 P3: never leak a PR-status poll timer past teardown
    super.disconnectedCallback?.();
  }

  // SOW-083 P2: render the earnings dashboard (totals + the per-source breakdown), or the empty/explainer state.
  _renderEarnings() {
    const e = this._earnings;
    const money = (cents) => `$${((cents || 0) / 100).toFixed(2)}`;
    const hero = `<div class="ov-hero"><div><b>Earnings</b><br/><span class="muted">Revenue share from the members your work and your invites bring in.</span></div></div>`;
    if (!e || !Array.isArray(e.entries) || e.entries.length === 0) {
      return hero + `<p class="empty">No earnings yet. When someone joins through your invite link or via content you wrote, your share shows here: 30% when your content is the first touch, 10% when it is the last, a slice of the 5% collaboration pool, and a flat 10% lifetime commission on your invites. Distributions pay out after a 90-day hold. Copy your invite link under <a href="account.html">Settings</a>.</p>`;
    }
    // SOW-083 P3: prompt Stripe Connect payout setup when the member has earnings but is not ready to receive them.
    const ps = e.payoutSetup || { connected: false, ready: false };
    const setup = ps.ready ? '' : `<p class="empty" style="margin-bottom:12px">${ps.connected ? 'Your Stripe payout account is not finished. Complete setup' : 'Set up Stripe payouts'} under <a href="account.html">Settings</a> to receive your earnings.</p>`;
    const t = e.totals || {};
    const stat = (n, l) => `<div style="flex:1;min-width:110px"><div style="font:600 22px/1.1 var(--f-display,inherit)">${money(n)}</div><div class="muted" style="font-size:11px;text-transform:uppercase;letter-spacing:.04em">${esc(l)}</div></div>`;
    const totals = `<div style="display:flex;gap:16px;flex-wrap:wrap;margin:16px 0;padding:16px;border:1px solid var(--line-2,#ddd);border-radius:var(--r,8px)">${stat(t.lifetime, 'Lifetime')}${stat(t.paid, 'Paid')}${stat(t.payable, 'Ready')}${stat(t.held, 'Accruing')}</div>`;
    const roleLabel = { first: 'First touch', last: 'Last touch', invite: 'Invite', collab: 'Collaboration' };
    const stateLabel = { paid: 'Paid', payable: 'Ready', held: 'Accruing' };
    const label = (m, k) => esc(m[k] || String(k).replace(/\+/g, ' + '));
    const rows = e.entries.map((r) => `<tr><td style="padding:6px 8px">${label(roleLabel, r.role)}</td><td style="padding:6px 8px">${label(stateLabel, r.state)}</td><td style="padding:6px 8px;text-align:right">${money(r.amount)}</td></tr>`).join('');
    return hero + setup + totals + `<table style="width:100%;border-collapse:collapse;font-size:14px"><thead><tr style="text-align:left;color:var(--fg-mute,#888)"><th style="padding:6px 8px;font-weight:600">Source</th><th style="padding:6px 8px;font-weight:600">Status</th><th style="padding:6px 8px;font-weight:600;text-align:right">Amount</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  async _ensureTab(id) {
    const tab = TABS.find((t) => t.id === id);
    if (!tab) return;
    if (id === 'overview') { this._ensureOverview(); return; } // SOW-052
    if (id === 'earnings') { await this._loadEarnings(); return; } // SOW-083 P2: the member's earnings ledger
    // Saved / Subscriptions load themselves on connect (render() mounted them): nothing to preload, no extra render.
    if (id === 'saved' || id === 'subs') return;
    if (tab.type) { await this._swrContent(id, tab.type); this._loadDrafts(id); return; } // SOW-106 QA + SOW-085: drafts feed the staged-edits chips AND merge into the list
    if (id === 'prs' && this._role() === 'superadmin') { await this._swrPrs(id); } // sow-404: before the role is known, _ensureOverview loads it
  }

  // Render every row's gate label from the CURRENT this._prs: a MERGED PR is terminal-accepted (no gate reason to
  // show); an OPEN or CLOSED-declined PR fetches its gate status so a rejection shows its REASON (the silent-rejection
  // fix). Patches the .gate / .why nodes in place by data-n; safe to re-run on a poll tick (no full re-render).
  _renderAllPrLabels() {
    for (const pr of this._prs || []) {
      if (pr.merged === true || pr.state === 'merged') this._renderPrLabel(pr, null);
      else this._loadPrStatus(pr.number);
    }
  }
  _renderPrLabel(pr, status) {
    // SOW-072 P2: the shared lifecycle model drives the label/tone AND the inline rejection reason.
    const { label, tone, reason, needsAttention } = prLifecycle(pr, status);
    const tag = this.$(`.gate[data-n="${pr.number}"]`);
    if (tag) {
      tag.className = `gate tag ${tone}`;
      tag.textContent = label;
      if (reason) tag.title = reason;
    }
    // A rejection is never silent: surface the gate reason as visible text, not just a hover tooltip.
    const why = this.$(`.why[data-n="${pr.number}"]`);
    if (why) {
      if (needsAttention && reason) { why.textContent = reason; why.hidden = false; }
      else { why.textContent = ''; why.hidden = true; }
    }
  }

  // ----- rendering -----
  // sow-168: on a phone the tab strip scrolls sideways, so a deep-linked or persisted tab past the right edge
  // (Earnings, say) would otherwise read as "no tab selected". Moves the STRIP only, never the page: render()
  // also fires on data arrival while the member may be scrolled down the list, and scrollIntoView would yank
  // the page back to the strip.
  _revealTab() {
    const strip = this.$('.tabs');
    const on = this.$('.tab.on');
    if (!strip || !on) return;
    const left = tabScrollLeft({ scrollLeft: strip.scrollLeft, clientWidth: strip.clientWidth, scrollWidth: strip.scrollWidth, left: on.offsetLeft, width: on.offsetWidth });
    if (left != null) strip.scrollLeft = left;
  }

  // sow-508: view-only (the handbook) opens no editor except a superadmin's prepared listing (viewOnlyEditorState).
  _viewOnly() { return typeof this.hasAttribute === 'function' && this.hasAttribute('view-only'); }

  render() {
    if (this._viewOnly()) { ({ editing: this._editing, restore: this._restore } = viewOnlyEditorState(this._editing, this._restore)); if (this._tab === 'overview') this._tab = 'post'; }
    this._clearPolls(); // SOW-072 P3: a re-render replaces the rows (and fires on a client/sign-out change) -> stop the
    // poll; the PR tab re-arms it via _ensureTab -> _loadPrStatuses, and a sign-out leaves it stopped.
    // SOW-112 QA fix: consume the #edit= / #draft= deep-link once the client is available (render fires on
    // client arrival via the setClient subscriber). One-shot: cleared before the async open so it never loops.
    if (this._restore && this.client) {
      const r = this._restore;
      this._restore = null;
      if (r.edit) this._openItem(r.edit, typeForContentPath(r.edit) || 'post');
      else if (r.draft) this._openDraft({ type: r.draft.type, slug: r.draft.slug }); else if (r.prepare) openPreparedInto(this, r.prepare); // sow-427
    }
    if (this.client && !this._ownProfileAsked) this._loadProfile(); // sow-346
    if (typeof document !== 'undefined') document.body?.classList.toggle('gbti-editing', !!this._editing); // SOW-062 P6: paint .nt-main solid while editing (kills glass bleed)
    if (this._editing) {
      this.set(this.css(CSS) + `<button class="btn back" data-back type="button">&larr; Back to my work</button><gbti-content-editor></gbti-content-editor>`);
      this.on('[data-back]', 'click', () => { this._editing = null; this._writeHash(`#tab=${encodeURIComponent(this._tab)}`); this.render(); });
      const ed = this.$('gbti-content-editor');
      const e = this._editing;
      // SOW-062 P6 + SOW-106 QA: path resolves the cover preview; staged drives the fork-draft meta.
      // SOW-145: an EDIT carries a house/ path the editor infers scope from; a NEW item has no path, so the
      // current workspace scope decides (a superadmin in House scope creates house content).
      if (ed?.load) ed.load(e.type, e.frontmatter, e.body, e.path, { staged: e.staged, scope: e.path ? undefined : this._scopeNow(), store: e.store, base: e.base ?? null, prevBase: e.prevBase ?? null, behind: e.behind ?? null, prepared: e.prepared ?? null, authorTarget: e.authorTarget ?? null, authorNote: e.authorNote ?? null, skillFile: e.skillFile ?? null }); // sow-482: the version it started from, and whether the article moved past it // sow-326: the saved author note travels too, or the editor prefills from the wrong source // sow-194: store lets Preview render a repo draft from canonical, no KV shadow
      // SOW-106: surface the fork-draft state and any schema drift together in the editor status line.
      const notes = [];
      if (e.staged) notes.push('You are editing your saved draft. It is not live until you Publish.');
      if (e.invalidNote) notes.push(`This draft no longer matches the current schema: ${e.invalidNote} Fix the listed fields and Save.`);
      if (notes.length && ed?.out) ed.out(esc(notes.join(' ')), e.invalidNote ? 'danger' : 'muted');
      // SOW-073: publishing/editing from the embedded editor invalidates the affected type (+ Overview + PRs) so the
      // workbench reflects the change immediately on return, never a stale list.
      // sow-326: the editing state stops being a staged draft the moment the publish succeeds. The ed.load()
      // call above re-feeds `{ staged: e.staged }` into load() on every workspace render, and load() is the only writer
      // of the editor's flag, so clearing the editor's copy alone would be undone by the next repaint.
      // sow-477: and it follows the item to the path the publish returned, so a reload after a change of author or
      // permalink reopens the item where it now lives (the old path no longer exists, and failed to open silently).
      // This replaced a 'gbti-renamed' listener that did the same for renames; nothing had emitted that event in a while.
      ed?.addEventListener('gbti-published', (ev) => {
        const before = this._editing?.path;
        this._editing = followPublishedItem(this._editing, ev?.detail);
        if (this._editing && this._editing.path && this._editing.path !== before) this._writeHash(`#tab=${encodeURIComponent(this._tab)}&edit=${encodeURIComponent(this._editing.path)}`);
        this._onPublished(e.type);
      });
      ed?.addEventListener('gbti-draft-saved', () => this._onDraftSaved()); // SOW-082
      ed?.addEventListener('gbti-open-published', (ev) => openPublishedInto(this, ev?.detail)); // sow-482
      ed?.addEventListener('gbti-prepared-change', (ev) => preparedChanged(this, ev.detail)); // sow-427: survives the next repaint; a saved listing's hash reopens it
      return;
    }
    const shown = visibleTabs(TABS, this._authoring(), this._role()); // sow-404: the role hides superadmin-only tabs
    // A deep link (#tab=post) or a persisted tab can name a tab this host no longer shows; landing on
    // it would paint an empty body, which reads as a broken page rather than a removed feature.
    this._tab = resolveTab(this._tab, TABS, this._authoring(), this._role()) ?? this._tab;
    const tabs = shown.map((t) => {
      // SOW-085: count badges on the content tabs + Pull requests (superadmins, sow-404), from already-loaded
      // data only; hidden while unknown or 0.
      const n = this._tabCount(t);
      const badge = n ? `<span class="tbadge">${esc(n)}</span>` : '';
      return `<button class="tab ${t.id === this._tab ? 'on' : ''}" data-tab="${t.id}" type="button" role="tab" aria-selected="${t.id === this._tab}">${esc(t.label)}${badge}</button>`;
    }).join('');
    this.set(this.css(CSS + BEHIND_ROW_CSS + VIEW_ROWS_CSS) + `${this._profileHtml()}<div class="wb"><div class="tabs" role="tablist">${tabs}</div><div data-body>${this._body()}</div></div>`); // sow-163: .wb is the rail grid // sow-508: VIEW_ROWS_CSS hides the strip and the tabs when view-only // sow-163: .wb is the rail grid
    if (this._tab === 'profile') this.$('[data-profile-slot]')?.append(this._profileEd ||= document.createElement('gbti-profile-editor')); // sow-346: kept, so a repaint never loses typed edits
    this._revealTab();
    this.$$('[data-tab]').forEach((b) => b.addEventListener('click', () => { this._tab = b.dataset.tab; this._msg = null; this._draftMsg = null; this._page = 0; this._statusFilter = 'all'; this.render(); this._ensureTab(this._tab); })); // SOW-085: a direct tab click resets the page + filter (was a gap)
    this._wireBody();
  }

  /** sow-204: authoring is ON everywhere except the extension; an explicit attribute overrides either way. */
  // render() calls this, and render() must survive a DOM-FREE instance: base.mjs falls back to `class {}`
  // when HTMLElement is undefined, so in the node suite there is no getAttribute to call. That contract is
  // what test/ui-mount-safety.test.mjs enforces, and reading the attribute unguarded broke it. No attribute
  // is reachable in that environment, so null is the honest answer and authoringEnabled applies its default.
  _authoring() {
    const attr = typeof this.getAttribute === 'function' ? this.getAttribute('authoring') : null;
    return authoringEnabled(attr, isExtensionHost());
  }

  _profileHtml() { const p = profileStrip(this._ownProfile, this._tab); return p ? `<div class="profile"><span class="lbl">Profile</span> <b>${esc(p.name)}</b><button class="btn" data-profile type="button">${esc(p.action)}</button></div>` : ''; } // sow-346

  _body() {
    const tab = TABS.find((t) => t.id === this._tab);
    if (this._tab === 'overview') return this._overviewHtml(); // SOW-052
    if (this._tab === 'earnings') return this._renderEarnings(); // SOW-083 P2: the member revenue dashboard
    // sow-304: the member's own shares; a pending `edit-share=<id>` deep link rides as an attribute the list consumes once.
    // The id is NOT cleared here: every render re-mounts the list, and the first instance is usually replaced
    // (client arrival, the overview load) before its request returns. The list announces each completed load and
    // the listener in connectedCallback drops the id then, so exactly one live list ever emits the edit.
    // The Shares tab carries the same My content / Network content switch the content tabs do (superadmin only;
    // the owner found it missing here on 2026-09-11, so Network shares were reachable only by switching on
    // another tab first). The buttons are wired by the same [data-scope] handler in _wireBody.
    if (this._tab === 'share') {
      const scopeBar = this._canScope() ? `<div class="lc-bar">${this._scopeSwitchHtml()}</div>` : '';
      return `${scopeBar}<gbti-share-list${this._scopeNow() === 'house' ? ' scope="network"' : ''}${this._editShareId ? ` edit-id="${esc(this._editShareId)}"` : ''}></gbti-share-list>`; // sow-317: every member's shares in Network scope
    }
    if (this._tab === 'profile') return '<div data-profile-slot></div>'; // sow-346: render() moves the kept editor in
    if (this._tab === 'saved') return `<gbti-saved></gbti-saved>`; // SOW-037
    if (this._tab === 'subs') return `<gbti-subscriptions></gbti-subscriptions>`; // SOW-037
    if (this._tab === 'prs') {
      // sow-221: newest event first, so the tab reads as a history. The Worker returns GitHub's `sort=updated`
      // order, which is close but not the same thing: a PR merged today can sit below one whose branch was
      // touched later. Sorting on the event we actually DISPLAY keeps the order and the label consistent.
      const prs = this._prs === null ? null : sortPullsByEvent(this._prs);
      if (prs === null) return `<p class="empty">Loading your pull requests...</p>`;
      if (prs.length === 0) return `<p class="empty">No pull requests yet. Publish from the site or the CMS and they show here.</p>`;
      // SOW-085: paginate the PR list too (same 15/page pager as the content tabs); rows key on pr.number, so a
      // slice is safe. The per-PR gate status still resolves live for the visible page after the paint.
      // sow-377: the window arithmetic is shared with the content list and the Shares tab.
      const { page, pages, start, end } = pageWindow(prs.length, this._page, WORKSPACE_PAGE_SIZE);
      const rows = prs.slice(start, end).map((pr) => {
        // The state pill on the right already says WHERE the PR stands ("Accepted"), so the meta line names the
        // event that produced the timestamp instead of repeating it: "#271 on GitHub, merged 2 hours ago".
        // A payload without timestamps (an un-deployed Worker) yields no verb and the row reads as before.
        const ev = prEvent(pr);
        const when = ev.at ? ` <span class="when" title="${esc(absTime(ev.at))}">${esc(ev.verb)} ${esc(relTime(ev.at))}</span>` : '';
        return `<li class="row">
        <span class="t"><b>${esc(pr.title || ('PR #' + pr.number))}</b><span class="meta"><a href="${esc(pr.html_url || '#')}" target="_blank" rel="noopener">#${esc(pr.number)}</a> on GitHub${when}</span><span class="why" data-n="${esc(pr.number)}" hidden></span></span>
        <span class="right"><span class="gate tag" data-n="${esc(pr.number)}">checking...</span></span></li>`;
      }).join('');
      const pager = pages > 1 ? `<div class="pager">`
        + `<button class="btn" data-page="${page - 1}" type="button"${page === 0 ? ' disabled' : ''}>&larr; Prev</button>`
        + `<span class="pager-n">Page ${page + 1} of ${pages}</span>`
        + `<button class="btn" data-page="${page + 1}" type="button"${page >= pages - 1 ? ' disabled' : ''}>Next &rarr;</button></div>` : '';
      return `<ul class="rows">${rows}</ul>${pager}`;
    }
    // SOW-085: merge the type's canonical content with its fork-staged drafts (SOW-082), then apply the shared
    // list controls (sort -> status filter) before the existing client-side paging. `this._viewList` is the index
    // target the row action handlers in _wireBody read.
    const type = tab?.type;
    const content = this._cache?.[this._ck(type)]; // SOW-145: read the scope-keyed slot (house vs member)
    if (!content) return `<p class="empty">Loading...</p>`;
    // SOW-145: house content publishes directly (no fork-staged house drafts in v1), so never merge the member's
    // fork drafts into the house list; the member scope keeps the SOW-085 merged-draft view.
    const typeDrafts = this._scopeNow() === 'house' ? [] : (this._drafts || []).filter((d) => d.type === type);
    // sow-317: in Network scope the author filter narrows first; member scope has one author and ignores it.
    const scoped = this._scopeNow() === 'house' ? filterByAuthor(content, this._authorFilter) : content;
    const view = filterByStatus(sortItems(mergeTypeItems(scoped, typeDrafts), this._sort), this._statusFilter);
    this._viewList = view;
    const controls = this._listControls();
    // SOW-085: the status-flip ack (_msg) AND draft-action errors (_draftMsg, previously shown on the Drafts tab)
    // both surface here now that drafts live in the content list.
    const note = (this._msg || this._draftMsg) ? `<p class="empty">${esc(this._msg || this._draftMsg)}</p>` : '';
    // The "drafts are saved privately" copy that lived on the Drafts tab now shows only when the Drafts filter is on.
    const draftNote = this._statusFilter === 'draft'
      ? (this._scopeNow() === 'house'
        ? `<p class="muted draft-intro">Unpublished items across the network. Republish restores one to the site.</p>`
        : `<p class="muted draft-intro">Drafts are saved privately. Save work here, then publish it to the network when you are ready.</p>`) : '';
    if (view.length === 0) {
      const empty = this._statusFilter === 'all' ? `No ${esc(tab.label.toLowerCase())} yet.`
        : this._statusFilter === 'draft' ? `No drafts in ${esc(tab.label)}.`
          : `No published ${esc(tab.label.toLowerCase())}.`;
      return `${controls}${draftNote}${note}<p class="empty">${empty}</p>`;
    }
    const paid = this._overview ? this._overview.membership === 'paid' : true;
    // sow-377: one page-window helper across the three WorkBench lists, so they cannot drift apart.
    const { page, pages, start, end } = pageWindow(view.length, this._page, WORKSPACE_PAGE_SIZE);
    const rows = view.slice(start, end).map((it, j) => {
      const i = start + j; // absolute index into this._viewList for the action handlers
      if (this._viewOnly()) return viewRowHtml(it, i, { drafts: this._drafts || [], publicPath: it.status === 'published' && !it.unlisted ? publicPathFor({ type: it.type, path: it.path }) : null, isExt: typeof location !== 'undefined' && location.protocol === 'chrome-extension:', site: SITE }); // sow-508
      return it.isDraft ? this._draftRow(it, i, paid) : this._contentRow(it, i);
    }).join('');
    const pager = pages > 1 ? `<div class="pager">`
      + `<button class="btn" data-page="${page - 1}" type="button"${page === 0 ? ' disabled' : ''}>&larr; Prev</button>`
      + `<span class="pager-n">Page ${page + 1} of ${pages}</span>`
      + `<button class="btn" data-page="${page + 1}" type="button"${page >= pages - 1 ? ' disabled' : ''}>Next &rarr;</button></div>` : '';
    return `${controls}${draftNote}${note}<ul class="rows">${rows}</ul>${pager}`;
  }

  // SOW-085: a tab's count badge value, from data ALREADY loaded (no fetch just for a badge). Content tabs use
  // the exact merged count once their list is cached, else the eager Overview count; PRs use the loaded PR list.
  // 0 / unknown -> the caller hides the badge.
  _tabCount(t) {
    const counts = this._overview?.counts;
    if (t.id === 'prs') return Array.isArray(this._prs) ? this._prs.length : (counts?.prs ?? 0);
    if (t.type) {
      // SOW-145: in house scope the badge counts the loaded house list (no fork drafts, no personal-count
      // fallback, which would be the WRONG number); member scope keeps the merged personal count + eager fallback.
      if (this._scopeNow() === 'house') {
        const houseContent = this._cache?.[this._ck(t.type)];
        return houseContent ? houseContent.length : 0;
      }
      const content = this._cache?.[t.type];
      if (content) return mergeTypeItems(content, (this._drafts || []).filter((d) => d.type === t.type)).length;
      return counts?.[t.type] ?? 0;
    }
    return 0;
  }

  // SOW-085: the shared list-controls bar (sort + published/draft filter). Rendered above every content list.
  /** SOW-145: the My content / Network content switch, one markup for the content tabs and the Shares tab. */
  _scopeSwitchHtml() {
    const now = this._scopeNow();
    const scopeBtn = (v, label) => `<button class="lc-scope ${now === v ? 'on' : ''}" data-scope="${v}" type="button" aria-pressed="${now === v}">${label}</button>`;
    return `<div class="lc-scopes" role="group" aria-label="Content scope">${scopeBtn('member', 'My content')}${scopeBtn('house', 'Network content')}</div>`;
  }

  // SOW-145: a superadmin also gets a scope switch (My content / Network content) on the far left; a non-superadmin
  // never sees it (and the server re-checks the house gate regardless).
  _listControls() {
    const f = (v, label) => `<button class="lc-f ${this._statusFilter === v ? 'on' : ''}" data-filter="${v}" type="button">${label}</button>`;
    const opt = (v, label) => `<option value="${v}"${this._sort === v ? ' selected' : ''}>${label}</option>`;
    const now = this._scopeNow();
    const scopeSwitch = this._canScope() ? this._scopeSwitchHtml() : '';
    // sow-317: in Network scope, an author filter over the loaded list (every author present, "All members" first).
    let authorPick = '';
    if (now === 'house') {
      const tab = TABS.find((t) => t.id === this._tab);
      const authors = authorsIn(this._cache?.[this._ck(tab?.type)] || []);
      const cur = this._authorFilter || '';
      authorPick = `<label class="lc-sort lc-author"><span class="lc-sl">Author</span><select data-author aria-label="Filter by author"><option value=""${cur ? '' : ' selected'}>All members</option>`
        + authors.map((a) => `<option value="${esc(a)}"${cur === a ? ' selected' : ''}>@${esc(a)}</option>`).join('') + `</select></label>`;
    }
    return `<div class="lc-bar">`
      + scopeSwitch
      + authorPick
      + `<div class="lc-filter" role="group" aria-label="Filter by status">${f('all', 'All')}${f('published', 'Published')}${f('draft', 'Drafts')}</div>`
      + `<label class="lc-sort"><span class="lc-sl">Sort</span><select data-sort aria-label="Sort">${opt('newest', 'Newest')}${opt('oldest', 'Oldest')}${opt('updated', 'Recently updated')}${opt('title-asc', 'Title A-Z')}${opt('title-desc', 'Title Z-A')}</select></label>`
      + `</div>`;
  }

  // SOW-145: switch the content scope (My content <-> House content), persist it, reset the page + status filter,
  // and load the newly-active scope's list for the current tab (the scope-keyed cache makes a repeat switch instant).
  _setScope(scope, { persist = true } = {}) {
    if (scope !== 'member' && scope !== 'house') return;
    if (scope === this._scopeNow()) return;
    this._scope = scope;
    this._scopeResolved = true; // an explicit choice pins it (the auto empty-personal default no longer applies)
    // persist:false is the deep-link move onto another member's share: a visit, not a preference the next
    // WorkBench open should inherit.
    if (persist) { try { if (typeof localStorage !== 'undefined') localStorage.setItem(WORKSPACE_SCOPE_KEY, scope); } catch { /* private mode */ } }
    this._authorFilter = ''; // sow-317
    this._page = 0;
    this._statusFilter = 'all';
    this.render();
    if (!this._editing) this._ensureTab(this._tab);
  }

  // SOW-085: a canonical content row (its index is into this._viewList). SOW-062 glyph + Manage; SOW-106 the
  // staged-edits chip + the reversible self-unpublish/republish flip.
  _contentRow(it, i) {
    const g = glyphFor(null, it.type);
    const status = it.status ? `<span class="tag ${it.status === 'published' ? 'ok' : ''}">${esc(it.status)}</span>` : '';
    // Who can read this item, told from the item itself (sow-458: the editorial review it used to report is retired).
    const aud = audienceTag(it);
    const vis = aud ? `<span class="tag" title="${esc(aud.title)}">${esc(aud.label)}</span>` : '';
    const dp = rowDraftParts({ draft: (this._drafts || []).find((d) => d.path === it.path), item: it, index: i, esc, discardedPath: this._discardedPath }), stagedTag = dp.tag, bt = buildingTag(it); // sow-482: staged edits, or the amber behind line // sow-454: bt = published but not rebuilt yet, so no public page and no View link
    const flip = it.status === 'published'
      ? `<button class="btn" data-status="${i}" data-to="draft" type="button">Unpublish</button>`
      : it.status === 'draft'
        ? `<button class="btn" data-status="${i}" data-to="published" type="button">Republish</button>`
        : '';
    // SOW-173: a View link to the live public page, shown only for a PUBLISHED item (drafts and fork-staged rows
    // have no public page). Host-aware: a same-origin path on the website, the absolute site URL in a new browser
    // tab in the extension (chrome-extension:// pages cannot resolve a site-relative path), mirroring the workspace's
    // existing external-link pattern (the PR + membership anchors).
    const pub = it.status === 'published' && !bt ? publicPathFor({ type: it.type, path: it.path }) : null;
    const isExt = (typeof location !== 'undefined' && location.protocol === 'chrome-extension:');
    const view = pub
      ? `<a class="btn" href="${esc(isExt ? SITE + pub : pub)}"${isExt ? ' target="_blank" rel="noopener"' : ''} title="View the live page">View</a>`
      : '';
    // sow-317: in Network scope every row names its author; the list mixes every member's items.
    const who = this._scopeNow() === 'house' && authorOf(it) ? `<span class="tag who">@${esc(authorOf(it))}</span>` : '';
    return `<li class="row"><span class="gl" style="--ka:${esc(g.accent)}"><svg viewBox="0 0 24 24" aria-hidden="true">${g.svg}</svg></span>`
      + `<span class="t"><b>${esc(it.title)}</b><span class="meta">${esc(it.type || '')}</span>${dp.line}</span>`
      + `<span class="right">${who}${status} ${bt ? `<span class="tag" title="${esc(bt.title)}">${esc(bt.label)}</span>` : ''}${stagedTag} ${vis}${view}<button class="btn" data-edit="${i}" type="button">Manage</button>${flip}</span></li>`;
  }

  // SOW-052: the Overview hub — a membership line, a tile per section (with counts; tiles deep-link via #tab=),
  // and (superadmins only, sow-404) the pull requests needing attention. Tiles are <a> links so they need no JS wiring.
  _overviewHtml() {
    const ov = this._overview;
    if (!ov) return `<p class="empty">Loading your WorkBench...</p>`;
    const c = ov.counts;
    const mLabel = MEMBERSHIP_LABEL[ov.membership] || 'Member';
    const isStaff = ['moderator', 'admin', 'superadmin'].includes(ov.role);
    // sow-158 host-awareness fix: Settings + Admin are SEPARATE pages, not tabs, so they need a host-aware base.
    // In the extension they are `account.html` / `admin.html`; on the website they are `/account/` / `/admin/`. A
    // bare `account.html` resolved to /workbench/account.html -> 404 on the site (the same 404 class as the tabs).
    const isExt = (typeof location !== 'undefined' && location.protocol === 'chrome-extension:');
    const settingsHref = isExt ? 'account.html' : '/account/';
    const adminHref = isExt ? 'admin.html' : '/admin/';
    const tiles = [
      // The workspace's OWN tab nav uses a BARE `#tab=` hash, not the extension page `workspace.html#tab=`. On the
      // website the workspace lives at /workbench/, so `workspace.html#...` resolved to /workbench/workspace.html
      // -> 404. A bare hash stays on the current page (extension workspace.html OR website /workbench/) and the
      // _onHash listener switches the tab in place, no reload, on BOTH hosts.
      { nm: 'Articles', href: '#tab=post', n: c.post },
      { nm: 'Prompts', href: '#tab=prompt', n: c.prompt },
      { nm: 'Projects', href: '#tab=project', n: c.project },
      { nm: 'Shares', href: '#tab=share', n: c.share }, // sow-304
      { nm: 'Pull requests', href: '#tab=prs', n: c.prs },
      { nm: 'Saved', href: '#tab=saved', n: c.saved },
      { nm: 'Following', href: '#tab=subs', n: c.subs },
      { nm: 'Earnings', href: '#tab=earnings', n: null },
      { nm: 'Settings', href: settingsHref, n: null },
      ...(isStaff ? [{ nm: 'Admin tools', href: adminHref, n: null }] : []),
    ];
    const tileHtml = visibleTiles(tiles, TABS, this._authoring(), this._role()) // sow-204 + sow-404: see visibleTiles in workspace-core
      .map((t) => `<a class="ov-tile" href="${esc(t.href)}"><span class="ov-n">${t.n == null ? '' : esc(t.n)}</span><span class="ov-nm">${esc(t.nm)}</span></a>`).join('');
    const draft = c.drafts ? `<span class="ov-draft">${esc(c.drafts)} draft${c.drafts === 1 ? '' : 's'} in progress</span>` : '';
    // SOW-075 / sow-316: the banner slot. A trial member (drafts only; publishing is paid) or a paid member below Curator
    // gets ONE banner, never both. sow-343: the onboarding card sits under it and hides itself once setup is done.
    const tb = trialBanner(ov.membership, this._authoring()); // the copy decisions live in workspace-core
    const trialHtml = !tb ? ''
      : `<div class="ov-trial"><div><b>${esc(tb.headline)}</b><br/><span>${esc(tb.body)}</span></div>`
        + `<a class="ov-up" href="${esc(tb.ctaHref)}" target="_blank" rel="noopener">${esc(tb.ctaLabel)}</a></div>`;
    const att = this._role() !== 'superadmin' ? '' : '<h3 class="ov-h3">Pull requests</h3>' + (ov.attention.length // sow-404: a superadmin's alone
      ? `<ul class="ov-att">${ov.attention.map((a) => `<li><span class="tag ${esc(a.tone)}">${esc(a.label)}</span> <a href="${esc(a.url || '#')}" target="_blank" rel="noopener">${esc(a.title)}</a></li>`).join('')}</ul>`
      : `<p class="muted">No pull requests need your attention.</p>`);
    return `<div class="ov">
      <div class="ov-hero"><div><b>Your WorkBench</b><br/><span class="muted">Membership: ${esc(mLabel)}</span></div>${draft}</div>
      ${trialHtml}<gbti-onboarding-progress></gbti-onboarding-progress>
      <div class="ov-tiles">${tileHtml}</div>
      ${att}
    </div>`;
  }

  // SOW-082 + SOW-085: a fork-staged draft row, MERGED into its content type's list. The lifecycle state (Staged
  // -> Submitted / Needs changes -> Published / Declined via classifyDraft), Manage / Publish / Discard. `i` is the
  // index into this._viewList; the actions carry data-drow-* so _wireBody looks the draft up there.
  _draftRow(d, i, paid) {
    const g = glyphFor(null, d.type);
    const isRepo = d.store === 'repo'; // sow-194: a status:draft item committed to the public repo
    const { label, tone } = classifyDraft({ pull: d.pull, store: d.store });
    const vis = d.visibility === 'members' ? `<span class="tag">members</span>` : '';
    // sow-194: a repo draft lives in the PUBLIC repo, so it is readable on GitHub even while unpublished on the
    // site. Say so, so a Drafts row is never mistaken for private review.
    const repoNote = isRepo ? `<span class="tag" title="Committed to the public repository, so it is readable on GitHub even though it is not published on the site.">public repo</span>` : '';
    // SOW-106 Phase C: the schema drifted since this draft was saved; it needs fixing before it can publish.
    const bad = d.valid === false ? `<span class="tag bad" title="${esc(d.invalidReason || 'no longer matches the current schema')}">Invalid</span>` : '';
    const pub = label === 'Published' ? ''
      : paid
        ? `<button class="btn" data-drow-publish="${i}" type="button">Publish</button>`
        : `<a class="btn" href="https://gbti.network/membership/" target="_blank" rel="noopener" title="Publishing requires a paid membership">Upgrade to publish</a>`;
    // sow-194: a repo draft is committed to the network; discarding it is a delete request, not a from-here
    // action, so omit the Discard control rather than surface one that always fails.
    const discard = isRepo ? '' : `<button class="btn" data-drow-discard="${i}" type="button">Discard</button>`;
    return `<li class="row"><span class="gl" style="--ka:${esc(g.accent)}"><svg viewBox="0 0 24 24" aria-hidden="true">${g.svg}</svg></span>`
      + `<span class="t"><b>${esc(d.title)}</b><span class="meta">${esc(d.type)} · draft${d.pendingSlug ? ` (renames to ${esc(d.pendingSlug)} on publish)` : ''}</span></span>`
      + `<span class="right"><span class="tag ${esc(tone)}">${esc(label)}</span>${repoNote}${d.pendingSlug ? `<span class="tag">rename pending</span>` : ''}${bad}${vis}`
      + `<button class="btn" data-drow-edit="${i}" type="button">Manage</button>${pub}`
      + `${discard}</span></li>`;
  }

  _wireBody() {
    // sow-346: the strip opens the Profile tab. A host without authoring tabs (the extension, sow-204) opens the
    // WEBSITE WorkBench on that tab in a new tab instead.
    this.on('[data-profile]', 'click', () => {
      if (!this._authoring() && typeof window !== 'undefined') {
        window.open('https://gbti.network/workbench/#tab=profile', '_blank', 'noopener');
        return;
      }
      this._tab = 'profile'; this._writeHash('#tab=profile'); this.render();
    });
    const tab = TABS.find((t) => t.id === this._tab);
    if (tab?.type) {
      // SOW-085: all row actions index into this._viewList (the merged + sorted + filtered list).
      const view = () => this._viewList || [];
      this.$$('[data-edit]').forEach((b) => b.addEventListener('click', () => {
        const it = view()[Number(b.dataset.edit)];
        if (it) this._openItem(it.path, it.type);
      }));
      // SOW-106 Phase B: flip an own item's status (unpublish/republish) through the gated own-folder PR.
      this.$$('[data-status]').forEach((b) => b.addEventListener('click', () => {
        const it = view()[Number(b.dataset.status)];
        if (it) this._setItemStatus(it, b.dataset.to, b, this._ck(tab.type)); // SOW-145: refetch the ACTIVE scope's slot
      }));
      // SOW-085: the merged fork-staged draft rows (SOW-082 affordances).
      this.$$('[data-drow-edit]').forEach((b) => b.addEventListener('click', () => { const d = view()[Number(b.dataset.drowEdit)]; if (d) this._openDraft(d); }));
      this.$$('[data-drow-publish]').forEach((b) => b.addEventListener('click', () => { const d = view()[Number(b.dataset.drowPublish)]; if (d) this._publishDraft(d, b); }));
      this.$$('[data-drow-discard]').forEach((b) => b.addEventListener('click', () => { const d = view()[Number(b.dataset.drowDiscard)]; if (d) this._discardDraft(d, b); }));
      wireCopyPrompts(this.$$('[data-copy-prompt]'), view, () => this._drafts || []); // sow-508
      this.$$('[data-behind-discard]').forEach((b) => b.addEventListener('click', () => { const it = view()[Number(b.dataset.behindDiscard)]; const d = it && (this._drafts || []).find((x) => x.path === it.path); if (d) this._discardDraft(d, b); })); // sow-482
      // SOW-085: the shared list controls. Sort persists (one device-local key); the status filter is session-only.
      this.$('[data-sort]')?.addEventListener('change', (e) => {
        this._sort = sortModeFor(e.target.value);
        try { if (typeof localStorage !== 'undefined') localStorage.setItem(WORKSPACE_SORT_KEY, this._sort); } catch { /* private mode */ }
        this._page = 0; this.render();
      });
      this.$$('[data-filter]').forEach((b) => b.addEventListener('click', () => { this._statusFilter = b.dataset.filter; this._page = 0; this.render(); }));
      this.$('[data-author]')?.addEventListener('change', (e) => { this._authorFilter = String(e.target.value || ''); this._page = 0; this.render(); }); // sow-317
    }
    // SOW-145: the superadmin scope switch (My content / Network content). Wired OUTSIDE the content-tab block
    // since 2026-09-11: the Shares tab renders the same switch, and while this sat inside `if (tab?.type)` its
    // buttons painted there and did nothing (the harness showed the click leaving scope, list and calls untouched).
    this.$$('[data-scope]').forEach((b) => b.addEventListener('click', () => this._setScope(b.dataset.scope)));
    // SOW-062 + SOW-085: client-side paging, wired for whichever pager is present (content tabs OR Pull requests).
    this.$$('[data-page]').forEach((b) => b.addEventListener('click', () => {
      if (b.hasAttribute('disabled')) return;
      this._page = Number(b.dataset.page) || 0;
      this.render(); // re-renders the slice + re-wires via _wireBody
    }));
  }

  // SOW-106 Phase B: member self-unpublish/republish. A reversible status flip on the member's OWN canonical
  // item, via the normal gated PR (auto-merges like any own-folder change; live at the next deploy).
  async _setItemStatus(it, to, btn, cacheType) {
    if (!it?.path || (to !== 'draft' && to !== 'published')) return;
    const ask = to === 'draft'
      ? `Unpublish "${it.title}"? It is set to draft and removed from public view (reversible; the file stays in the repo).`
      : `Republish "${it.title}"? It returns to public view.`;
    if (typeof confirm === 'function' && !confirm(ask)) return;
    const orig = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = to === 'draft' ? 'Unpublishing...' : 'Republishing...'; }
    try {
      const r = await this.client.setContentStatus({ path: it.path, status: to });
      this._msg = r?.noop ? 'Already in that state.' : submitAck({ prNumber: r?.prNumber, autoMerge: true });
      if (this._cache) this._cache[cacheType] = null; // refetch so the row's status chip reflects the flip
      this._overview = null;
      this._ensureTab(this._tab);
    } catch (err) {
      if (btn) { btn.disabled = false; btn.textContent = orig; }
      this._msg = err?.message || 'Could not change the status.';
      this.render();
    }
  }

  async _openItem(path, type) {
    if (!path) return;
    try {
      // SOW-106 QA fix: prefer the member's latest WORK. When a staged fork draft exists for this same path,
      // open THAT (with the staged meta + notice) instead of the canonical file, so an edit saved to the fork
      // is never silently hidden behind the live version.
      await this._loadDrafts(this._tab);
      const staged = (this._drafts || []).find((d) => d.path === path);
      if (staged) { this._openDraft(staged); return; }
      const full = await this.client.getContentItem({ path });
      this._editing = { type, frontmatter: full.frontmatter, body: full.body, path, skillFile: typeof full.skillFile === 'string' ? full.skillFile : null, base: typeof full.base === 'string' ? full.base : null }; // sow-109 // sow-482: the version this edit begins from
      this._writeHash(`#tab=${encodeURIComponent(this._tab)}&edit=${encodeURIComponent(path)}`);
      this.render();
    } catch { /* could not load: stay on the list */ }
  }

  // SOW-106 QA fix: keep the URL restorable without polluting history (replaceState only; fail-soft).
  _writeHash(hash) {
    try { if (typeof history !== 'undefined') history.replaceState(null, '', hash); } catch { /* no history in tests */ }
  }

  // SOW-082: open a fork-staged draft in the editor. readDraft (NOT getContentItem) reads from the staged branch on
  // the fork, decrypting a members-only body for the prefill so a re-save never replaces the gated text with a stub.
  async _openDraft(d) {
    if (!d) return;
    this._draftMsg = null;
    try {
      // sow-194: carry store + path so a repo draft reads its canonical file instead of the fork/KV store.
      const full = await this.client.readDraft({ type: d.type, slug: d.slug, store: d.store, path: d.path });
      // sow-194: carry the store onto the editing state so the editor's Preview can render a repo draft from its
      // canonical content (store:'repo') instead of saving a KV shadow copy first.
      // The PENDING author reassignment rides along, so reopening a draft restores the superadmin's unpublished
      // choice. Without it the picker resolves from the item's path, which is still the OLD owner, and the
      // choice reads as having been silently discarded.
      // sow-326: authorNote is carried onto the editing state. readDraft returns it; this object used to drop
      // it, which is where a saved from-the-author note disappeared between the store and the editor.
      const { behind, base } = await checkDraftBehind(this.client, full, d); // sow-482: draftKey is what "Discard this draft" removes
      this._editing = { type: d.type, frontmatter: full.frontmatter, body: full.body, path: full.path || d.path || '', staged: opensAsSavedDraft(d), store: d.store, authorTarget: full.authorTarget ?? null, authorNote: typeof full.authorNote === 'string' ? full.authorNote : null, skillFile: typeof full.skillFile === 'string' ? full.skillFile : null, base, behind, draftKey: d.store === 'repo' ? null : { type: d.type, slug: d.slug, path: d.path } };
      this._writeHash(`#tab=${encodeURIComponent(d.type)}&draft=${encodeURIComponent(d.type)}:${encodeURIComponent(d.slug)}`);
      // SOW-106 Phase C: re-validate against the CURRENT schema on open, so drift surfaces here (a clear prompt)
      // instead of as a publish-time failure. Best-effort: a validate error never blocks opening the draft.
      try {
        const v = await this.client.validateContent({ type: d.type, input: full.frontmatter, body: full.body });
        this._editing.invalidNote = v && v.valid === false ? (v.error || 'This draft no longer matches the current schema.') : null;
      } catch { this._editing.invalidNote = null; }
      this.render();
    } catch { this._draftMsg = 'Could not open that draft.'; this.render(); }
  }

  // SOW-082: publish a staged draft to the network (opens the canonical PR from its branch). Paid-only; a gate
  // rejection surfaces inline. On success the draft becomes Submitted and the list + caches refresh.
  async _publishDraft(d, btn) {
    if (!d) return;
    this._draftMsg = null;
    if (btn) { btn.disabled = true; btn.textContent = 'Publishing...'; }
    try {
      // sow-194: carry store + path so a repo draft publishes via the status flip, not the fork PR path.
      await this.client.publishDraft({ type: d.type, slug: d.slug, store: d.store, path: d.path });
      await this._onPublished(d.type); // clears _drafts + overview + prs and refreshes the visible tab
    } catch (err) {
      if (btn) { btn.disabled = false; btn.textContent = 'Publish'; }
      this._draftMsg = err?.code === 'published-changed' ? staleDraftRowMessage(d.type) : (err?.message || 'Could not publish this draft.'); // sow-482: the editor, not the list, offers "Publish anyway"
      this.render();
    }
  }

  // SOW-082: discard a saved draft (deletes its private record). Refused server-side if it has an open PR.
  async _discardDraft(d, btn) {
    if (!d) return;
    if (typeof confirm === 'function' && !confirm(`Discard the draft "${d.title}"? This deletes the saved draft.`)) return;
    this._draftMsg = null;
    if (btn) { btn.disabled = true; btn.textContent = 'Discarding...'; }
    try {
      // sow-194: carry store (a repo draft has no Discard control, but a client refuses it with a typed error).
      await this.client.discardDraft({ type: d.type, slug: d.slug, store: d.store, path: d.path }); // sow-489: path picks the shared copy
      this._discardedPath = d.path || null; // sow-482: the row says "draft discarded" until the next discard or reload
      this._drafts = null;
      this._overview = null;
      this._ensureTab(this._tab); // SOW-085: refresh the current content tab (drafts merge into it now)
    } catch (err) {
      if (btn) { btn.disabled = false; btn.textContent = 'Discard'; }
      this._draftMsg = err?.message || 'Could not discard this draft.';
      this._drafts = null; // SOW-112 QA fix: re-list live so a stale row (branch already gone) clears itself
      this._ensureTab(this._tab); // SOW-085: refresh the current content tab (drafts merge into it now)
    }
  }
}

define('gbti-workspace', GbtiWorkspace);
export { GbtiWorkspace };
