const test = require('node:test');
const assert = require('node:assert/strict');
const {
  evaluateDecision,
  compareOptions,
  normalizeWeights,
} = require('../src/engine/decisionEngine');

const sampleDecision = {
  criteria: [
    { key: 'salary', name: 'Compensation', weight: 60 },
    { key: 'balance', name: 'Work-Life Balance', weight: 40 },
  ],
  options: [
    { key: 'a', name: 'Offer A', scores: { salary: 9, balance: 6 } },
    { key: 'b', name: 'Offer B', scores: { salary: 6, balance: 9 } },
    { key: 'c', name: 'Offer C', scores: { salary: 5, balance: 5 } },
  ],
};

test('normalizeWeights ensures criterion weights sum to 100%', () => {
  const normalized = normalizeWeights([
    { key: 'x', weight: 3 },
    { key: 'y', weight: 1 },
  ]);
  assert.equal(normalized[0].weightPercent, 75);
  assert.equal(normalized[1].weightPercent, 25);
});

test('normalized display weights total 100% after decimal rounding', () => {
  const normalized = normalizeWeights([
    { key: 'one', weight: 1 },
    { key: 'two', weight: 1 },
    { key: 'three', weight: 1 },
  ]);
  assert.equal(normalized.reduce((total, criterion) => total + criterion.weightPercent, 0), 100);
});

test('evaluateDecision computes Weighted Score = Sum(Normalized Weight * Rating [1-10])', () => {
  const result = evaluateDecision(sampleDecision);
  assert.equal(result.summary.ready, true);

  // Offer A: 0.6 * 9 + 0.4 * 6 = 5.4 + 2.4 = 7.8
  // Offer B: 0.6 * 6 + 0.4 * 9 = 3.6 + 3.6 = 7.2
  // Offer C: 0.6 * 5 + 0.4 * 5 = 5.0
  assert.equal(result.rankings[0].key, 'a');
  assert.equal(result.rankings[0].score, 7.8);
  assert.equal(result.rankings[1].key, 'b');
  assert.equal(result.rankings[1].score, 7.2);
  assert.equal(result.rankings[2].key, 'c');
  assert.equal(result.rankings[2].score, 5.0);

  // Strongest & weakest criteria checks
  assert.equal(result.byOption.a.strongestCriteria[0].key, 'salary');
  assert.equal(result.byOption.a.weakestCriteria[0].key, 'balance');

  // Offer C is Pareto-dominated by both A and B
  assert.equal(result.byOption.c.pareto.isParetoOptimal, false);
});

test('What-If weight override immediately recalculates rankings', () => {
  const updated = evaluateDecision(sampleDecision, { salary: 20, balance: 80 });
  // Offer B: 0.2 * 6 + 0.8 * 9 = 1.2 + 7.2 = 8.4
  // Offer A: 0.2 * 9 + 0.8 * 6 = 1.8 + 4.8 = 6.6
  assert.equal(updated.rankings[0].key, 'b');
  assert.equal(updated.rankings[0].score, 8.4);
});

test('compareOptions returns exact weighted differences between options', () => {
  const cmp = compareOptions(sampleDecision, 'a', 'b');
  assert.ok(cmp);
  assert.equal(cmp.netWeightedDelta, 0.6);
  assert.equal(cmp.advantagesA[0].criterionKey, 'salary');
  assert.equal(cmp.advantagesB[0].criterionKey, 'balance');
});

test('identical ratings across options produce a tie without choosing by name or position', () => {
  const result = evaluateDecision({
    criteria: [
      { key: 'quality', name: 'Quality', weight: 60 },
      { key: 'cost', name: 'Cost', weight: 40 },
    ],
    options: [
      { key: 'java', name: 'Java', scores: { quality: 5, cost: 5 } },
      { key: 'python', name: 'Python', scores: { quality: 5, cost: 5 } },
      { key: 'other', name: 'Other', scores: { quality: 5, cost: 5 } },
    ],
  });

  assert.equal(result.summary.outcomeLabel, "It's a Tie");
  assert.equal(result.summary.recommendationText, "It's a Tie");
  assert.equal(result.summary.winner, null);
  assert.deepEqual(result.summary.tiedOptions.map((option) => option.key), ['java', 'python', 'other']);
  assert.ok(Math.abs(result.normalizedCriteria.reduce((sum, criterion) => sum + criterion.normalizedWeight, 0) - 1) < 1e-12);
});

test('distinct weighted totals below display precision remain ranked and are very close', () => {
  const result = evaluateDecision({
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

test('weighted score matches the specified five-criterion example', () => {
  const result = evaluateDecision({
    criteria: [
      { key: 'innovation', name: 'Innovation', weight: 25 },
      { key: 'cost', name: 'Development Cost', weight: 15 },
      { key: 'ease', name: 'Ease of Implementation', weight: 20 },
      { key: 'usefulness', name: 'Real-World Usefulness', weight: 25 },
      { key: 'career', name: 'Career Opportunities', weight: 15 },
    ],
    options: [{
      key: 'project',
      name: 'Project',
      scores: { innovation: 9, cost: 7, ease: 6, usefulness: 10, career: 9 },
    }],
  });

  assert.equal(result.rankings[0].score, 8.35);
});

test('missing ratings remain unrated and cannot produce a recommendation', () => {
  const result = evaluateDecision({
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
  assert.equal(compareOptions({ criteria: [{ key: 'quality', name: 'Quality', weight: 100 }], options: result.rankings }, 'first', 'second'), null);
});
