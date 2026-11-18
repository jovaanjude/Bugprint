/**
 * Planted-bug switches. Bugs are ON by default so the shop produces both successful and failing
 * runs from the same build. `?fixed=1` applies the fix for every scenario (used for regression mode).
 */
const params = new URLSearchParams(location.search);

export const flags = {
  fixed: params.get('fixed') === '1',
};
