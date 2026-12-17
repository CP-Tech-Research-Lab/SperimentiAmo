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
