// sow-510 phase 3b: what the /submit/ pages do in the browser. The status link on every page, and the form when there is
// one: open the link and fill in what it says, check the fields with the Worker's own rules, send.
//
// WHAT IS HIDDEN IS NOT SENT. A skill is a link or a pasted file and an article may have no address yet, so a field the
// visitor cannot see never decides anything: `values()` reads only what is on screen.
import { submissionProblems, cleanUrl, skillFacts, skillTitle, shortened, SKILL_LINK_SAYS, SUBMISSION_LIMITS } from '../../membership/submission-kinds.mjs';
import { SIGNUP_BASE } from './membership';
import { onMemberSignal, currentIdentity, readMemberSignal } from './member-signal';
import { linkNote, statusFrom, statusWords } from './submit-core.mjs';

type Problem = { field: string; message: string };
type Skill = { path: string; label: string };
const $ = <T extends HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T | null;
const show = (el: HTMLElement | null, on: boolean) => { if (el) el.hidden = !on; };
const post = (path: string, body: unknown) => fetch(`${SIGNUP_BASE}${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body),
});

/** Show where a submission stands. The page's other views give way, including for a member who follows their old link. */
async function showStatus({ id, t }: { id: string; t: string }) {
  const title = $('[data-pj-st-title]'), text = $('[data-pj-st-text]'), note = $('[data-pj-st-note]');
  if (!title || !text || !note) return;
  document.documentElement.classList.add('pj-on-status');
  show($('[data-pj-main]'), false);
  show($('[data-pj-done]'), false); // the link is also followed from the thank-you view, on this same page
  show($('[data-pj-status]'), true);
  let r: any = null;
  let status = 0;
  try { const res = await post('/submission/status', { id, t }); status = res.status; r = await res.json(); } catch { /* said below */ }
  const w = statusWords(r, status);
  title.textContent = w.title;
  text.textContent = w.text;
  note.textContent = w.note;
  show(note, !!w.note);
}

export function startSubmitPage() {
  const route = () => { const at = statusFrom(location.hash); if (at) showStatus(at); return !!at; };
  window.addEventListener('hashchange', route);
  const form = $<HTMLFormElement>('[data-pj-form]');
  if (!route() && form) startForm(form);
}

function startForm(form: HTMLFormElement) {
  const kind = form.dataset.kind || 'project';
  const msg = $('[data-pj-msg]', form)!, go = $<HTMLButtonElement>('[data-pj-go]', form)!;
  const all = (n: string) => [...form.querySelectorAll<HTMLInputElement>(`[name="${n}"]`)];
  const field = (n: string) => all(n)[0];
  const seen = (el?: HTMLElement | null) => !!el && !el.closest('[hidden]');
  const say = (t: string) => { msg.textContent = t; show(msg, !!t); };

  const linkBox = $('[data-pj-link]', form), fileBox = $('[data-pj-file]', form), give = $('[data-pj-give]', form), paste = $('[data-pj-paste]', form);
  const which = $('[data-pj-which]', form), whichIn = $('[data-pj-which-in]', form), whichLabel = $('[data-pj-which-l]', form);
  const orig = $('[data-pj-orig]', form), noteBox = $('[data-pj-note]', form);

  const values = () => {
    const v: Record<string, any> = { kind, maker: field('maker').checked };
    for (const n of ['name', 'description', 'why', 'text', 'summary', 'intent', 'person', 'email', 'github', 'image', 'company']) if (field(n)) v[n] = field(n).value;
    v.url = seen(field('url')) ? field('url').value : '';
    if (kind === 'skill') { v.skillFile = seen(fileBox) ? field('skillFile').value : ''; v.skillPath = seen(which) ? all('which').find((r) => r.checked)?.value || '' : found; }
    if (kind === 'article') v.published = all('published').find((r) => r.checked)?.value || '';
    if (all('tools').length) v.tools = all('tools').filter((c) => c.checked).map((c) => c.value);
    return v;
  };

  // ---- what is wrong, beside the field it is about ---------------------------------------------------------------
  const mark = (name: string, message: string) => {
    const box = $(`[data-f="${name}"]`, form);
    const e = box && $('[data-e]', box);
    if (e) { e.textContent = message; show(e, !!message); }
    const el = box && $('.pj-in', box);
    if (el) { if (message) el.setAttribute('aria-invalid', 'true'); else el.removeAttribute('aria-invalid'); }
    return !!e && seen(box);
  };
  /** Put each problem beside its field and the cursor in the first. One about a field that is not on screen is said below. */
  const showProblems = (problems: Problem[]) => {
    for (const box of form.querySelectorAll<HTMLElement>('[data-f]')) mark(box.dataset.f!, '');
    let first: HTMLElement | null = null;
    for (const p of problems) {
      const name = p.field === 'url' && !seen(field('url')) && seen(fileBox) ? 'skillFile' : p.field;
      if (!mark(name, p.message)) { say(p.message); continue; }
      first ||= $('input:not([type="hidden"]), textarea', $(`[data-f="${name}"]`, form)!);
    }
    first?.focus();
  };
  form.addEventListener('input', (ev) => {
    const f = (ev.target as HTMLElement).closest<HTMLElement>('[data-f]')?.dataset.f;
    if (f) mark(f, '');
  });
  // A long paste is said at once. Nothing cuts it short: a summary with its end missing would look like it had been sent whole.
  form.addEventListener('change', (ev) => {
    const n = (ev.target as HTMLInputElement).name;
    if (!['text', 'skillFile', 'summary', 'intent'].includes(n)) return;
    const long = submissionProblems(values()).find((p: Problem) => p.field === n && /longer than/.test(p.message));
    if (long) mark(n, long.message);
  });

  // ---- open the link and fill in what it says --------------------------------------------------------------------
  // Only a field the visitor has not typed in is written; a later link may replace what an earlier one filled.
  const filled: Record<string, string> = {};
  const fill = (r: any, names: string[]) => names.filter((n) => {
    const el = field(n);
    if (!r?.[n] || (el.value.trim() && el.value !== filled[n])) return false;
    el.value = r[n]; filled[n] = r[n]; mark(n, '');
    return true;
  });
  const note = (n: { ok: boolean; title: string; text: string } | null) => {
    if (!noteBox) return;
    noteBox.replaceChildren();
    if (!n) return;
    const box = document.createElement('div'), words = document.createElement('div');
    box.className = `pj-note${n.ok ? ' is-ok' : ''}`;
    if (n.ok) box.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><use href="#ico-check"/></svg>';
    for (const [cls, t] of [['pj-nt', n.title], ['pj-nx', n.text]]) { if (!t) continue; const p = document.createElement('p'); p.className = cls; p.textContent = t; words.append(p); }
    box.append(words);
    noteBox.append(box);
  };

  const imgBox = $('[data-pj-img]', form), imgEl = $<HTMLImageElement>('[data-pj-img-el]', form);
  const setImage = (src: string) => { if (!imgBox || !imgEl) return; field('image').value = src; show(imgBox, !!src); if (src) imgEl.src = src; else imgEl.removeAttribute('src'); };
  // One second try before giving up: GitHub draws a repository's image when it is first asked for, and that first
  // request can fail while the next one works.
  let retried = '';
  imgEl?.addEventListener('error', () => {
    const src = field('image').value;
    if (!src || retried === src) { setImage(''); return; }
    retried = src;
    setTimeout(() => { if (field('image').value === src) { imgEl.removeAttribute('src'); imgEl.src = src; } }, 2500);
  });
  $('[data-pj-img-x]', form)?.addEventListener('click', () => { setImage(''); field('why').focus(); });

  let found = ''; // the SKILL.md the link led to, when there was only one to choose
  let asked = ''; // drops a slow answer to a link that has since been changed
  const help = kind === 'prompt' ? null : $('[data-f="url"] [data-h]', form);
  const said = help?.textContent || '';
  // The line keeps its height while it says something shorter. Leaving the link field is often a tap on the button below
  // it, and a page that moves between the press and the release loses that tap.
  const busy = (t: string) => { if (!help) return; help.style.minHeight = t ? `${help.offsetHeight}px` : ''; help.textContent = t || said; };

  /** Which skill, when the repository holds several. */
  const offer = (skills: Skill[]) => {
    if (!which || !whichIn || !whichLabel) return;
    whichLabel.textContent = `We found ${skills.length} skills here. Which one are you sending?`;
    whichIn.replaceChildren(...skills.map((s) => {
      const l = document.createElement('label'), i = document.createElement('input'), t = document.createElement('span');
      l.className = 'pj-check'; i.type = 'radio'; i.name = 'which'; i.value = s.path; t.textContent = s.label;
      l.append(i, t);
      return l;
    }));
    show(which, true);
  };
  /** The file box: opened by the visitor instead of a link, or by us under a link that led nowhere. */
  const pasteBox = (on: boolean, instead = false) => { show(fileBox, on); show(give, instead); show(linkBox, !instead); show(paste, !on); };

  async function open(url: string, skillPath = '') {
    asked = `${url} ${skillPath}`;
    const mine = asked;
    busy(kind === 'skill' ? 'Looking for its SKILL.md file...' : kind === 'article' ? 'Opening the page...' : 'Reading your page...');
    let r: any = null;
    let status = 0;
    try { const res = await post('/submission/preview', { kind, url, skillPath }); status = res.status; r = await res.json(); } catch { /* the visitor types instead */ }
    if (asked !== mine) return;
    busy('');
    if (status === 429) return; // looked at too many: say nothing, and the form is checked when it is sent
    if (kind === 'skill') {
      if (Array.isArray(r?.skills)) { offer(r.skills); return; }
      if (r?.found) { found = r.path || ''; pasteBox(false); note(linkNote('skill', r, fill(r, ['name', 'description']))); return; }
      noSkill(r?.reason);
      return;
    }
    if (kind === 'article') {
      const moved = r?.original && cleanUrl(r.original) !== url ? cleanUrl(r.original) : '';
      const wrote = fill(r, ['name']);
      if (moved) {
        field('url').value = moved; asked = `${moved} `;
        // The same page without its tracking parameters is not worth a sentence; a page that names another one is.
        const at = (u: string) => { const x = new URL(u); return x.host + x.pathname.replace(/\/$/, ''); };
        if (at(moved) !== at(url)) wrote.push('url');
      }
      note(linkNote('article', r, wrote));
      return;
    }
    const wrote = fill(r, ['name', 'description']);
    setImage(r?.image || '');
    note(linkNote('project', r, wrote));
  }
  const noSkill = (reason?: string) => {
    const why = (SKILL_LINK_SAYS as Record<string, string>)[reason || ''] ? reason! : 'failed';
    mark('url', (SKILL_LINK_SAYS as Record<string, string>)[why]);
    pasteBox(why !== 'too_large');
  };

  if (kind !== 'prompt') {
    const url = field('url');
    url.addEventListener('input', () => { asked = ''; busy(''); found = ''; note(null); show(which, false); if (kind === 'skill' && !field('skillFile').value.trim()) pasteBox(false); });
    url.addEventListener('change', () => { const u = cleanUrl(url.value); if (u && asked !== `${u} `) open(u); });
  }
  if (kind === 'skill') {
    paste?.addEventListener('click', () => { asked = ''; busy(''); mark('url', ''); note(null); show(which, false); pasteBox(true, true); field('skillFile').focus(); });
    give?.addEventListener('click', () => { mark('skillFile', ''); pasteBox(false); field('url').focus(); const u = cleanUrl(field('url').value); if (u) open(u); });
    which?.addEventListener('change', () => { const u = cleanUrl(field('url').value); const p = all('which').find((i) => i.checked)?.value; if (u && p) open(u, p); });
    field('skillFile').addEventListener('change', () => {
      const f = skillFacts(field('skillFile').value);
      fill({ name: skillTitle(f.name).slice(0, SUBMISSION_LIMITS.name), description: shortened(f.description, SUBMISSION_LIMITS.description) }, ['name', 'description']);
    });
  }
  if (kind === 'article') {
    const set = () => { const p = all('published').find((r) => r.checked)?.value; show(orig, p === 'yes'); show($('[data-pj-working]', form), p === 'no'); };
    for (const r of all('published')) r.addEventListener('change', set);
    set(); // a browser that restores the form after Back restores the answer without an event
  }

  // A signed-in visitor who is not a member: their GitHub account is already known, so it is offered.
  const offerLogin = (s: any) => { if (s?.login && !field('github').value) field('github').value = s.login; };
  offerLogin(currentIdentity(readMemberSignal()));
  onMemberSignal(offerLogin);

  // ---- send ------------------------------------------------------------------------------------------------------
  let done = false; // one send per page, whatever raises the submit event
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (done || go.disabled) return;
    say('');
    const v = values();
    const problems: Problem[] = submissionProblems(v);
    if (seen(which) && !v.skillPath) problems.unshift({ field: 'skillPath', message: SKILL_LINK_SAYS.choose });
    showProblems(problems);
    if (problems.length) return;
    const token = String(new FormData(form).get('cf-turnstile-response') || '');
    if (!token) { say('Human verification has not finished loading. Wait a moment and try again, or allow challenges.cloudflare.com if you use a content blocker.'); return; }
    go.disabled = true;
    const label = go.textContent;
    go.textContent = 'Sending...';
    try {
      const res = await post('/submission', { ...v, turnstileToken: token });
      let r: any = null;
      try { r = await res.json(); } catch { /* handled as a failure below */ }
      if (res.ok && r?.ok) {
        done = true;
        const box = $('[data-pj-done]'), to = $('[data-pj-done-email]'), link = $<HTMLAnchorElement>('[data-pj-done-link]');
        if (to) to.textContent = v.email;
        if (link) { if (r.status) link.href = r.status; else link.hidden = true; }
        show($('[data-pj-main]'), false);
        show(box, true);
        box?.focus();
        window.scrollTo(0, 0);
        return;
      }
      if (Array.isArray(r?.problems) && r.problems.length) {
        if (Array.isArray(r.skills)) offer(r.skills);
        else if (kind === 'skill' && r.problems[0].field === 'url' && r.problems[0].message !== SKILL_LINK_SAYS.too_large) pasteBox(true);
        showProblems(r.problems);
      } else {
        say(r?.error === 'rate_limited' ? 'Too many submissions from here. Please try again in a few minutes.'
          : r?.error === 'challenge_failed' ? 'We could not verify that request. Please refresh the page and try again.'
            : 'We could not take that just now. Please try again in a moment, or email opportunities@gbti.network.');
      }
    } catch {
      say('We could not reach the network. Please check your connection and try again.');
    } finally {
      if (!done) { go.disabled = false; go.textContent = label; }
      const ts = form.querySelector('.cf-turnstile'); // tokens are single use, so a retry needs a fresh one
      if ((window as any).turnstile && ts) { try { (window as any).turnstile.reset(ts); } catch { /* never break the form */ } }
    }
  });
}
