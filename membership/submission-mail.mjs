// sow-510 phase 3: the words of the letters a submission causes. Pure: no address is read or stored here.
//
// WHAT AN EMAIL TO THE SUBMITTED ADDRESS MAY SAY. The form is anonymous, so anybody can type anybody's address. The
// "received" email therefore repeats NOTHING the sender typed except the host name of their link: otherwise the form
// would be a way to mail strangers words of your choosing from our address. The decision emails go out only after a
// superadmin has read the submission, so they may name the work and the person.
//
// They state no turnaround, no price and no membership length.

import { KIND_WORDS, hostOf, kindOf, makerCheckText, str, trim } from './submission-kinds.mjs';

const wordsOf = (rec) => KIND_WORDS[kindOf(rec?.kind) || 'project'];
const escHtml = (s) => str(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** One plain layout for every letter: paragraphs, and at most one button. Text and html say the same thing. */
function letter(subject, paragraphs, button = null) {
  const rows = paragraphs.filter(Boolean);
  const text = [...rows, ...(button ? [`${button.label}: ${button.url}`] : []), 'GBTI Network\nhttps://gbti.network'].join('\n\n');
  const p = (s) => `<p style="margin:0 0 16px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:23px;color:#25232b">${escHtml(s).replace(/\n/g, '<br>')}</p>`;
  const btn = button
    ? `<p style="margin:0 0 20px"><a href="${escHtml(button.url)}" style="display:inline-block;background-color:#178a51;color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:700;line-height:20px;text-decoration:none;padding:12px 20px;border-radius:8px">${escHtml(button.label)}</a></p>`
    : '';
  const html = '<!doctype html><html lang="en"><body style="margin:0;padding:24px;background-color:#ffffff">'
    + `<div style="max-width:560px;margin:0 auto">${rows.map(p).join('')}${btn}`
    + '<p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px;color:#6c6976"><a href="https://gbti.network" style="color:#6c6976">GBTI Network</a></p>'
    + '</div></body></html>';
  return { subject, text, html };
}

/** To the address on the form, before anybody has read it. See the header: it repeats only the host name. */
export function receivedMail(rec, { statusUrl }) {
  const w = wordsOf(rec);
  const host = hostOf(rec.url);
  const what = w.noun === 'article' ? 'the summary of your article' : `your ${w.noun}${host ? ` at ${host}` : ''}`;
  return letter(`We have your ${w.sent}`, [
    'Hello,',
    `Thank you for sending us ${what}. We read every submission, and we will write to this address with an answer.`,
    'If you did not send this, you can ignore this email.',
  ], { label: 'See where it stands', url: statusUrl });
}

/**
 * To the maker of a project, a prompt or a skill, once a superadmin sends the invitation. `reservedFor` is the account
 * the prepared PAGE is tied to, or null, never the name typed on the form: those can differ, and the claim follows the page.
 */
export function invitationMail(rec, { link, reservedFor = null }) {
  return letter(`${rec.name} is accepted on the GBTI Network`, [
    `Hi ${rec.person},`,
    `We would like ${rec.name} on the GBTI Network, and we have prepared its page from what you sent. Nothing is published until you claim it.`,
    'On the page you sign in with GitHub, read what we wrote, add a short note of your own, and publish it under your name. You can change anything on it afterwards from your own AI tools, through our MCP server.',
    'Claiming it also makes you a member of the network, so you can publish more of your work, comment, and join our Discord.',
    reservedFor ? `The invitation is reserved for the GitHub account ${reservedFor}, so sign in with that one.` : '',
  ], { label: 'Open your invitation', url: link });
}

/**
 * To the author of an article we would like. There is no page to claim: they join, and their agent sends the full text.
 * `member` is true when the account is a member already, so there is no invitation to open and none is promised.
 * The original address is repeated here because the started draft that carries it can be ignored.
 */
export function articleInvitationMail(rec, { link, reservedFor = null, member = false }) {
  return letter(`We would like to publish "${rec.name}"`, [
    `Hi ${rec.person},`,
    'We read your summary, and we would like the article on the GBTI Network.',
    member
      ? 'You are a member already, so your AI agent can send us the full article as a draft. You check the preview, and nothing is public until you publish it.'
      : 'Open your invitation and sign in with GitHub. That makes you a member of the network, and your AI agent can then send us the full article as a draft. You check the preview, and nothing is public until you publish it.',
    `A draft with the title${rec.url ? ', your summary and the original address' : ' and your summary'} is ${member ? 'waiting' : 'waiting for you'} in your WorkBench. Ask your agent to continue that one.`,
    rec.url ? `It first appeared at ${rec.url}, so your page on our site names that as the original.` : '',
    reservedFor && !member ? `The invitation is reserved for the GitHub account ${reservedFor}, so sign in with that one.` : '',
  ], member ? { label: 'Open your WorkBench', url: link } : { label: 'Open your invitation', url: link });
}

export function declinedMail(rec) {
  const w = wordsOf(rec);
  return letter(`About ${rec.name}`, [
    `Hi ${rec.person},`,
    `Thank you for sending us ${w.noun === 'article' ? `the summary of ${rec.name}` : rec.name}. We are not adding it to the network this time.`,
    rec.note,
    `You are welcome to send us another ${w.noun}, or this one again later.`,
  ]);
}

/** To the owner, plain text. Reply-To is the maker, so answering it answers them. A prompt or a skill file is long, so
 *  this says how long and Admin shows it. */
export function submissionNotice(rec, { email = '', adminUrl }) {
  const w = wordsOf(rec);
  const article = w.noun === 'article';
  const lines = [article ? rec.name : `${rec.name}: ${rec.description}`];
  if (rec.url) lines.push(article ? `Original address: ${rec.url}` : rec.url);
  else if (article) lines.push('Not published yet');
  if (rec.tools?.length) lines.push(`${w.noun === 'skill' ? 'Made for' : 'Works with'} ${rec.tools.join(', ')}`);
  if (rec.text) lines.push(`The whole prompt is in Admin (${rec.text.length} characters).`);
  if (rec.skillFile) lines.push(`Its SKILL.md is in Admin (${rec.skillFile.length} characters).`);
  lines.push('',
    `From: ${rec.person} (${trim(email) || 'address not available'})`,
    `GitHub: ${rec.github || '(not given)'}`,
    makerCheckText(rec).text);
  if (article) lines.push('', 'Summary:', rec.summary, '', 'What it is for:', rec.intent);
  if (rec.why) lines.push('', 'What makes it interesting:', rec.why);
  lines.push('', `Accept or decline it: ${adminUrl}`, '', `Received ${rec.at}. Reference ${rec.id}.`);
  return { subject: `${w.label} submission: ${rec.name}`, text: lines.join('\n') };
}
