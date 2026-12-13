/**
 * DecideMate Deterministic Mathematical Decision Engine
 * Zero AI, zero LLM APIs, zero positional or name-based bias.
 *
 * Core Formula:
 *   Normalized Weight w_j = rawWeight_j / sum(rawWeight_k)   [sums to 100%]
 *   Weighted Score_i = sum_j (w_j * rating_ij)              [on 1.00 - 10.00 scale]
 */

const SCORE_EPSILON = 1e-9;
const VERY_CLOSE_THRESHOLD = 0.35;

function toPlainScores(scores) {
  if (!scores) return {};
  if (scores instanceof Map) return Object.fromEntries(scores.entries());
  if (typeof scores.toObject === 'function') return scores.toObject();
  return { ...scores };
}

function roundTo(value, decimals = 2) {
  const factor = 10 ** decimals;
  return Math.round((Number(value) + Number.EPSILON) * factor) / factor;
}

function clampRating(val) {
  if (val === undefined || val === null || val === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num)) return null;
  return Math.max(1, Math.min(10, num));
}

function scoresEqual(a, b) {
  return Math.abs(Number(a) - Number(b)) < SCORE_EPSILON;
}

function normalizeWeights(criteria, weightOverrides = null) {
  const plainCriteria = criteria.map((c) => (c && typeof c.toObject === 'function' ? c.toObject() : c));
  const rawWeights = plainCriteria.map((c) => {
    const override =
      weightOverrides && Object.prototype.hasOwnProperty.call(weightOverrides, c.key)
        ? Number(weightOverrides[c.key])
        : Number(c.weight);
    return Number.isFinite(override) && override >= 0 ? override : 0;
  });

  const sum = rawWeights.reduce((acc, w) => acc + w, 0);
  if (sum <= 0) {
    const equal = plainCriteria.length > 0 ? 1 / plainCriteria.length : 0;
    const percentages = plainCriteria.map(() => roundTo(equal * 100, 1));
    if (percentages.length) {
      percentages[percentages.length - 1] = roundTo(
        100 - percentages.slice(0, -1).reduce((acc, weight) => acc + weight, 0),
        1
      );
    }
    return plainCriteria.map((c, idx) => ({
      ...c,
      effectiveWeight: 1,
      normalizedWeight: equal,
      weightPercent: percentages[idx],
    }));
  }

  const percentages = rawWeights.map((weight) => roundTo((weight / sum) * 100, 1));
  const lastPositiveIndex = rawWeights.lastIndexOf(Math.max(...rawWeights));
  percentages[lastPositiveIndex] = roundTo(
    100 - percentages.reduce((acc, weight, idx) => acc + (idx === lastPositiveIndex ? 0 : weight), 0),
    1
  );

  return plainCriteria.map((c, idx) => ({
    ...c,
    effectiveWeight: rawWeights[idx],
    normalizedWeight: rawWeights[idx] / sum,
    weightPercent: percentages[idx],
  }));
}

function buildInsights(rankings, normalizedCriteria, summary) {
  if (!rankings.length || !normalizedCriteria.length) {
    return {
      headline: 'Add criteria and options to generate mathematical insights.',
      rules: [],
    };
  }

  const topCriterion = [...normalizedCriteria].sort((a, b) => b.normalizedWeight - a.normalizedWeight)[0];
  const rules = [];

  if (summary.isTie) {
    const tiedNames = summary.tiedOptions.map((o) => o.name).join(' and ');
    rules.push(
      `${tiedNames} achieved the exact same weighted score of ${summary.topScore} / 10 under the current weights and ratings.`
    );
    rules.push(
      'Because the total weighted scores are mathematically equal, neither option is recommended over the other. Adjust criterion weights in the What-If Simulator or refine ratings if you wish to break the tie.'
    );
  } else if (summary.isVeryClose && summary.winner && summary.runnerUp) {
    rules.push(
      `${summary.winner.name} (${summary.winner.score} / 10) edges out ${summary.runnerUp.name} (${summary.runnerUp.score} / 10) by only ${summary.scoreGap} points on a 1–10 scale.`
    );
    rules.push(
      'Because this margin is very small, minor shifts in criterion weights could reverse the outcome. Test priority changes in the What-If Simulator before finalizing.'
    );
  } else if (summary.winner && summary.runnerUp) {
    rules.push(
      `${summary.winner.name} (${summary.winner.score} / 10) leads ${summary.runnerUp.name} (${summary.runnerUp.score} / 10) by ${summary.scoreGap} points (${summary.marginBand.toLowerCase()}).`
    );
  } else if (summary.winner) {
    rules.push(`${summary.winner.name} has a weighted score of ${summary.winner.score} / 10.`);
  }

  if (topCriterion) {
    if (summary.isTie) {
      const topRatingsSummary = summary.tiedOptions
        .map((opt) => `${opt.name}: ${opt.ratings[topCriterion.key] ?? 0}/10`)
        .join(', ');
      rules.push(
        `Highest-weighted criterion is "${topCriterion.name}" (${topCriterion.weightPercent}% weight) — ratings: ${topRatingsSummary}.`
      );
    } else if (summary.winner) {
      const winnerTopRating = summary.winner.ratings[topCriterion.key] ?? 0;
      rules.push(
        `Highest-weighted criterion is "${topCriterion.name}" (${topCriterion.weightPercent}% weight), where ${summary.winner.name} is rated ${winnerTopRating}/10.`
      );
    }
  }

  if (!summary.isTie && summary.winner && summary.winner.weakestCriteria.length > 0) {
    const weakest = summary.winner.weakestCriteria[0];
    if (weakest.rating <= 6) {
      rules.push(
        `Trade-off note: ${summary.winner.name}'s lowest score is in "${weakest.name}" (${weakest.rating}/10).`
      );
    }
  }

  const dominated = rankings.filter((o) => !o.pareto.isParetoOptimal);
  if (dominated.length > 0) {
    rules.push(
      `Pareto check: ${dominated.map((d) => d.name).join(', ')} scored equal or lower across every single criterion compared to another option.`
    );
  }

  return {
    headline: summary.outcomeLabel,
    rules,
  };
}

function computeParetoFrontier(options, criteria, ratingsByOpt) {
  const result = {};
  for (const optB of options) {
    const dominatedBy = [];
    for (const optA of options) {
      if (optA.key === optB.key) continue;
      let atLeastAsGoodEverywhere = true;
      let strictlyBetterSomewhere = false;
      for (const c of criteria) {
        const aVal = ratingsByOpt[optA.key][c.key];
        const bVal = ratingsByOpt[optB.key][c.key];
        if (aVal < bVal) {
          atLeastAsGoodEverywhere = false;
          break;
        }
        if (aVal > bVal) strictlyBetterSomewhere = true;
      }
      if (atLeastAsGoodEverywhere && strictlyBetterSomewhere) {
        dominatedBy.push({ key: optA.key, name: optA.name });
      }
    }
    result[optB.key] = {
      isParetoOptimal: dominatedBy.length === 0,
      dominatedBy,
    };
  }
  return result;
}

/**
 * Evaluate a decision using:
 *   Weighted Score = Sum of (Normalized Criterion Weight * Option Rating)
 * Assigns competition ranks (e.g. 1, 1, 3 on ties) and never selects a positional winner when scores are equal.
 */
function evaluateDecision(decision, weightOverrides = null) {
  const criteria = Array.isArray(decision?.criteria) ? decision.criteria : [];
  const options = Array.isArray(decision?.options) ? decision.options : [];
  const normalizedCriteria = normalizeWeights(criteria, weightOverrides);

  if (options.length === 0 || criteria.length === 0) {
    return {
      algorithm: 'weighted-sum',
      normalizedCriteria,
      rankings: [],
      byOption: {},
      insights: { headline: 'Incomplete decision model.', rules: [] },
      summary: {
        ready: false,
        outcomeType: 'incomplete',
        outcomeLabel: 'Incomplete Decision',
        recommendationText: 'Add criteria and options to compare',
        isTie: false,
        isVeryClose: false,
        topScore: 0,
        tiedOptions: [],
        winner: null,
        runnerUp: null,
        scoreGap: 0,
        fullSpread: 0,
        marginBand: 'Incomplete',
      },
    };
  }

  const ratingsByOpt = {};
  for (const opt of options) {
    const plain = toPlainScores(opt.scores);
    ratingsByOpt[opt.key] = {};
    for (const c of normalizedCriteria) {
      ratingsByOpt[opt.key][c.key] = clampRating(plain[c.key]);
    }
  }

  const hasIncompleteRatings = options.some((opt) =>
    normalizedCriteria.some((criterion) => ratingsByOpt[opt.key][criterion.key] === null)
  );
  const paretoMap = hasIncompleteRatings
    ? Object.fromEntries(options.map((opt) => [opt.key, { isParetoOptimal: true, dominatedBy: [] }]))
    : computeParetoFrontier(options, normalizedCriteria, ratingsByOpt);

  const evaluated = options.map((opt) => {
    const ratings = ratingsByOpt[opt.key];
    const contributions = {};
    let totalScore = 0;
    let hasCompleteRatings = true;

    for (const c of normalizedCriteria) {
      const rating = ratings[c.key];
      if (rating === null) {
        contributions[c.key] = null;
        hasCompleteRatings = false;
        continue;
      }
      const pts = c.normalizedWeight * rating;
      contributions[c.key] = roundTo(pts, 2);
      totalScore += pts;
    }

    const criterionRatings = normalizedCriteria.map((c) => ({
      key: c.key,
      name: c.name,
      rating: ratings[c.key],
      weightPercent: c.weightPercent,
      contribution: contributions[c.key],
    }));

    const ratedCriteria = criterionRatings.filter((item) => item.rating !== null);
    const maxRating = ratedCriteria.length ? Math.max(...ratedCriteria.map((item) => item.rating)) : null;
    const minRating = ratedCriteria.length ? Math.min(...ratedCriteria.map((item) => item.rating)) : null;
    const finalScore = hasCompleteRatings ? roundTo(totalScore, 2) : null;

    return {
      key: opt.key,
      name: opt.name,
      subtitle: opt.subtitle || '',
      notes: opt.notes || '',
      rawTotal: hasCompleteRatings ? totalScore : null,
      score: finalScore,
      scorePercent: hasCompleteRatings ? roundTo(totalScore * 10, 1) : null,
      ratings,
      rawScores: ratings,
      contributions,
      strongestCriteria: ratedCriteria.filter((item) => item.rating === maxRating),
      weakestCriteria: ratedCriteria.filter((item) => item.rating === minRating),
      pareto: paretoMap[opt.key],
      rank: hasIncompleteRatings ? null : 1,
      isTied: false,
    };
  });

  if (hasIncompleteRatings) {
    const summary = {
      ready: false,
      outcomeType: 'incomplete-ratings',
      outcomeLabel: 'Ratings Incomplete',
      recommendationText: 'Rate every option on every criterion to compare',
      isTie: false,
      isVeryClose: false,
      topScore: null,
      tiedOptions: [],
      winner: null,
      runnerUp: null,
      scoreGap: 0,
      fullSpread: 0,
      marginBand: 'Incomplete',
      paretoOptimalCount: null,
    };

    return {
      algorithm: 'weighted-sum',
      normalizedCriteria,
      rankings: evaluated,
      byOption: Object.fromEntries(evaluated.map((o) => [o.key, o])),
      insights: {
        headline: 'Rate every option on every criterion to calculate weighted scores and rankings.',
        rules: [],
      },
      summary,
    };
  }

  // Sort strictly by raw weighted total descending (no positional bias)
  evaluated.sort((a, b) => b.rawTotal - a.rawTotal);

  // Assign standard competition ranks (1, 1, 3 for ties)
  for (let i = 0; i < evaluated.length; i += 1) {
    if (i > 0 && scoresEqual(evaluated[i].rawTotal, evaluated[i - 1].rawTotal)) {
      evaluated[i].rank = evaluated[i - 1].rank;
    } else {
      evaluated[i].rank = i + 1;
    }
  }

  // Mark tied options
  evaluated.forEach((item) => {
    const sameRankCount = evaluated.filter((other) => other.rank === item.rank).length;
    item.isTied = sameRankCount > 1;
  });

  const topScore = evaluated[0].score;
  const tiedTopOptions = evaluated.filter((o) => scoresEqual(o.rawTotal, evaluated[0].rawTotal));
  const isTie = tiedTopOptions.length > 1;

  const winner = isTie ? null : evaluated[0];
  const nextDistinct = evaluated.find((o) => !scoresEqual(o.rawTotal, evaluated[0].rawTotal)) || null;
  const runnerUp = isTie ? null : nextDistinct;
  const last = evaluated[evaluated.length - 1] || null;

  const rawScoreGap = !isTie && winner && runnerUp ? winner.rawTotal - runnerUp.rawTotal : 0;
  const scoreGap = roundTo(rawScoreGap, 4);
  const fullSpread = last ? roundTo(evaluated[0].rawTotal - last.rawTotal, 4) : 0;
  const isVeryClose = Boolean(!isTie && winner && runnerUp && rawScoreGap <= VERY_CLOSE_THRESHOLD);

  let outcomeType = 'recommended';
  let outcomeLabel = '';
  let recommendationText = '';
  let marginBand = 'Single Option';

  if (isTie) {
    outcomeType = 'tie';
    outcomeLabel = "It's a Tie";
    recommendationText = "It's a Tie";
    marginBand = "It's a Tie";
  } else if (isVeryClose) {
    outcomeType = 'very-close';
    outcomeLabel = 'Very Close Comparison';
    recommendationText = `Recommended Option: ${winner.name}`;
    marginBand = 'Very Close Comparison';
  } else {
    outcomeType = 'recommended';
    outcomeLabel = `Recommended Option: ${winner.name}`;
    recommendationText = `Recommended Option: ${winner.name}`;
    if (runnerUp) {
      marginBand = scoreGap >= 1.0 ? 'Clear Lead' : 'Moderate Lead';
    }
  }

  const summary = {
    ready: true,
    outcomeType,
    outcomeLabel,
    recommendationText,
    isTie,
    isVeryClose,
    topScore,
    tiedOptions: isTie ? tiedTopOptions : [],
    winner,
    runnerUp,
    scoreGap,
    fullSpread,
    marginBand,
    paretoOptimalCount: evaluated.filter((o) => o.pareto.isParetoOptimal).length,
  };

  return {
    algorithm: 'weighted-sum',
    normalizedCriteria,
    rankings: evaluated,
    byOption: Object.fromEntries(evaluated.map((o) => [o.key, o])),
    insights: buildInsights(evaluated, normalizedCriteria, summary),
    summary,
  };
}

function compareOptions(decision, optionAKey, optionBKey, weightOverrides = null) {
  const evaluation = evaluateDecision(decision, weightOverrides);
  const optA = evaluation.byOption[optionAKey];
  const optB = evaluation.byOption[optionBKey];
  if (!optA || !optB) return null;

  const criterionComparisons = evaluation.normalizedCriteria.map((c) => {
    const rA = optA.ratings[c.key] ?? 0;
    const rB = optB.ratings[c.key] ?? 0;
    const rawWeightedDelta = (rA - rB) * c.normalizedWeight;
    const weightedDelta = roundTo(rawWeightedDelta, 4);

    let winnerSide = 'tie';
    if (rawWeightedDelta > SCORE_EPSILON) winnerSide = 'A';
    else if (rawWeightedDelta < -SCORE_EPSILON) winnerSide = 'B';

    return {
      criterionKey: c.key,
      criterionName: c.name,
      weightPercent: c.weightPercent,
      ratingA: rA,
      ratingB: rB,
      weightedDelta,
      winnerSide,
    };
  });

  if (!evaluation.summary.ready) return null;

  const rawNetWeightedDelta = optA.rawTotal - optB.rawTotal;
  const netWeightedDelta = roundTo(rawNetWeightedDelta, 4);

  return {
    optionA: optA,
    optionB: optB,
    netWeightedDelta: Math.abs(rawNetWeightedDelta) < SCORE_EPSILON ? 0 : netWeightedDelta,
    isEqual: Math.abs(rawNetWeightedDelta) < SCORE_EPSILON,
    advantagesA: criterionComparisons.filter((c) => c.winnerSide === 'A'),
    advantagesB: criterionComparisons.filter((c) => c.winnerSide === 'B'),
    ties: criterionComparisons.filter((c) => c.winnerSide === 'tie'),
    criterionComparisons,
  };
}

function computeWeightSensitivity(decision, criterionKey, baseWeights = null) {
  const criteria = Array.isArray(decision?.criteria) ? decision.criteria : [];
  if (!criteria.some((c) => c.key === criterionKey)) return [];

  const steps = [0, 20, 40, 60, 80, 100];
  return steps.map((w) => {
    const overrides = { ...(baseWeights || {}), [criterionKey]: w };
    const result = evaluateDecision(decision, overrides);
    const point = { weight: w, label: `${w} wt` };
    result.rankings.forEach((opt) => {
      point[opt.key] = opt.score;
    });
    return point;
  });
}

module.exports = {
  evaluateDecision,
  compareOptions,
  computeWeightSensitivity,
  normalizeWeights,
};
