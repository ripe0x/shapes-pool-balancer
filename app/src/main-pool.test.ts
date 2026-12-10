import { parseEther } from 'viem';
import { describe, expect, it } from 'vitest';
import { MANAGER_PARAMS, POSITION_VALUE, ROUTINE_CAP_MAX, withGasCeiling, withKeeperBudget, withBuilds, buildsOff, waitForSettledDraws, buildCalls, collectCalls, creationState, designAfterSend, depositShares, exitUnlistable, managerStatus, outcomes, packCost, packsFor, vaultStatus, type ManagerCreation } from './main-pool';

const eth = parseEther;

describe('vault request math (mirrors PackVault.deposit and requestRedeem)', () => {
  it('matches the deployment charge PackVault escrowed for a real 0.5 ETH deposit', () => {
    // Fork observation: deposit{value: 0.5 ETH} with requestCharge 38,001 gwei and deployCharge 2,109,250,009,695,000
    // wei stored amount 499,961,999,000,000,000 and charge 8,309,440,416,339,404.
    const v = { requestCharge: 38_001_000_000_000n, deployCharge: 2_109_250_009_695_000n, pricePerShare: eth('10') };
    const net = eth('0.5') - v.requestCharge;
    expect(net).toBe(499_961_999_000_000_000n);
    const charge = (net * v.deployCharge) / (POSITION_VALUE + v.deployCharge);
    expect(charge).toBe(8_309_440_416_339_404n);
    expect(depositShares(eth('0.5'), v)).toBe(((net - charge) * 10n ** 18n) / eth('10'));
  });

  it('buys nothing at or below the request charge', () => {
    expect(depositShares(1000n, { requestCharge: 1000n, deployCharge: 0n, pricePerShare: eth('1') })).toBe(0n);
  });
});

describe('vault status', () => {
  const base = { windingDown: false, depositsPaused: false, pendingDepositTotal: 0n, lockedShares: 0n, lastCheckpointInterval: 10n, now: 10n * 43200n + 5n };
  it('is open by default and while this interval has been checkpointed', () => {
    expect(vaultStatus(base).head).toBe('Open.');
    expect(vaultStatus({ ...base, pendingDepositTotal: 1n }).head).toBe('Open.');
  });
  it('is due once flows wait in a later interval', () => {
    expect(vaultStatus({ ...base, lockedShares: 1n, now: 11n * 43200n }).head).toBe('Checkpoint due.');
  });
  it('puts wind-down before a deposit pause', () => {
    expect(vaultStatus({ ...base, windingDown: true, depositsPaused: true }).head).toBe('Winding down.');
    expect(vaultStatus({ ...base, depositsPaused: true }).head).toBe('Deposits paused.');
  });
});

describe('manager status and capacity', () => {
  const m = { exiting: false, listingPaused: false, edge: [0n, eth('0.0649'), true] as const, book: { listed: 3, idle: 0 }, balance: 0n, params: { reserve: eth('0.005') } };
  const cost = packCost(eth('0.0649'), eth('0.0021'));
  it('lists', () => expect(managerStatus(m as never, cost).body).toBe("3 packs on FWA's main pool. Nothing needs attention."));
  it('reports exit, pause and FWA gate in that order', () => {
    expect(managerStatus({ ...m, exiting: true, listingPaused: true } as never, cost).head).toBe('Exiting.');
    expect(managerStatus({ ...m, listingPaused: true } as never, cost).head).toBe('Listing paused.');
    expect(managerStatus({ ...m, edge: [0n, 0n, false] } as never, cost).head).toBe('New investment paused.');
  });
  it('asks for the ETH one pack and the reserve still need', () => {
    const st = managerStatus({ ...m, book: { listed: 0, idle: 0 }, balance: eth('0.1') } as never, cost);
    expect(st.head).toBe('Not enough ETH to list.');
    expect(st.short).toBe(cost + eth('0.005') - eth('0.1'));
  });
  it('reports packs below the target before listing', () => {
    expect(managerStatus(m as never, cost, { missing: 0, short: 0n }).head).toBe('Listing.');
    expect(managerStatus(m as never, cost, { missing: 2, short: 0n }).body).toBe('2 packs in your target are funded and wait for the next keeper run.');
    const st = managerStatus(m as never, cost, { missing: 1, short: eth('0.0004') });
    expect(st.body).toBe("1 pack in your target isn't built. Add 0.0004 ETH or lower the counts.");
    expect(st.short).toBe(eth('0.0004'));
    expect(managerStatus({ ...m, listingPaused: true } as never, cost, { missing: 1, short: 1n }).head).toBe('Listing paused.');
  });
  it('counts whole packs above the reserve', () => {
    expect(cost).toBe(eth('0.127'));
    expect(packsFor(eth('1'), eth('0.005'), cost)).toBe(7n);
    expect(packsFor(eth('0.004'), eth('0.005'), cost)).toBe(0n);
  });
});

describe('keep and bid outcomes from position events', () => {
  it('counts a selection resolved by a keep receipt as a keep, by a returned pack as a bid, and ignores unlists', () => {
    const updates = [
      { listingId: 1n, state: 1 }, { listingId: 1n, state: 2 }, { listingId: 1n, state: 0 }, // kept
      { listingId: 2n, state: 1 }, { listingId: 2n, state: 2 }, { listingId: 2n, state: 3 }, // bid, owed back
      { listingId: 3n, state: 1 }, { listingId: 3n, state: 0 }, // unlisted, never selected
      { listingId: 4n, state: 1 }, { listingId: 4n, state: 2 }, // still waiting
    ];
    expect(outcomes(updates, [1n])).toEqual({ keeps: 1, bids: 1 });
  });
});

describe('saved manager creation', () => {
  const c: ManagerCreation = { chainId: 1, factory: '0x0000000000000000000000000000000000000001', owner: '0x0000000000000000000000000000000000000002', value: '1', fromBlock: '1', since: 0 };
  const facts = { seen: false, nonceUsed: false, now: 1000 };
  it('resolves to the created manager whatever the receipt says', () => {
    expect(creationState(c, { ...facts, created: '0x0000000000000000000000000000000000000003' }).state).toBe('created');
  });
  it('fails on a revert or a replacement, stays pending while the sent transaction is unmined', () => {
    expect(creationState({ ...c, hash: '0x01' }, { ...facts, receipt: 'reverted', seen: true }).state).toBe('failed');
    expect(creationState({ ...c, hash: '0x01' }, { ...facts, nonceUsed: true }).state).toBe('failed');
    expect(creationState({ ...c, hash: '0x01' }, { ...facts, seen: true }).state).toBe('pending');
  });
  it('keeps a creation with no hash unknown for a day, then lets it go', () => {
    expect(creationState(c, facts).state).toBe('unknown');
    expect(creationState(c, { ...facts, now: 25 * 3600 * 1000 }).state).toBe('failed');
  });
});

describe('exitUnlistable (StrategyLib.unlist in exit mode)', () => {
  const pos = (id: number, state = 1) => ({ id: BigInt(id), state });
  it('takes active listings only, one batch of 16', () => {
    const positions = [...Array.from({ length: 20 }, (_, i) => pos(i + 1)), pos(30, 2), pos(31, 3)];
    const r = exitUnlistable(positions, { id: 0n, since: 0n }, 1_000n);
    expect(r.ids).toEqual(Array.from({ length: 16 }, (_, i) => BigInt(i + 1)));
    expect(r.crownedUntil).toBe(0n);
  });
  it('holds back our crowned listing inside its 12 h window, then releases it', () => {
    const positions = [pos(7), pos(8)];
    const held = exitUnlistable(positions, { id: 7n, since: 1_000n }, 1_000n + 43_199n);
    expect(held.ids).toEqual([8n]);
    expect(held.crownedUntil).toBe(1_000n + 43_200n);
    const free = exitUnlistable(positions, { id: 7n, since: 1_000n }, 1_000n + 43_200n);
    expect(free.ids).toEqual([7n, 8n]);
    expect(free.crownedUntil).toBe(0n);
  });
  it("ignores another account's crown", () => {
    expect(exitUnlistable([pos(8)], { id: 99n, since: 1_000n }, 1_000n).ids).toEqual([8n]);
    expect(exitUnlistable([pos(8)], { id: 99n, since: 1_000n }, 1_000n).crownedUntil).toBe(0n);
  });
});

describe('buildCalls (owner build up to the pack mix)', () => {
  it('builds only what is missing per size, at most one batch per call', () => {
    expect(buildCalls({ 3: 6, 5: 1, 10: 2 }, { 3: 1, 10: 2 }, 4)).toEqual([{ units: 3, count: 4 }, { units: 3, count: 1 }, { units: 5, count: 1 }]);
    expect(buildCalls({ 3: 3 }, { 3: 3 }, 4)).toEqual([]);
  });
});

describe('collectCalls', () => {
  it('batches active listings with fees ascending, 16 per call, and withdraws credit alone with one empty call', () => {
    const p = (id: number, state: number, fee: bigint) => ({ id: BigInt(id), state, fee });
    const ACTIVE = 1;
    const many = Array.from({ length: 18 }, (_, i) => p(100 - i, ACTIVE, 1n));
    const calls = collectCalls({ positions: [...many, p(500, ACTIVE, 0n), p(7, 2, 5n)] });
    expect(calls.map((c) => c.length)).toEqual([16, 2]);
    expect(calls[0][0]).toBe(83n);
    expect(calls.flat().every((id, i, a) => i === 0 || id > a[i - 1])).toBe(true);
    expect(collectCalls({ positions: [p(7, 2, 5n)] })).toEqual([[]]);
  });
});

describe('designAfterSend', () => {
  const pos = [3n, 3n, 5n, 3n].map((u, i) => ({ id: BigInt(i + 1), value: u * 10n ** 16n }));
  const design = (m: Record<number, number>) => Object.entries(m).reduce((d, [u, n]) => d | (BigInt(n) << BigInt(8 * Number(u))), 0n);
  it('lowers each sent pack size by one', () => {
    expect(designAfterSend(design({ 3: 3, 5: 1 }), pos, [1n, 3n])).toBe(design({ 3: 2 }));
    expect(designAfterSend(design({ 3: 8 }), pos, [1n, 2n, 4n])).toBe(design({ 3: 5 }));
  });
  it('never returns design 0, which would build without a count', () => {
    expect(designAfterSend(design({ 3: 2 }), pos, [1n, 2n, 4n])).toBeUndefined();
  });
});

describe('owner keeper settings (bounds mirror VaultLib)', () => {
  const p = { ...MANAGER_PARAMS };
  it('sets both ceilings in gwei and keeps the tip', () => {
    const q = withGasCeiling(p, '2')!;
    expect([q.gasCeiling, q.essentialCeiling, q.maxTip]).toEqual([2_000_000_000n, 2_000_000_000n, 50_000_000n]);
    expect(withGasCeiling(p, '0.2')!.gasCeiling).toBe(200_000_000n);
    expect(withGasCeiling(p, '1.25')!.gasCeiling).toBe(1_250_000_000n);
    expect(q.backingRatioBps).toBe(p.backingRatioBps);
  });
  it('lowers the tip to the ceiling so setParams accepts it', () => {
    expect(withGasCeiling({ ...p, maxTip: 1_000_000_000n }, '0.5')!.maxTip).toBe(500_000_000n);
  });
  it('refuses ceilings outside 0.2 to 2 gwei and non-numbers', () => {
    for (const s of ['0.19', '2.01', '', '-1', 'abc', '1e9', '0']) expect(withGasCeiling(p, s)).toBeUndefined();
  });
  it('sets the keeper budget within MAX_ROUTINE_CAP and MAX_ROUTINE_RATE', () => {
    const q = withKeeperBudget(p, '0.1', '0.02')!;
    expect([q.routineCap, q.routineRate]).toEqual([eth('0.1'), eth('0.02')]);
    expect(withKeeperBudget(p, '0.3', '0.001')!.routineCap).toBe(ROUTINE_CAP_MAX);
    expect(withKeeperBudget(p, '0.31', '0.01')).toBeUndefined();
    expect(withKeeperBudget(p, '0.1', '0.021')).toBeUndefined();
    expect(withKeeperBudget(p, '0', '0.01')).toBeUndefined();
    expect(withKeeperBudget(p, '0.1', '')).toBeUndefined();
  });
});

describe('new builds toggle', () => {
  const p = { ...MANAGER_PARAMS, packUnitsMask: 8n };
  const design = 17n << 24n; // 17 packs of 0.03 ETH
  it('turns builds off with a zero mask and back on with the design sizes', () => {
    const off = withBuilds(p, design, false);
    expect(off.packUnitsMask).toBe(0n);
    expect(buildsOff(off)).toBe(true);
    expect(withBuilds(off, design, true).packUnitsMask).toBe(8n);
    expect(withBuilds(off, (2n << 24n) | (1n << 40n), true).packUnitsMask).toBe((1n << 3n) | (1n << 5n));
    expect(off.gasCeiling).toBe(p.gasCeiling);
  });
  it('reports listing without replacement while builds are off, even with a raised mint fee', () => {
    const m = { exiting: false, listingPaused: false, edge: [0n, 0n, false], book: { listed: 2, idle: 0 }, balance: 0n, params: { ...p, packUnitsMask: 0n }, mintFee: p.acceptedMintFee + 1n, baseFee: 0n };
    expect(managerStatus(m as never, 1n, { missing: 0, short: 0n }).body).toMatch(/New builds are off/);
  });
});

describe('waitForSettledDraws', () => {
  it('returns once FWA has no unsettled draws', async () => {
    const seen = [3n, 1n, 0n];
    const waits: bigint[] = [];
    await waitForSettledDraws(async () => seen.shift()!, (n) => waits.push(n), { delayMs: 0 });
    expect(waits).toEqual([3n, 1n]);
  });
  it('gives up with a clear message', async () => {
    await expect(waitForSettledDraws(async () => 2n, undefined, { tries: 2, delayMs: 0 })).rejects.toThrow(/still settling draws/);
  });
});
