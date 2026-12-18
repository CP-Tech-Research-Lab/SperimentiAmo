import { html, raw } from 'hono/html';
import type { Ctx } from './lib';
import type { Definition, Item } from './qparse';

const LOGO = raw(`<svg class="logo" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#eaf2fb"/><path d="M13 6h6v2h-1v6.2l5.6 9.3A2.3 2.3 0 0 1 21.6 27H10.4a2.3 2.3 0 0 1-2-3.5L14 14.200V8h-1z" fill="none" stroke="#0b4f8a" stroke-width="2" stroke-linejoin="round"/><path d="M11.300 21h9.400l1.500 2.600a.9.9 0 0 1-.8 1.400H10.600a.9.9 0 0 1-.8-1.400z" fill="#e4572e"/></svg>`);

export function page(c: Ctx, title: string, body: any, opts: { area?: 'public' | 'participant' | 'admin'; flash?: string; error?: string; status?: number; wide?: boolean; bleed?: boolean } = {}) {
  const area = opts.area || 'public', path = new URL(c.req.url).pathname;
  const link = (href: string, label: string, exact = false) => html`<a href="${href}" ${(exact ? path === href : path.startsWith(href)) ? raw('aria-current="page"') : ''}>${label}</a>`;
  const nav = area === 'participant' ? html`${link('/home', 'Home')}${link('/experiments', 'Esperimenti')}${link('/questionnaires', 'Questionari')}${link('/profile', 'Profilo')}
      <form method="post" action="/logout"><button class="navbtn">Esci</button></form>`
    : area === 'admin' ? html`${link('/admin', 'Prospetto', true)}${link('/admin/experiments', 'Esperimenti')}${link('/admin/questionnaires', 'Questionari')}${link('/admin/broadcast', 'Email')}${link('/admin/settings', 'Impostazioni')}
      <form method="post" action="/admin/logout"><button class="navbtn">Esci</button></form>`
    : html`${link('/login', 'Accedi')}<a class="navcta" href="/signup">Iscriviti</a>`;
  const q = new URL(c.req.url).searchParams;
  const flash = opts.flash || q.get('ok'), error = opts.error || q.get('err');
  return c.html(html`<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · SperimentiAmo</title><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/style.css"><script src="/app.js" defer></script></head><body>
<header><div class="bar"><a class="brand" href="${area === 'admin' ? '/admin' : area === 'participant' ? '/home' : '/'}">${LOGO}<span>Sperimenti<b>Amo</b></span>${area === 'admin' ? html`<small>admin</small>` : ''}</a><nav>${nav}</nav></div></header>
<main class="${opts.bleed ? 'bleed' : opts.wide ? 'wide' : ''}">${flash ? html`<p class="flash" role="status">${flash}</p>` : ''}${error ? html`<p class="flash err" role="alert">${error}</p>` : ''}${body}</main>
<footer>SperimentiAmo · un progetto di ricerca dell'Università di Pisa</footer></body></html>`, (opts.status || 200) as any);
}

export const nl2br = (s: string) => raw(String(s || '').split('\n').map(l => l.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!))).join('<br>'));

/** One question's input. Scales and choices are a row of pills that wraps on small screens. */
function control(def: Definition, b: Item, cur: any, labelId: string) {
  const name = 'q_' + b.id, opts = b.kind === 'scale' ? def.scales[b.scale!] : b.options;
  if (b.kind === 'scale' || b.kind === 'choice') return html`<div class="pills" role="radiogroup" aria-labelledby="${labelId}">${opts!.map(o => html`<label class="pill"><input type="radio" name="${name}" value="${o.v}" ${String(cur) === o.v ? 'checked' : ''} ${b.optional ? '' : 'required'}><span>${o.label}</span></label>`)}</div>`;
  if (b.kind === 'multi') return html`<div class="pills" role="group" aria-labelledby="${labelId}">${opts!.map(o => html`<label class="pill"><input type="checkbox" name="${name}" value="${o.v}" ${(cur || []).includes(o.v) ? 'checked' : ''}><span>${o.label}</span></label>`)}</div>`;
  if (b.kind === 'number') return html`<input class="short" type="number" step="any" inputmode="decimal" name="${name}" value="${cur ?? ''}" aria-labelledby="${labelId}" ${b.min !== undefined ? raw(`min="${b.min}" max="${b.max}"`) : ''} ${b.optional ? '' : 'required'}>`;
  if (b.kind === 'time') return html`<input class="short" type="time" name="${name}" value="${cur ?? ''}" aria-labelledby="${labelId}" ${b.optional ? '' : 'required'}>`;
  return html`<textarea name="${name}" maxlength="2000" aria-labelledby="${labelId}" ${b.optional ? '' : 'required'}>${cur ?? ''}</textarea>`;
}

export function questionnaireForm(def: Definition, action: string | null, prev: Record<string, any> = {}, errors: string[] = [], draftKey = '') {
  const out: any[] = [], bl = def.blocks;
  for (let i = 0; i < bl.length; i++) {
    const b = bl[i];
    if (b.type === 'section') { out.push(html`<h3 class="qsection">${b.text}</h3>`); continue; }
    const req = (x: Item) => (x.optional ? '' : raw('data-req'));
    if (b.part) { // several ratings of the same situation: one card, one row per rating
      const parts: Item[] = [b];
      while (i + 1 < bl.length && bl[i + 1].type === 'item' && (bl[i + 1] as Item).part && (bl[i + 1] as Item).text === b.text) parts.push(bl[++i] as Item);
      out.push(html`<div class="qitem"><div class="qtitle"><b>${b.id.replace(/[a-z]+$/i, '')}.</b> ${b.text}</div><div class="qparts">${parts.map(p => html`<div class="qpart ${errors.includes(p.id) ? 'bad' : ''}" ${req(p)}>
        <div class="qpartlabel" id="t_${p.id}">${p.part}</div>${control(def, p, prev[p.id], 't_' + p.id)}</div>`)}</div></div>`);
      continue;
    }
    out.push(html`<div class="qitem ${errors.includes(b.id) ? 'bad' : ''}" ${req(b)}><div class="qtitle" id="t_${b.id}"><b>${b.id}.</b> ${b.text}${b.optional ? html` <small>(facoltativo)</small>` : ''}</div>${control(def, b, prev[b.id], 't_' + b.id)}</div>`);
  }
  const inner = html`${def.intro ? html`<p class="intro">${nl2br(def.intro)}</p>` : ''}${out}`;
  return action ? html`<form method="post" action="${action}" class="qform" data-draft="${draftKey}"><div class="qprogress" aria-live="polite"><div class="bar"><i></i></div><span></span></div>${inner}<button>Invia le risposte</button></form>` : html`<div class="qform">${inner}</div>`;
}

// Small line icons (inline, no external files).
const ic = (d: string) => raw(`<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`);
export const ICON = {
  place: ic('<path d="M12 21s-6.5-5.6-6.5-10.500a6.500 6.500 0 0 1 13 0C18.500 15.400 12 21 12 21z"/><circle cx="12" cy="10.500" r="2.300"/>'),
  online: ic('<rect x="3" y="4.500" width="18" height="12" rx="2"/><path d="M8.500 20h7M12 16.500V20"/>'),
  clock: ic('<circle cx="12" cy="12" r="8.500"/><path d="M12 7.500V12l3 2"/>'),
  cal: ic('<rect x="3.500" y="5" width="17" height="15" rx="2"/><path d="M3.500 9.500h17M8 3v4M16 3v4"/>'),
  check: ic('<path d="M5 12.500l4.500 4.500L19 7.500"/>'),
  chev: ic('<path d="M9 6l6 6-6 6"/>'),
  lock: ic('<rect x="5" y="10.500" width="14" height="10" rx="2"/><path d="M8 10.500V8a4 4 0 0 1 8 0v2.500"/>'),
  people: ic('<circle cx="9" cy="8.500" r="3.200"/><path d="M3 19.500c.5-3.300 2.900-5 6-5s5.500 1.700 6 5"/><path d="M16 5.600a3.200 3.200 0 0 1 0 5.800M17.500 14.800c2 .6 3.200 2.200 3.500 4.700"/>'),
  doc: ic('<path d="M7 3.500h7l4 4V20a.5.5 0 0 1-.5.5h-10.500a.5.5 0 0 1-.5-.5V4a.5.5 0 0 1 .5-.5z"/><path d="M14 3.500v4h4M9.500 12.500h5M9.500 16h5"/>'),
  mail: ic('<rect x="3" y="5.500" width="18" height="13" rx="2"/><path d="M3.500 7l8.500 6 8.500-6"/>'),
};
