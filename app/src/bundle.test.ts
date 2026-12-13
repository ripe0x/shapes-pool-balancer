import { describe, expect, it } from 'vitest';
import { BUNDLE_GAS, bundleByGas, collectConfirmations } from './bundle';

describe('bundleByGas', () => {
  it('keeps a manager-sized collect in one bundle', () => {
    // Measured on mainnet: 8 full harvests at ~0.93M and one single-listing harvest.
    const gas = [...Array(8).fill(928_811n), 149_836n];
    expect(bundleByGas(gas.map((_, i) => i), gas, BUNDLE_GAS).map((b) => b.length)).toEqual([9]);
  });
  it('splits when the sum would pass the limit, keeping order', () => {
    const gas = Array(25).fill(930_000n);
    const out = bundleByGas(gas.map((_, i) => i), gas, BUNDLE_GAS);
    expect(out.map((b) => b.length)).toEqual([12, 12, 1]);
    expect(out.flat()).toEqual(gas.map((_, i) => i));
  });
  it('gives an oversized call its own bundle', () => {
    expect(bundleByGas(['a', 'b', 'c'], [1n, 20n, 1n], 10n)).toEqual([['a'], ['b'], ['c']]);
  });
});

describe('collectConfirmations', () => {
  const batches = (n: number) => Array.from({ length: n }, () => Array(16).fill(1n));
  it('is one per call without batching', () => expect(collectConfirmations(batches(9), false)).toBe(9));
  it('is one for a manager-sized collect with batching', () => expect(collectConfirmations(batches(9), true)).toBe(1));
  it('splits past the bundle gas', () => expect(collectConfirmations(batches(25), true)).toBe(3));
});
