import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateDecisionLocal, normalizeWeights } from '../src/utils/mathEngine.js';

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
  assert.equal(result.rankings[0].score, 5);
});

test('unrated options remain blank and are not recommended until all ratings are entered', () => {
  const result = evaluateDecisionLocal({
    criteria: [{ key: 'quality', name: 'Quality', weight: 100 }],
    options: [
      { key: 'first', name: 'First', scores: {} },
      { key: 'second', name: 'Second', scores: { quality: 8 } },
    ],
  });

  assert.equal(result.summary.outcomeType, 'incomplete-ratings');
  assert.equal(result.summary.winner, null);
  assert.equal(result.byOption.first.ratings.quality, null);
  assert.equal(result.byOption.first.score, null);
  assert.equal(result.byOption.second.score, 8);
});

test('weights display as exactly 100% and the example score is 8.35', () => {
  const criteria = [
    { key: 'innovation', name: 'Innovation', weight: 25 },
    { key: 'cost', name: 'Development Cost', weight: 15 },
    { key: 'ease', name: 'Ease of Implementation', weight: 20 },
    { key: 'usefulness', name: 'Real-World Usefulness', weight: 25 },
    { key: 'career', name: 'Career Opportunities', weight: 15 },
  ];
  const result = evaluateDecisionLocal({
    criteria,
    options: [{
      key: 'project',
      name: 'Project',
      scores: { innovation: 9, cost: 7, ease: 6, usefulness: 10, career: 9 },
    }],
  });

  assert.equal(result.rankings[0].score, 8.35);
  assert.equal(result.normalizedCriteria.reduce((total, criterion) => total + criterion.weightPercent, 0), 100);
  assert.equal(normalizeWeights([
    { key: 'one', weight: 1 },
    { key: 'two', weight: 1 },
    { key: 'three', weight: 1 },
  ]).reduce((total, criterion) => total + criterion.weightPercent, 0), 100);
});
