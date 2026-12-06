/** Settlement must run over posted periods in order (FundingSwap.settle). Settle every posted period after lastSettled. */
export function periodsToSettle(posted: readonly number[], lastSettled: number): number[] {
  return [...new Set(posted)].filter((p) => p > lastSettled).sort((a, b) => a - b);
}
