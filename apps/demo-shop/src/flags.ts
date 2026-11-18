/**
 * PLANTED bug switches (docs/SCENARIOS.md).
 *   ?bug=N    turn on the server condition for scenario N (2-5). Scenario 1 needs none: it depends on
 *             the user double-clicking Pay.
 *   ?fixed=1  apply the client fix for every scenario (used for regression mode).
 * Without ?bug the shop works normally, so one build produces both successful and failing runs.
 */
const params = new URLSearchParams(location.search);
const bug = Number(params.get('bug'));

export const flags = {
  bug: [2, 3, 4, 5].includes(bug) ? bug : 0,
  fixed: params.get('fixed') === '1',
};

/** Client timeout for payments (scenario 5). */
export const PAY_TIMEOUT_MS = 10_000;
