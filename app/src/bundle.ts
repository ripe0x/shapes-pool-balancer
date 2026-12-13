/** Gas per bundle: under EIP-7825's 16,777,216 per transaction with room for the wallet's own overhead and estimate drift. */
export const BUNDLE_GAS = 12_000_000n;
/** Consecutive calls grouped so each group's estimated gas stays within `limit`; a call alone over it gets its own group. */
export function bundleByGas<T>(calls: T[], gas: bigint[], limit: bigint): T[][] {
  const out: T[][] = [];
  let used = 0n;
  calls.forEach((c, i) => {
    if (!out.length || used + gas[i] > limit) { out.push([]); used = 0n; }
    out[out.length - 1].push(c);
    used += gas[i];
  });
  return out;
}
