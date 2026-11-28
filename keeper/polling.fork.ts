// Fork check of the event-driven keeper loop: idle ticks do no upkeep simulation, a real FWA draw on a live pool gets
// its upkeep on the next tick, and the RPC calls per tick are counted through a forwarding proxy.
// Needs an anvil mainnet fork on 8545 (chain 31337) at or after the v2 factory block. The fork is snapshotted and
// reverted, so its state is unchanged afterwards. Randomness is delivered by impersonating the Chainlink coordinator
// (owner-approved fork exception). Run: npx tsx keeper/polling.fork.ts
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPublicClient, createTestClient, createWalletClient, getAddress, http, parseAbi, type Address } from 'viem';
import { fwaPoolAbi, poolBalancerAbi } from '../shared/abi';
import { selectLegacyFactories } from '../shared/legacy';
import { Keeper } from './keeper';

const NODE = 'http://127.0.0.1:8545';
const FACTORY = getAddress('0x96fd7B2e83E04Ea2e78be415e0BC82A1332e7671');
const BALANCER = getAddress('0xB9759b5777128813a0Cb94f32bCd88317Bc0b7B6');
const KEEPER = getAddress('0x8D238eF8b1C5cd19fE02D83706D655fFEA66949d');
const BUYER = getAddress('0x000000000000000000000000000000000000b0b5');
const COORDINATOR = getAddress('0xD7f86b4b8Cae7D942340FF628F82735b7a20893a');
const SERVICE = getAddress('0x7D93Bd9de5dc121992EA4A59E61B2519Fa1Ed65d');
const serviceAbi = parseAbi(['function rawFulfillRandomWords(uint256,uint256[])']);

const pub = createPublicClient({ transport: http(NODE) });
const test = createTestClient({ mode: 'anvil', transport: http(NODE) });
const wallet = createWalletClient({ transport: http(NODE) });

// Forwarding proxy: every keeper request reaches the real fork; only the method names are counted.
let calls: string[] = [];
const proxy = createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  const parsed = JSON.parse(body);
  for (const r of Array.isArray(parsed) ? parsed : [parsed]) calls.push(r.method);
  const upstream = await fetch(NODE, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  res.writeHead(upstream.status, { 'content-type': 'application/json' });
  res.end(await upstream.text());
});
await new Promise<void>((r) => proxy.listen(18611, '127.0.0.1', r));

assert.equal(await pub.getChainId(), 31337, '8545 must be the local fork');
assert.ok((await pub.getCode({ address: FACTORY }))?.length, 'fork predates the v2 factory');
const snapshot = await test.snapshot();
const ticks: { checked?: number; sweep?: boolean }[] = [];
try {
  await test.impersonateAccount({ address: KEEPER });
  const k = new Keeper({ rpcUrl: 'http://127.0.0.1:18611', factory: FACTORY, fromBlock: 26499988n, account: KEEPER,
    legacyFactories: selectLegacyFactories('community-v3,community-v2', FACTORY), maxGasPriceGwei: 50, maxLossWei: 10n ** 15n,
    stateFile: join(mkdtempSync(join(tmpdir(), 'keeper-poll-')), 'state.json'),
    log: (m, e) => { if (m === 'tick complete') ticks.push((e ?? {}) as { checked?: number; sweep?: boolean }); else if (m !== 'trace failed for this offer: using conservative execution expense budget') console.log(m, JSON.stringify(e ?? {}).slice(0, 200)); } });
  const tick = async () => { calls = []; await k.tick(); await test.mine({ blocks: 1 }); return { ...ticks.at(-1), calls: [...calls] }; };
  const count = (t: { calls: string[] }, m: string) => t.calls.filter((c) => c === m).length;

  const first = await tick(); // startup sweep checks every pool
  console.log('sweep', first.checked, first.calls.length, 'calls');
  assert.equal(first.sweep, true);
  assert.equal(first.checked, k.state.balancers.length);
  await tick(); // settles anything the sweep sent

  const idle = await tick();
  console.log('idle', idle.checked, idle.calls.length, 'calls', JSON.stringify(idle.calls));
  assert.equal(idle.checked, 0);
  assert.equal(count(idle, 'eth_estimateGas'), 0);
  assert.equal(count(idle, 'eth_getLogs'), 1);
  assert.ok(idle.calls.length <= 4, 'idle tick stays at a few calls');

  // A real draw on the live pool's FWA pool.
  const pool = await pub.readContract({ address: BALANCER, abi: poolBalancerAbi, functionName: 'pool' }) as Address;
  const before = { credit: await pub.readContract({ address: BALANCER, abi: poolBalancerAbi, functionName: 'creatorCredit' }) as bigint,
    reconciled: await pub.readContract({ address: BALANCER, abi: poolBalancerAbi, functionName: 'reconciledSequence' }) as bigint };
  await test.setBalance({ address: BUYER, value: 10n ** 18n });
  await test.impersonateAccount({ address: BUYER });
  // The randomness fee scales with the transaction gas price, so quote and buy at the same one.
  const gasPrice = (await pub.getBlock()).baseFeePerGas! * 2n + 10n ** 8n;
  const [fee, , total] = await pub.readContract({ address: pool, abi: fwaPoolAbi, functionName: 'quoteAcquisitionPrice', args: [1n], gasPrice } as never) as readonly [bigint, bigint, bigint];
  const version = await pub.readContract({ address: pool, abi: fwaPoolAbi, functionName: 'inventoryVersion' });
  const now = (await pub.getBlock()).timestamp;
  await pub.waitForTransactionReceipt({ hash: await wallet.writeContract({ account: BUYER, chain: null, address: pool, abi: fwaPoolAbi, functionName: 'acquireBatch', args: [BUYER, 1n, fee, 0n, 10_000n, version, now + 3600n], value: total, gasPrice }) });
  assert.ok(await pub.readContract({ address: pool, abi: fwaPoolAbi, functionName: 'lastIssuedSequence' }) > 0n, 'purchase issued a draw');
  const sequence = await pub.readContract({ address: pool, abi: fwaPoolAbi, functionName: 'lastIssuedSequence' });
  const id = await pub.readContract({ address: pool, abi: fwaPoolAbi, functionName: 'requestIdAtSequence', args: [sequence] });
  await test.setBalance({ address: COORDINATOR, value: 10n ** 18n });
  await test.impersonateAccount({ address: COORDINATOR });
  await pub.waitForTransactionReceipt({ hash: await wallet.writeContract({ account: COORDINATOR, chain: null, address: SERVICE, abi: serviceAbi, functionName: 'rawFulfillRandomWords', args: [id, [12345n]], gas: 5_000_000n }) });
  if (await pub.readContract({ address: pool, abi: fwaPoolAbi, functionName: 'unsettledAcquisitionCount' }) !== 0n) {
    await pub.waitForTransactionReceipt({ hash: await wallet.writeContract({ account: BUYER, chain: null, address: pool, abi: fwaPoolAbi, functionName: 'processAcquisitions', args: [1n] }) });
  }
  const proceeds = await pub.readContract({ address: pool, abi: fwaPoolAbi, functionName: 'ownerProceeds' });
  assert.ok(proceeds > 0n, 'draw left owner proceeds');

  // Upkeep re-derives the rate after collecting, so the collection uses the rate read before it.
  const rate = BigInt(await pub.readContract({ address: BALANCER, abi: poolBalancerAbi, functionName: 'creatorRevenueBps' }) as number);
  const work = await tick();
  console.log('after draw', work.checked, work.calls.length, 'calls');
  assert.equal(work.checked, 1, 'only the pool with the draw is checked');
  assert.ok(count(work, 'eth_sendTransaction') === 1, 'upkeep sent on the first tick after the draw');
  await tick(); // records the receipt

  const credit = await pub.readContract({ address: BALANCER, abi: poolBalancerAbi, functionName: 'creatorCredit' }) as bigint;
  const reconciled = await pub.readContract({ address: BALANCER, abi: poolBalancerAbi, functionName: 'reconciledSequence' }) as bigint;
  console.log('creator credit', before.credit, '->', credit, 'expected +', proceeds * rate / 10_000n, '| reconciled', before.reconciled, '->', reconciled);
  assert.equal(credit - before.credit, proceeds * rate / 10_000n);
  assert.equal(reconciled, BigInt(sequence));

  const quiet = await tick();
  console.log('idle again', quiet.checked, quiet.calls.length, 'calls');
  assert.equal(quiet.checked, 0);
  assert.equal(count(quiet, 'eth_estimateGas'), 0);
  assert.equal(Object.keys(k.errors).length, 0, JSON.stringify(k.errors));
  console.log('PASS');
} finally {
  await test.revert({ id: snapshot });
  for (const address of [KEEPER, BUYER, COORDINATOR]) await test.stopImpersonatingAccount({ address }).catch(() => {});
  proxy.close();
}
