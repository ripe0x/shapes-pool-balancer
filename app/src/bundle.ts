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

/** Rough harvest gas from the listing count, fitted to mainnet estimates (1 listing 149,836; 16 listings 928,811).
 *  Only for the label; sending estimates each call exactly. */
export const harvestGas = (listings: number) => 100_000n + 52_000n * BigInt(listings);
/** Wallet confirmations a collect of these harvest batches takes: bundles when the wallet batches, else one per call. */
export function collectConfirmations(batches: bigint[][], batching: boolean) {
  const calls = batches.length;
  if (!batching || calls < 2) return calls;
  return bundleByGas(batches, batches.map((b) => harvestGas(b.length)), BUNDLE_GAS).length;
}
