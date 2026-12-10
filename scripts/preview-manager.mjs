#!/usr/bin/env node
// Open a real mainnet PackManager in the app as its owner, with chosen chain reads patched, and screenshot it.
//
//   npm run preview:manager -- --manager 0x4316…6084 [--tab overview|packs|settings] [--patch fwa.unsettled=3]
//                              [--patch-for 8] [--out /tmp/shot] [--url http://localhost:5199] [--wait 20]
//
// Starts `vite --mode mainnet` (app/.env.mainnet) on a free port unless --url is given. The wallet is watch-only: it
// reports the manager's owner and refuses to sign, so nothing is sent. --patch rewrites one zero-argument uint view
// (`<selector or alias>=<value>`) in every response, including inside Multicall3 aggregate3 batches, which is how the
// app reads (wagmi batch.multicall). --patch-for N clears the patches N seconds after the page shows them, so a
// screenshot is taken before and after. Prints the status line and buttons, and writes <out>-*.png.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { createPublicClient, decodeFunctionData, decodeFunctionResult, encodeAbiParameters, encodeFunctionResult, http, parseAbi, toFunctionSelector } from 'viem';
import { mainnet } from 'viem/chains';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const ALIASES = { 'fwa.unsettled': 'unsettledAcquisitionCount()' };
const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i < 0 ? dflt : args[i + 1]; };
const all = (name) => args.flatMap((a, i) => (a === `--${name}` ? [args[i + 1]] : []));
const manager = opt('manager');
if (!manager) { console.error('usage: npm run preview:manager -- --manager <address> [--tab settings] [--patch fwa.unsettled=3]'); process.exit(2); }
const tab = opt('tab', 'overview');
const out = opt('out', `/tmp/preview-${manager.slice(2, 8)}`);
const waitS = Number(opt('wait', '20'));
const patchFor = opt('patch-for');
const patches = new Map(all('patch').map((p) => {
  const [k, v] = p.split('=');
  const sig = ALIASES[k] ?? k;
  return [(sig.startsWith('0x') ? sig : toFunctionSelector(sig)).toLowerCase(), BigInt(v)];
}));

const AGG = parseAbi(['struct Call3 { address target; bool allowFailure; bytes callData; }', 'struct Result { bool success; bytes returnData; }',
  'function aggregate3(Call3[] calls) payable returns (Result[] returnData)']);
const uint = (v) => encodeAbiParameters([{ type: 'uint256' }], [v]);

const freePort = () => new Promise((res) => { const s = createServer(); s.listen(0, () => { const { port } = s.address(); s.close(() => res(port)); }); });

const pub = createPublicClient({ chain: mainnet, transport: http('https://mainnet.gateway.tenderly.co') });
const owner = await pub.readContract({ address: manager, abi: parseAbi(['function owner() view returns (address)']), functionName: 'owner' });

let url = opt('url');
let vite;
if (!url) {
  const port = await freePort();
  vite = spawn('npx', ['vite', '--config', 'app/vite.config.ts', '--mode', 'mainnet', '--port', String(port), '--strictPort'], { stdio: 'ignore' });
  url = `http://localhost:${port}`;
  for (let i = 0; i < 60; i++) { try { await fetch(url); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
}

const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const browser = await chromium.launch(proxy ? { proxy: { server: proxy, bypass: 'localhost,127.0.0.1' } } : {});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  let live = patches.size > 0;
  let patched = 0;
  // Rewrite matching calls in a JSON-RPC response: a direct eth_call, or one entry of an aggregate3 batch.
  const rewrite = (req, res) => {
    const data = req.params?.[0]?.data?.toLowerCase();
    if (!data || res.result === undefined || res.error) return res;
    const direct = patches.get(data.slice(0, 10));
    if (direct !== undefined && data.length === 10) { patched++; return { ...res, result: uint(direct) }; }
    if (!data.startsWith('0x82ad56cb')) return res;
    const [calls] = decodeFunctionData({ abi: AGG, data }).args;
    if (!calls.some((c) => patches.has(c.callData.slice(0, 10).toLowerCase()))) return res;
    const results = decodeFunctionResult({ abi: AGG, functionName: 'aggregate3', data: res.result }).map((r, i) => {
      const v = patches.get(calls[i].callData.slice(0, 10).toLowerCase());
      return v === undefined ? r : (patched++, { ...r, returnData: uint(v) });
    });
    return { ...res, result: encodeFunctionResult({ abi: AGG, functionName: 'aggregate3', result: results }) };
  };
  await page.route((u) => !u.href.startsWith(url) && /^https?:/.test(u.href), async (route) => {
    const body = route.request().postData();
    if (!live || route.request().method() !== 'POST' || !body?.includes('eth_call')) return route.continue();
    let req; try { req = JSON.parse(body); } catch { return route.continue(); }
    const res = await route.fetch();
    let json; try { json = await res.json(); } catch { return route.fulfill({ response: res }); }
    const fixed = Array.isArray(req) ? json.map((r) => rewrite(req.find((q) => q.id === r.id) ?? {}, r)) : rewrite(req, json);
    return route.fulfill({ response: res, body: JSON.stringify(fixed) });
  });
  await page.addInitScript((account) => {
    const provider = { on() { return provider; }, removeListener() { return provider; },
      request: async ({ method }) => {
        if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [account];
        if (method === 'eth_chainId') return '0x1';
        if (method === 'net_version') return '1';
        if (method === 'wallet_requestPermissions' || method === 'wallet_getPermissions') return [{ parentCapability: 'eth_accounts' }];
        throw Object.assign(new Error('watch-only preview wallet'), { code: 4200 });
      } };
    window.ethereum = provider;
    const info = { uuid: '0b1e5c7a-0000-4000-8000-000000000001', name: 'Preview Wallet', icon: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=', rdns: 'preview.watch' };
    const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider }) }));
    window.addEventListener('eip6963:requestProvider', announce); announce();
  }, owner);
  page.on('pageerror', (e) => console.log('pageerror', e.message));

  await page.goto(`${url}/main/manager`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  const connect = page.getByRole('button', { name: /connect/i }).first();
  if (await connect.isVisible().catch(() => false)) {
    await connect.click();
    await page.getByText('Preview Wallet').first().click({ timeout: 10_000 });
  }
  await page.getByText('Your manager').first().waitFor({ timeout: 60_000 });
  if (tab !== 'overview') await page.getByRole('button', { name: new RegExp(`^${tab}$`, 'i') }).first().click();
  await page.waitForTimeout(waitS * 1000);

  const report = async (tag) => {
    const text = await page.locator('body').innerText();
    const status = await page.locator('[role=status]').first().innerText().catch(() => '');
    const buttons = await page.locator('button:visible').evaluateAll((bs) => bs.map((b) => `${b.textContent.trim()}${b.disabled ? ' (disabled)' : ''}`).filter((t) => t && t.length < 60));
    await page.screenshot({ path: `${out}-${tag}.png`, fullPage: true });
    console.log(JSON.stringify({ tag, owner, patchedReads: patched, status, buttons, chars: text.length, screenshot: `${out}-${tag}.png` }, null, 1));
  };
  await report(patches.size ? 'patched' : 'live');
  if (patches.size && patchFor) {
    live = false;
    await page.waitForTimeout(Number(patchFor) * 1000);
    await report('unpatched');
  }
} finally {
  await browser.close();
  vite?.kill();
}
