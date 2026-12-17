// Questionnaire definition format (Markdown-like). See README for the full description.
export type Option = { v: string; label: string };
export type Item = { type: 'item'; id: string; kind: 'scale' | 'choice' | 'multi' | 'number' | 'text' | 'time';
  scale?: string; options?: Option[]; min?: number; max?: number; reverse: boolean; optional: boolean; text: string };
export type Block = Item | { type: 'section'; text: string };
export type Score = { name: string; fn: 'sum' | 'mean'; items: string[] };
export type Definition = { slug: string; title: string; description: string; intro: string;
  scales: Record<string, Option[]>; blocks: Block[]; scores: Score[] };

export class ParseError extends Error {}
const fail = (n: number, msg: string): never => { throw new ParseError(`Riga ${n}: ${msg}`); };

export function parseQuestionnaire(src: string): Definition {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const def: Definition = { slug: '', title: '', description: '', intro: '', scales: {}, blocks: [], scores: [] };
  let i = 0;
  if ((lines[0] || '').trim() !== '---') fail(1, 'il file deve iniziare con un blocco "---" con slug e title');
  for (i = 1; i < lines.length && lines[i].trim() !== '---'; i++) {
    const m = lines[i].match(/^(\w+)\s*:\s*(.*)$/);
    if (!m) { if (lines[i].trim()) fail(i + 1, 'intestazione non valida (atteso "chiave: valore")'); continue; }
    if (m[1] === 'slug') def.slug = m[2].trim().toLowerCase();
    else if (m[1] === 'title') def.title = m[2].trim();
    else if (m[1] === 'description') def.description = m[2].trim();
  }
  if (i >= lines.length) fail(1, 'manca la chiusura "---" dell\'intestazione');
  if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(def.slug)) fail(1, 'slug mancante o non valido (lettere minuscole, numeri, - e _)');
  if (!def.title) fail(1, 'title mancante');
  i++;
  const intro: string[] = [];
  let curScale: string | null = null;
  let curItem: Item | null = null;
  const rawScores: { n: number; name: string; fn: 'sum' | 'mean'; spec: string }[] = [];
  let started = false;
  for (; i < lines.length; i++) {
    const n = i + 1, line = lines[i], t = line.trim();
    if (!t) { if (!started) intro.push(''); curScale = null; continue; }
    let m: RegExpMatchArray | null;
    if ((m = t.match(/^@scale\s+(\w+)$/))) {
      started = true; curItem = null; curScale = m[1];
      if (def.scales[curScale]) fail(n, `scala "${curScale}" definita due volte`);
      def.scales[curScale] = []; continue;
    }
    if ((m = t.match(/^@section\s+(.+)$/))) { started = true; curItem = null; curScale = null; def.blocks.push({ type: 'section', text: m[1] }); continue; }
    if ((m = t.match(/^@score\s+(\w+)\s*=\s*(sum|mean)\s*\(([^)]*)\)$/))) {
      started = true; curItem = null; curScale = null;
      rawScores.push({ n, name: m[1], fn: m[2] as any, spec: m[3] }); continue;
    }
    if (t.startsWith('@')) fail(n, 'direttiva sconosciuta (ammesse: @scale, @section, @score)');
    if (curScale) {
      m = t.match(/^(-?\d+(?:\.\d+)?)\s*=\s*(.+)$/);
      if (!m) fail(n, 'opzione di scala non valida (atteso "valore = etichetta")');
      def.scales[curScale].push({ v: m![1], label: m![2].trim() }); continue;
    }
    if ((m = t.match(/^(\w+)\.\s*\[([^\]]+)\]\s*(.+)$/))) {
      started = true;
      const id = m[1], text = m[3].trim();
      if (def.blocks.some(b => b.type === 'item' && b.id === id)) fail(n, `item "${id}" duplicato`);
      const parts = m[2].split(/[\s,]+/).filter(Boolean);
      const flags = parts.filter(p => p === 'reverse' || p === 'optional');
      const rest = parts.filter(p => p !== 'reverse' && p !== 'optional');
      const item: Item = { type: 'item', id, kind: 'scale', reverse: flags.includes('reverse'), optional: flags.includes('optional'), text };
      const k = rest[0];
      if (k === 'text' || k === 'time') item.kind = k;
      else if (k === 'choice' || k === 'multi') { item.kind = k; item.options = []; }
      else if (k === 'number') {
        item.kind = 'number';
        if (rest[1]) { const r = rest[1].match(/^(-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)$/); if (!r) fail(n, 'intervallo non valido (es. "number 0-24")'); item.min = +r![1]; item.max = +r![2]; }
      } else if (k && def.scales[k]) { item.scale = k; }
      else fail(n, `tipo "${k || ''}" sconosciuto: usa il nome di una @scale definita prima, oppure choice, multi, number, text, time`);
      if (item.reverse && item.kind !== 'scale') fail(n, '"reverse" vale solo per gli item su scala');
      def.blocks.push(item); curItem = item; continue;
    }
    if (curItem && curItem.options && (m = t.match(/^-\s*([\w.-]+)\s*=\s*(.+)$/))) { curItem.options.push({ v: m[1], label: m[2].trim() }); continue; }
    if (!started) { intro.push(t); continue; }
    fail(n, 'riga non riconosciuta');
  }
  def.intro = intro.join('\n').trim();
  for (const [name, opts] of Object.entries(def.scales)) if (opts.length < 2) throw new ParseError(`La scala "${name}" deve avere almeno 2 opzioni`);
  const items = def.blocks.filter(b => b.type === 'item') as Item[];
  if (!items.length) throw new ParseError('Il questionario non contiene item');
  for (const it of items) if (it.options && it.options.length < 2) throw new ParseError(`L'item ${it.id} deve avere almeno 2 opzioni`);
  const ids = items.map(x => x.id);
  for (const rs of rawScores) {
    if (def.scores.some(s => s.name === rs.name)) fail(rs.n, `punteggio "${rs.name}" definito due volte`);
    const out: string[] = [];
    for (const part of rs.spec.split(',').map(s => s.trim()).filter(Boolean)) {
      const r = part.split('-').map(s => s.trim());
      if (r.length > 2) fail(rs.n, `intervallo "${part}" non valido`);
      const a = ids.indexOf(r[0]), b = ids.indexOf(r[r.length - 1]);
      if (a < 0 || b < 0 || b < a) fail(rs.n, `item "${part}" inesistente o intervallo invertito`);
      for (let k = a; k <= b; k++) out.push(ids[k]);
    }
    if (!out.length) fail(rs.n, 'nessun item nel punteggio');
    for (const id of out) {
      const it = items.find(x => x.id === id)!;
      if (!['scale', 'choice', 'number'].includes(it.kind)) fail(rs.n, `l'item ${id} non è numerico`);
      if (it.kind === 'choice' && it.options!.some(o => isNaN(+o.v))) fail(rs.n, `l'item ${id} ha opzioni non numeriche`);
    }
    def.scores.push({ name: rs.name, fn: rs.fn, items: out });
  }
  return def;
}

export const itemsOf = (def: Definition) => def.blocks.filter(b => b.type === 'item') as Item[];

/** Validate a submitted form (field "q_<id>") and return clean answers, or a list of errors. */
export function readAnswers(def: Definition, get: (name: string) => string[]): { answers: Record<string, any>; errors: string[] } {
  const answers: Record<string, any> = {}, errors: string[] = [];
  for (const it of itemsOf(def)) {
    const vals = get('q_' + it.id).map(v => String(v).trim()).filter(v => v !== '');
    if (!vals.length) { if (!it.optional) errors.push(it.id); continue; }
    const v = vals[0];
    const opts = it.kind === 'scale' ? def.scales[it.scale!] : it.options;
    if (it.kind === 'scale' || it.kind === 'choice') { if (opts!.some(o => o.v === v)) answers[it.id] = v; else errors.push(it.id); }
    else if (it.kind === 'multi') { if (vals.every(x => opts!.some(o => o.v === x))) answers[it.id] = vals; else errors.push(it.id); }
    else if (it.kind === 'number') {
      const num = Number(v.replace(',', '.'));
      if (!isFinite(num) || (it.min !== undefined && num < it.min) || (it.max !== undefined && num > it.max!)) errors.push(it.id); else answers[it.id] = num;
    } else if (it.kind === 'time') { if (/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) answers[it.id] = v; else errors.push(it.id); }
    else answers[it.id] = v.slice(0, 2000);
  }
  return { answers, errors };
}

export function computeScores(def: Definition, answers: Record<string, any>): Record<string, number | null> {
  const items = itemsOf(def), out: Record<string, number | null> = {};
  for (const s of def.scores) {
    let total = 0, ok = true;
    for (const id of s.items) {
      const it = items.find(x => x.id === id)!;
      if (answers[id] === undefined || answers[id] === null) { ok = false; break; }
      let v = Number(answers[id]);
      if (it.reverse) { const vs = def.scales[it.scale!].map(o => +o.v); v = Math.min(...vs) + Math.max(...vs) - v; }
      total += v;
    }
    out[s.name] = !ok ? null : s.fn === 'sum' ? Math.round(total * 100) / 100 : Math.round((total / s.items.length) * 100) / 100;
  }
  return out;
}
