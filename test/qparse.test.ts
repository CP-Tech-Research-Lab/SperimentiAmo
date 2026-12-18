import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { parseQuestionnaire, readAnswers, computeScores, ParseError } from '../src/qparse';

const SRC = `---
slug: demo
title: Demo
---
Istruzioni.

@scale ag
1 = No
2 = Forse
3 = Sì

@section Parte A
1. [ag] Uno
2. [ag reverse] Due
3. [number 0-24] Ore
4. [choice] Scelta
   - 0 = A
   - 1 = B
5. [text optional] Note
6. [time] Ora
7. [multi optional] Più
   - a = A
   - b = B

@score tot = sum(1-4)
@score m = mean(1, 2)
`;

test('parses and scores', () => {
  const d = parseQuestionnaire(SRC);
  assert.equal(d.intro, 'Istruzioni.');
  assert.equal(d.blocks.length, 8);
  assert.deepEqual(d.scores[0].items, ['1', '2', '3', '4']);
  const form: Record<string, string[]> = { q_1: ['3'], q_2: ['3'], q_3: ['7,5'], q_4: ['1'], q_6: ['23:30'], q_7: ['a', 'b'] };
  const { answers, errors } = readAnswers(d, n => form[n] || []);
  assert.deepEqual(errors, []);
  assert.deepEqual(computeScores(d, answers), { tot: 3 + 1 + 7.5 + 1, m: 2 });
});
test('rejects bad answers and missing required', () => {
  const d = parseQuestionnaire(SRC);
  const form: Record<string, string[]> = { q_1: ['9'], q_3: ['30'], q_6: ['25:00'], q_7: ['z'] };
  assert.deepEqual(readAnswers(d, n => form[n] || []).errors, ['1', '2', '3', '4', '6', '7']);
});
test('reports errors with line numbers', () => {
  assert.throws(() => parseQuestionnaire('no header'), ParseError);
  assert.throws(() => parseQuestionnaire(SRC.replace('[ag] Uno', '[zz] Uno')), /Riga 13/);
  assert.throws(() => parseQuestionnaire(SRC.replace('sum(1-4)', 'sum(1-6)')), /non è numerico/);
});
test('bundled questionnaires parse', () => {
  for (const f of readdirSync('questionnaires').filter(f => f.endsWith('.md'))) {
    const d = parseQuestionnaire(readFileSync('questionnaires/' + f, 'utf8'));
    assert.ok(d.blocks.length > 0, f);
  }
});
test('PSQI built-in scoring', () => {
  const d = parseQuestionnaire(readFileSync('questionnaires/psqi.md', 'utf8'));
  // bed 23:30, 45 min to fall asleep, up 07:00 (7.5 h in bed), 5.5 h asleep → efficiency 73%
  const a: Record<string, any> = { '1': '23:30', '2': 45, '3': '07:00', '4': 5.5, '5a': '2', '5b': '3', '5c': '1', '5d': '0', '5e': '0', '5f': '1', '5g': '0', '5h': '2', '5i': '0', '6': '2', '7': '0', '8': '1', '9': '2', '10': '0' };
  assert.deepEqual(computeScores(d, a), { totale: 2 + 2 + 2 + 2 + 1 + 0 + 2, c1_qualita: 2, c2_latenza: 2, c3_durata: 2, c4_efficienza: 2, c5_disturbi: 1, c6_farmaci: 0, c7_diurno: 2 });
  const good = { ...a, '1': '23:00', '2': 10, '3': '07:00', '4': 8, '5a': '0', '5b': '0', '5c': '0', '5f': '0', '5h': '0', '6': '0', '8': '0', '9': '0' };
  assert.equal(computeScores(d, good).totale, 0);
  assert.equal(computeScores(d, { ...a, '4': undefined }).totale, null);
});
test('LSAS and ISI totals', () => {
  const l = parseQuestionnaire(readFileSync('questionnaires/lsas.md', 'utf8')), la: any = {};
  for (let i = 1; i <= 24; i++) { la[i + 'a'] = '3'; la[i + 'e'] = '1'; }
  assert.deepEqual(computeScores(l, la), { totale: 96, paura: 72, evitamento: 24, prestazione: 52, sociale: 44 });
  const s = parseQuestionnaire(readFileSync('questionnaires/isi.md', 'utf8'));
  assert.deepEqual(s.scores[0].items, ['1a', '1b', '1c', '2', '3', '4', '5']);
});

test('score bands are parsed and must refer to an existing score', () => {
  const src = '---\nslug: b\ntitle: B\n---\n@scale s\n0 = no\n1 = si\n\n1. [s] Uno\n\n@score totale = sum(1)\n';
  const d = parseQuestionnaire(src + '@band totale 0-0 = Basso\n@band totale 1-1 = Alto\n');
  assert.deepEqual(d.bands, [{ score: 'totale', min: 0, max: 0, label: 'Basso' }, { score: 'totale', min: 1, max: 1, label: 'Alto' }]);
  assert.throws(() => parseQuestionnaire(src + '@band altro 0-1 = X\n'));
});
