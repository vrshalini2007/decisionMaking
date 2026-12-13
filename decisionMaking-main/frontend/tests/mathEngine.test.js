import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateDecisionLocal } from '../src/utils/mathEngine.js';

test('identical ratings across options produce a tie without a default winner', () => {
  const result = evaluateDecisionLocal({
    criteria: [
      { key: 'quality', name: 'Quality', weight: 60 },
      { key: 'cost', name: 'Cost', weight: 40 },
    ],
    options: [
      { key: 'java', name: 'Java', scores: { quality: 5, cost: 5 } },
      { key: 'python', name: 'Python', scores: { quality: 5, cost: 5 } },
    ],
  });

  assert.equal(result.summary.outcomeLabel, "It's a Tie");
  assert.equal(result.summary.recommendationText, "It's a Tie");
  assert.equal(result.summary.winner, null);
  assert.deepEqual(result.summary.tiedOptions.map((option) => option.key), ['java', 'python']);
});

test('distinct weighted totals below display precision remain ranked', () => {
  const result = evaluateDecisionLocal({
    criteria: [{ key: 'quality', name: 'Quality', weight: 100 }],
    options: [
      { key: 'first', name: 'First', scores: { quality: 5 } },
      { key: 'higher', name: 'Higher', scores: { quality: 5.004 } },
    ],
  });

  assert.equal(result.summary.outcomeLabel, 'Very Close Comparison');
  assert.equal(result.summary.winner.key, 'higher');
  assert.equal(result.summary.scoreGap, 0.004);
  assert.equal(result.rankings[0].score, 5.004);
});
