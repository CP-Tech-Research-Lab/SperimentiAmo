import { html, raw } from 'hono/html';
import type { Ctx } from './lib';
import type { Definition } from './qparse';

export function page(c: Ctx, title: string, body: any, opts: { area?: 'public' | 'participant' | 'admin'; flash?: string; error?: string; status?: number } = {}) {
  const area = opts.area || 'public';
  const nav = area === 'participant' ? html`<a href="/home">Home</a><a href="/experiments">Esperimenti</a><a href="/questionnaires">Questionari</a><a href="/profile">Profilo</a>
      <form method="post" action="/logout"><button class="link">Esci</button></form>`
    : area === 'admin' ? html`<a href="/admin">Riepilogo</a><a href="/admin/experiments">Esperimenti</a><a href="/admin/questionnaires">Questionari</a><a href="/admin/broadcast">Email</a>
      <form method="post" action="/admin/logout"><button class="link">Esci</button></form>`
    : html`<a href="/login">Accedi</a><a href="/signup">Iscriviti</a>`;
  const q = new URL(c.req.url).searchParams;
  const flash = opts.flash || q.get('ok'), error = opts.error || q.get('err');
  return c.html(html`<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · SperimentiAmo</title><link rel="stylesheet" href="/style.css"></head><body>
<header><a class="brand" href="${area === 'admin' ? '/admin' : area === 'participant' ? '/home' : '/'}">SperimentiAmo${area === 'admin' ? html` <small>admin</small>` : ''}</a><nav>${nav}</nav></header>
<main>${flash ? html`<p class="flash">${flash}</p>` : ''}${error ? html`<p class="flash err">${error}</p>` : ''}${body}</main>
<footer>SperimentiAmo · Università di Pisa</footer></body></html>`, (opts.status || 200) as any);
}

export const nl2br = (s: string) => raw(String(s || '').split('\n').map(l => l.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!))).join('<br>'));

export function questionnaireForm(def: Definition, action: string | null, prev: Record<string, any> = {}, errors: string[] = []) {
  const blocks = def.blocks.map(b => {
    if (b.type === 'section') return html`<h3 class="qsection">${b.text}</h3>`;
    const name = 'q_' + b.id, cur = prev[b.id];
    const opts = b.kind === 'scale' ? def.scales[b.scale!] : b.options;
    let input;
    if (b.kind === 'scale' || b.kind === 'choice') input = html`<div class="opts">${opts!.map(o => html`<label><input type="radio" name="${name}" value="${o.v}" ${String(cur) === o.v ? 'checked' : ''} ${b.optional ? '' : 'required'}> ${o.label}</label>`)}</div>`;
    else if (b.kind === 'multi') input = html`<div class="opts">${opts!.map(o => html`<label><input type="checkbox" name="${name}" value="${o.v}" ${(cur || []).includes(o.v) ? 'checked' : ''}> ${o.label}</label>`)}</div>`;
    else if (b.kind === 'number') input = html`<input type="number" step="any" name="${name}" value="${cur ?? ''}" ${b.min !== undefined ? raw(`min="${b.min}" max="${b.max}"`) : ''} ${b.optional ? '' : 'required'}>`;
    else if (b.kind === 'time') input = html`<input type="time" name="${name}" value="${cur ?? ''}" ${b.optional ? '' : 'required'}>`;
    else input = html`<textarea name="${name}" maxlength="2000" ${b.optional ? '' : 'required'}>${cur ?? ''}</textarea>`;
    return html`<fieldset class="qitem ${errors.includes(b.id) ? 'bad' : ''}"><legend><b>${b.id}.</b> ${b.text}${b.optional ? html` <small>(facoltativo)</small>` : ''}</legend>${input}</fieldset>`;
  });
  const inner = html`${def.intro ? html`<p class="intro">${nl2br(def.intro)}</p>` : ''}${blocks}`;
  return action ? html`<form method="post" action="${action}" class="qform">${inner}<button>Invia le risposte</button></form>` : html`<div class="qform">${inner}</div>`;
}
