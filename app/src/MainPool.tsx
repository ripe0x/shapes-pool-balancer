import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { TransactionStep } from './tx';
import { useAccount, usePublicClient } from 'wagmi';
import { ConnectButton } from '@rainbow-me/rainbowkit';
import { formatEther, parseEther, type Address, type Hash } from 'viem';
import { fwaV2Abi, packManagerAbi, packManagerFactoryAbi, packVaultAbi } from '../../shared/main-pool-abi';
import { chain } from './chain';
import { explain } from './errors';
import { creationNotSubmitted } from './creation';
import { createLatestRefresh } from './refresh';
import { TxLine, eth, oneIn, short, txUrl, useTx } from './App';
import { SRow } from './PoolSettings';
import { weightOf } from '../../shared/planner';
import { shapesAbi } from '../../shared/abi';
import {
  HAND_SIZES, MAX_PACKS, MAX_PER_SIZE, PACK_STYLES, addMix, backingOf, decodeMix, encodeMix, fitMix, mixText, packCount, presetMix, scaleMix, shareOf,
  sizeLabel, sizesOf, type PackMix, type PackStyle,
} from '../../shared/manager-design';
import {
  MAIN_POOL_OPEN, MANAGER_FACTORY, MANAGER_PARAMS, MIN_DEPOSIT, POSITION_VALUE, VAULT, checkCreation, clearManagerCreation,
  SHAPES, buildCalls, depositShares, findManagers, loadManagerCreation, managerStatus, packCost, packsFor, readMainPool, readManager, readVault,
  saveManagerCreation, vaultStatus, type CreationState, type Manager, type ManagerCreation, type Vault,
  collectCalls,
  packsNftAbi, designAfterSend, withGasCeiling, withKeeperBudget, buildsOff, withBuilds, waitForSettledDraws,
} from './main-pool';

export type MainTab = 'overview' | 'vault' | 'manager';
/** With only one product configured the section is that product alone; nothing to compare. */
export const mainTabFor = (t: MainTab): MainTab => (!MANAGER_FACTORY ? 'vault' : !VAULT ? 'manager' : t);
const TABS: { key: MainTab; label: string }[] = [
  { key: 'overview', label: 'Overview' }, { key: 'vault', label: 'Shared vault' }, { key: 'manager', label: 'Your manager' },
];
const etherscan = (a: string) => (chain.id === 1 ? `https://etherscan.io/address/${a}` : undefined);
const shares3 = (x: bigint | undefined) => (x === undefined ? '–' : Number(formatEther(x)).toFixed(3));
const parse = (s: string) => { try { return s.trim() ? parseEther(s.trim()) : undefined; } catch { return undefined; } };
const ago = (seconds: bigint) => {
  const s = Number(seconds);
  return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 172800 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
};
const ethText = (wei: bigint, d = 4) => Number(formatEther(wei)).toFixed(d).replace(/\.?0+$/, '') || '0';

/** A snapshot read on load, every 30 s while the tab is visible, at once when it returns, and on `refresh`. A failed
 *  refresh keeps the last snapshot and reports the error; `key` names every input the read depends on. */
function usePolled<T>(key: string | undefined, load: () => Promise<T>) {
  const [state, setState] = useState<{ key: string; value?: T; error?: string }>();
  const loader = useRef(load);
  loader.current = load;
  const queue = useRef<ReturnType<typeof createLatestRefresh<void, T>>>();
  useEffect(() => {
    if (!key) return;
    const q = createLatestRefresh<void, T>(() => loader.current(), (e) => {
      if (e.state === 'ready') setState({ key, value: e.value });
      if (e.state === 'error') setState((s) => ({ key, value: s?.key === key ? s.value : undefined, error: explain(e.error) }));
    });
    queue.current = q;
    q.request();
    const timer = setInterval(() => { if (!document.hidden) q.request(); }, 30_000);
    const onVisible = () => { if (!document.hidden) q.request(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); q.dispose(); };
  }, [key]);
  const current = state?.key === key ? state : undefined;
  return { data: current?.value, error: current?.error, refresh: () => queue.current?.request() };
}

export function useVault(me?: Address) {
  const pub = usePublicClient();
  return usePolled<Vault>(pub && VAULT ? `${pub.chain.id}:${VAULT}:${me ?? ''}` : undefined, () => readVault(pub!, VAULT!, me));
}

export function useManager(manager: Address | undefined) {
  const pub = usePublicClient();
  return usePolled<Manager>(pub && manager ? `${pub.chain.id}:${manager}` : undefined, () => readManager(pub!, manager!));
}

function useManagers(me?: Address) {
  const pub = usePublicClient();
  return usePolled(pub && me && MANAGER_FACTORY ? `${pub.chain.id}:${MANAGER_FACTORY}:${me}` : undefined, () => findManagers(pub!, MANAGER_FACTORY!, me!));
}

function Connect({ label = 'Connect wallet', className = 'btn' }: { label?: string; className?: string }) {
  return <ConnectButton.Custom>{({ openConnectModal }) => <button className={className} onClick={openConnectModal}>{label}</button>}</ConnectButton.Custom>;
}

export function StatusBar({ head, body, link }: { head: string; body: string; link?: { href?: string; label: string } }) {
  return (
    <div className="status bar" role="status">
      <span><b>{head}</b> {body}</span>
      {link?.href && <a className="actions quiet" href={link.href} target="_blank" rel="noreferrer">{link.label}</a>}
    </div>
  );
}

// ------------------------------------------------------------------ Home

export function Home({ hasPools, onNew, onList, onMain }: { hasPools: boolean; onNew: () => void; onList: () => void; onMain: (t: MainTab) => void }) {
  const { data: v } = useVault();
  return (
    <main className={`home${VAULT || MANAGER_FACTORY ? '' : ' single'}`}>
      <section>
        <span className="eyebrow">For creators</span>
        <h1 className="title">Community pools</h1>
        <p className="lead">Run your own pool on FWA. Players pay a draw price and win one prize at random: a curated NFT from your wallet, or a Shape you fund with ETH.</p>
        <div className="acts">
          <button className="btn big" onClick={onNew}>Create a community pool</button>
          {hasPools && <button className="link" onClick={onList}>Your community pools →</button>}
        </div>
      </section>
      {(VAULT || MANAGER_FACTORY) && (
        <section>
          <span className="eyebrow">For depositors</span>
          <h1 className="title">Main pool</h1>
          <p className="lead">{VAULT
            ? "Your ETH builds Shape packs and lists them on FWA's main pool. Deposit with other holders, or run your own manager."
            : "Your ETH builds Shape packs, and your own manager lists them on FWA's main pool."}</p>
          <div className="acts">
            {VAULT && <button className="btn big" onClick={() => onMain('vault')}>Deposit in the shared vault</button>}
            {MANAGER_FACTORY && (VAULT
              ? <button className="link" onClick={() => onMain('manager')}>Create a manager →</button>
              : <button className="btn big" onClick={() => onMain('manager')}>Create a manager</button>)}
          </div>
          {v && <p className="fact">Shared vault: {eth(v.book.nav, 2)} ETH, {v.book.listed} packs listed.</p>}
        </section>
      )}
    </main>
  );
}

// ------------------------------------------------------------------ Main pool section

export function MainPool({ tab, setTab }: { tab: MainTab; setTab: (t: MainTab) => void }) {
  const { address: me } = useAccount();
  const vault = useVault(me);
  const managers = useManagers(me);
  const t = mainTabFor(tab);
  return (
    <>
      {MANAGER_FACTORY && VAULT && (
        <nav className="tabs sub" aria-label="Main pool">
          {TABS.map((x) => <button key={x.key} aria-current={t === x.key ? 'page' : undefined} onClick={() => setTab(x.key)}>{x.label}</button>)}
        </nav>
      )}
      {t === 'overview' && <Compare v={vault.data} hasManager={!!managers.data?.managers.length} setTab={setTab} />}
      {t === 'vault' && (MAIN_POOL_OPEN ? <VaultPage vault={vault} me={me} />
        : <Soon title="Shared vault" lead="Deposit ETH with other holders. The vault builds Shape packs, lists them on FWA's main pool, and you own a share of everything it holds." />)}
      {t === 'manager' && (MAIN_POOL_OPEN ? <ManagerTab v={vault.data} me={me} managers={managers} />
        : <Soon title="Personal manager" lead="Your own account that runs the shared vault's strategy with only your ETH. You own it from the moment it is created; the factory keeps no control and charges no fee." />)}
    </>
  );
}

function Soon({ title, lead }: { title: string; lead: string }) {
  return (
    <>
      <StatusBar head="Coming soon." body="Not open for deposits yet." />
      <main className="page">
        <h1 className="title">{title}</h1>
        <p className="lead">{lead}</p>
        <a className="disclose" href="/how/main">How the main pool works ▾</a>
      </main>
    </>
  );
}

const COMPARE: [string, string, string][] = [
  ['Your ETH', 'Pooled with other holders. You hold shares.', 'In a contract only you can withdraw from.'],
  ['In and out', 'Priced at the next checkpoint, within 12 h.', 'Idle ETH any time. Listed packs return through exit mode.'],
];

function Compare({ v, hasManager, setTab }: { v?: Vault; hasManager: boolean; setTab: (t: MainTab) => void }) {
  const cost = v && v.edge[2] ? packCost(v.edge[1], v.deployCharge) : undefined;
  const onePack = cost === undefined ? '–' : ethText(cost + MANAGER_PARAMS.reserve, 2);
  const rows: [string, string, string][] = [
    ...COMPARE,
    ['Smallest amount', 'Any deposit above a small minimum.', `About ${onePack} ETH for one pack. 0.5 to 1 ETH spreads the outcome.`],
    ['Cost', v === undefined ? '–' : v.requestCharge > 0n ? `${ethText(v.requestCharge, 5)} ETH per deposit or redemption. No vault fee.` : 'No request charge until the next checkpoint. No vault fee.',
      'About 474,000 gas to create. No factory fee.'],
    ['Same capital, modelled', 'Earned more in every run: one reserve, more ETH at work.', 'Less, because more ETH sits idle.'],
  ];
  const head = (k: 'vault' | 'manager') => (k === 'vault'
    ? <><h2>Shared vault</h2><p>Deposit with other holders and own a share of everything the vault holds.</p>{MAIN_POOL_OPEN ? <button className="btn big" onClick={() => setTab('vault')}>Deposit ETH</button> : <button className="btn big" disabled>Coming soon</button>}</>
    : <><h2>Personal manager</h2><p>Create your own account that runs the same strategy with only your ETH.</p>{MAIN_POOL_OPEN ? <button className="btn sec big" onClick={() => setTab('manager')}>{hasManager ? 'Open your manager' : 'Create a manager'}</button> : <button className="btn sec big" disabled>Coming soon</button>}</>);
  return (
    <main className="page mp-overview">
      <div className="intro">
        <h1 className="title">FWA's main pool</h1>
        <p className="lead">Your ETH builds 0.06 ETH Shape packs and lists them on the main pool with ETH backing. When a buyer keeps a pack, the backing comes back and a new pack is built. When a buyer bids instead, the pack comes back and is listed again.</p>
        <a className="disclose" href="/how/main">How the main pool works ▾</a>
      </div>
      <div className="compare">
        <div />
        <div className="ch">{head('vault')}</div>
        <div className="ch">{head('manager')}</div>
        {rows.map(([k, a, b]) => <Row key={k} cells={[k, a, b]} />)}
      </div>
      <div className="compare-cards">
        {(['vault', 'manager'] as const).map((k, i) => (
          <div className="group" key={k}>
            <div className="group-head"><div className="ch">{head(k)}</div></div>
            <div className="group-body">{rows.map(([label, ...xs]) => <div key={label}><span className="k">{label}</span><span>{xs[i]}</span></div>)}</div>
          </div>
        ))}
      </div>
    </main>
  );
}
const Row = ({ cells: [k, a, b] }: { cells: [string, string, string] }) => <><span className="k">{k}</span><span>{a}</span><span>{b}</span></>;

// ------------------------------------------------------------------ Shared vault

function Group({ title, desc, children }: { title: string; desc?: ReactNode; children: ReactNode }) {
  return (
    <div className="group">
      <div className="group-head"><div><h2>{title}</h2>{desc && <p className="desc">{desc}</p>}</div></div>
      {children}
    </div>
  );
}

const BAR = ['#fff', '#7a7a7a', '#b5b5b5', '#333'];

function VaultPage({ vault, me }: { vault: ReturnType<typeof useVault>; me?: Address }) {
  const { data: v, error, refresh } = vault;
  const tx = useTx(refresh);
  const [mode, setMode] = useState<'deposit' | 'redeem'>('deposit');
  const [amount, setAmount] = useState('');
  const [how, setHow] = useState(false);
  const [numbers, setNumbers] = useState(false);
  if (!VAULT) return null;
  if (!v) return <p className={`txline${error ? ' bad' : ''}`}>{error ?? 'Loading the shared vault…'}</p>;
  const st = vaultStatus(v);
  const h = v.holder;
  const V = { address: VAULT, abi: packVaultAbi } as const;
  const pub = usePublicClient();
  // Holder flows carry the vault's configuration hash, so a parameter change between reading and signing reverts.
  const expected = () => pub!.readContract({ ...V, functionName: 'configurationHash' });
  const value = parse(amount);
  const busy = !!tx.busy;

  // Deposit: ETH in, shares out at the next checkpoint. Redeem: shares in, ETH to claim after it.
  const fee = v.requestCharge;
  const net = value !== undefined && value > v.requestCharge ? value - v.requestCharge : 0n;
  const building = (net * v.deployCharge) / (POSITION_VALUE + v.deployCharge);
  const disabled = !me ? undefined
    : !value ? 'Enter an amount'
    : mode === 'deposit' ? (v.depositsPaused || v.windingDown ? 'Deposits are paused'
      : value < MIN_DEPOSIT + v.requestCharge ? 'Below the minimum deposit'
      : v.lastNav + v.pendingDepositTotal + value - v.requestCharge > v.params.tvlCap ? "Above the vault's deposit limit"
      : h && value > h.wallet ? `Your wallet has ${eth(h.wallet)} ETH` : undefined)
    : h && value > h.shares ? `You have ${shares3(h.shares)} shares` : undefined;
  const label = disabled ?? (mode === 'deposit' ? `Deposit ${amount} ETH` : `Redeem ${amount} shares`);
  const submit = () => {
    if (!value) return;
    const step = mode === 'deposit'
      ? async () => tx.write({ ...V, functionName: 'deposit', args: [await expected()], value })
      : async () => tx.write({ ...V, functionName: 'requestRedeem', args: [value, await expected()], value: v.requestCharge });
    tx.send(label, [step]).then((ok) => ok && setAmount(''));
  };
  const cancel = () => tx.send('Cancel deposit', [() => tx.write({ ...V, functionName: 'cancelDeposit' })]);
  const claim = () => tx.send('Claim', [() => tx.write({ ...V, functionName: 'claim' })]);
  const parts = [['Shapes in packs', v.book.tracked], ['Backing posted on FWA', v.book.backing], ['FWA fees not yet collected', v.book.fees], ['Free cash', v.book.freeEth]] as const;

  return (
    <>
      <StatusBar {...st} link={{ href: etherscan(VAULT), label: 'Vault on Etherscan ↗' }} />
      {error && <p className="txline bad">{error}</p>}
      <main className="page cols design mp">
        <section>
          <h1 className="title">Shared vault</h1>
          <p className="lead">Deposit ETH with other holders. The vault builds Shape packs, lists them on FWA's main pool, and you own a share of everything it holds.</p>
          <button className="disclose" style={{ marginTop: 14 }} aria-expanded={how} onClick={() => setHow(!how)}>How the vault works {how ? '▴' : '▾'}</button>
          {how && (
            <ol className="how">
              <li>Deposits and redemptions wait for the next checkpoint, which runs once every 12 hours in FWA's quiet window and prices them all at once.</li>
              <li>Until its checkpoint, a deposit can be cancelled for a full refund.</li>
              <li>A redemption locks shares. Each checkpoint fills it from the vault's free ETH; the rest stays invested until it is filled. Filled ETH is yours to claim.</li>
              <li><a className="link" href="/how/main">More in How it works</a></li>
            </ol>
          )}
          <Group title="Your position" desc="Shares can't be transferred. Redeem them for ETH at a checkpoint.">
            {!me || !h ? (
              <div className="group-body connect-row"><span className="soft">Connect a wallet to see your position.</span><Connect /></div>
            ) : (
              <div className="cells2">
                <div><span className="k">Value</span><span className="v">{eth((h.shares * v.pricePerShare) / 10n ** 18n)}<span className="unit">ETH</span></span></div>
                <div><span className="k">Shares</span><span className="v">{shares3(h.shares)}</span></div>
                <div>
                  <span className="k">Waiting for the checkpoint</span>
                  {h.pendingDeposit > 0n && <><span className="v">{eth(h.pendingDeposit)}<span className="unit">ETH deposit</span></span><button className="link" disabled={busy} onClick={cancel}>Cancel deposit</button></>}
                  {h.redeeming > 0n && <span className="v">{shares3(h.redeeming)}<span className="unit">shares to redeem</span></span>}
                  {h.pendingDeposit === 0n && h.redeeming === 0n && <span className="v muted">0</span>}
                </div>
                <div>
                  <span className="k">Ready to claim</span>
                  <span className={`v${h.claimable ? '' : ' muted'}`}>{h.claimable === undefined ? '–' : h.claimable === 0n ? '0' : eth(h.claimable)}<span className="unit">ETH</span></span>
                  {!!h.claimable && <button className="link" disabled={busy} onClick={claim}>Claim {eth(h.claimable)} ETH</button>}
                </div>
              </div>
            )}
          </Group>
          <Group title="Where the vault's ETH is" desc={`${eth(v.book.nav, 2)} ETH across ${v.book.listed} listed packs. Each pack is one 0.05 and one 0.01 ETH Shape.`}>
            <div className="group-body tight">
              <div className="hiw-bar" role="img" aria-label={parts.map(([l, x]) => `${l} ${eth(x, 2)} ETH`).join(', ')}>
                {parts.map(([l, x], i) => <span key={l} style={{ flexGrow: Number(formatEther(x)), background: BAR[i] }} />)}
              </div>
              <div className="kvs">
                {parts.map(([l, x], i) => <div className="kv" key={l}><span className="sw" style={{ background: BAR[i] }} /><span className="k">{l}</span><span>{eth(x, 2)} ETH</span></div>)}
              </div>
              <p className="note">Held apart for holders, not counted above: {eth(v.pendingDepositTotal, 2)} ETH in deposits waiting for pricing, {eth(v.claims, 2)} ETH in claims.</p>
            </div>
          </Group>
        </section>

        <section className="sticky results">
          <div>
            <span className="soft" style={{ fontSize: 15 }}>One share is worth</span>
            <div className="pay"><span className="figure">{Number(formatEther(v.pricePerShare)).toFixed(4)}</span><span className="unit">ETH</span></div>
            <p className="note">{v.lastCheckpoint ? `At the last checkpoint, ${ago(v.now - v.lastCheckpoint.at)}.` : 'At the seed price. No checkpoint yet.'}</p>
          </div>
          <div className="seg" role="group" aria-label="Action">
            <button aria-pressed={mode === 'deposit'} onClick={() => { setMode('deposit'); setAmount(''); }}>Deposit</button>
            <button aria-pressed={mode === 'redeem'} onClick={() => { setMode('redeem'); setAmount(''); }}>Redeem</button>
          </div>
          <Amount label="Amount" value={amount} onChange={setAmount} unit={mode === 'deposit' ? 'ETH' : 'SHARES'}
            max={mode === 'redeem' && h ? () => setAmount(formatEther(h.shares)) : undefined} />
          <div className="kvs">
            {mode === 'deposit' ? <>
              <div className="kv"><span className="k">You get about</span><span>{shares3(value ? depositShares(value, v) : 0n)} shares</span></div>
              <div className="kv"><span className="k">Priced</span><span>Next checkpoint</span></div>
              <div className="kv"><span className="k">Request charge</span><span>{ethText(fee, 6)} ETH</span></div>
              <div className="kv"><span className="k">Building and listing charge</span><span>{ethText(building, 6)} ETH</span></div>
            </> : <>
              <div className="kv"><span className="k">You get about</span><span>{eth(value ? (value * v.pricePerShare) / 10n ** 18n : 0n)} ETH</span></div>
              <div className="kv"><span className="k">Priced</span><span>Next checkpoint</span></div>
              <div className="kv"><span className="k">Request charge</span><span>{ethText(fee, 6)} ETH</span></div>
              <div className="kv"><span className="k">Then</span><span>Claim when priced</span></div>
            </>}
          </div>
          <div className="pin">
            {!me ? <Connect className="btn lg" />
              : <button className="btn lg" disabled={busy || !!disabled} onClick={submit}>{tx.busy ? `${tx.busy}…` : label}</button>}
            <TxHelper tx={tx}>{mode === 'deposit' ? 'You can cancel until it is priced.' : 'Locked shares are filled at checkpoints.'}</TxHelper>
          </div>
          <button className="disclose" aria-expanded={numbers} onClick={() => setNumbers(!numbers)}>All numbers {numbers ? '▴' : '▾'}</button>
          {numbers && (
            <div className="kvs">
              <div className="kv"><span className="k">Total shares</span><span>{shares3(v.totalShares)}</span></div>
              <div className="kv"><span className="k">High-water mark</span><span>{Number(formatEther(v.highWaterMark)).toFixed(4)} ETH a share</span></div>
              <div className="kv"><span className="k">Free cash</span><span>{eth(v.book.freeEth, 4)} ETH</span></div>
              <div className="kv"><span className="k">Reserve</span><span>{eth(v.params.reserve, 4)} ETH</span></div>
              <div className="kv"><span className="k">Open listings</span><span>{v.book.ids.length}</span></div>
              <div className="kv"><span className="k">Allocated exposure</span><span>{eth(v.book.allocated, 4)} ETH</span></div>
              <div className="kv"><span className="k">Last checkpoint block</span><span>{v.lastCheckpoint ? v.lastCheckpoint.block.toString() : 'None yet'}</span></div>
              <div className="kv"><span className="k">Next checkpoint window</span><span>{nextWindow(v)}</span></div>
              <div className="kv"><span className="k">Keeper pay since the last checkpoint</span><span>{eth(v.keeperPaySince, 5)} ETH</span></div>
              <div className="kv"><span className="k">FWA token rewards burned, not paid out</span><span>{eth(v.tokensBurned, 2)} FWA</span></div>
            </div>
          )}
        </section>
      </main>
    </>
  );
}

/** One checkpoint per 12-hour interval: once this interval's has run, the next can run from the next interval. */
function nextWindow(v: Vault) {
  const interval = 12n * 3600n;
  const current = v.now / interval;
  if (v.lastCheckpointInterval < current) return 'This interval, in FWA\'s quiet window';
  return `From ${new Date(Number((current + 1n) * interval) * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`;
}

function Amount({ label, value, onChange, unit, max }: { label: string; value: string; onChange: (s: string) => void; unit: string; max?: () => void }) {
  return (
    <div>
      <label className="soft" style={{ fontSize: 14 }} htmlFor="mp-amount">{label}</label>
      <div className="field amt"><input id="mp-amount" className="big" inputMode="decimal" placeholder="0.00" value={value} onChange={(e) => onChange(e.target.value)} />
        <span className="u">{unit}{max && <> · <button className="link max" onClick={max}>MAX</button></>}</span></div>
    </div>
  );
}

function TxHelper({ tx, children }: { tx: ReturnType<typeof useTx>; children?: ReactNode }) {
  if (tx.busy) return <p className="note">{tx.busy}…</p>;
  if (tx.msg && !tx.msg.ok) return <p className="note error">{tx.msg.text}</p>;
  if (tx.msg) return <p className="note">{tx.msg.text}</p>;
  return children ? <p className="note">{children}</p> : null;
}

// ------------------------------------------------------------------ Personal manager

function ManagerTab({ v, me, managers }: { v?: Vault; me?: Address; managers: ReturnType<typeof useManagers> }) {
  const pub = usePublicClient();
  const [index, setIndex] = useState(0);
  const [record, setRecord] = useState<ManagerCreation | undefined>(() => loadManagerCreation());
  const [creation, setCreation] = useState<CreationState>();
  const mine = record && me && record.owner.toLowerCase() === me.toLowerCase() && record.chainId === chain.id
    && record.factory.toLowerCase() === MANAGER_FACTORY?.toLowerCase() ? record : undefined;
  const list = managers.data?.managers ?? [];
  // A saved creation is checked until the chain shows its outcome; once created, its manager opens.
  useEffect(() => {
    if (!pub || !mine || !managers.data) return;
    let live = true;
    const check = () => checkCreation(pub, mine, managers.data!.created).then((s) => {
      if (!live) return;
      setCreation(s);
      if (s.state === 'created') {
        clearManagerCreation(); setRecord(undefined);
        const at = list.findIndex((m) => m.toLowerCase() === s.manager.toLowerCase());
        if (at >= 0) setIndex(at); else managers.refresh();
      }
    }).catch(() => live && setCreation({ state: 'unknown' }));
    void check();
    const timer = setInterval(() => { managers.refresh(); }, 5_000);
    return () => { live = false; clearInterval(timer); };
  }, [pub, mine?.hash, mine?.since, managers.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const created = () => { setRecord(loadManagerCreation()); managers.refresh(); };

  if (me && !managers.data) return <p className={`txline${managers.error ? ' bad' : ''}`}>{managers.error ?? 'Looking for your managers…'}</p>;
  if (mine) return <CreationView record={mine} state={creation} onDiscard={() => { clearManagerCreation(); setRecord(undefined); setCreation(undefined); }} />;
  const selected = list[Math.min(index, list.length - 1)];
  if (!me || !selected) return <CreateManager me={me} onCreated={created} />;
  return <ManagerPage key={selected} manager={selected} v={v} me={me} count={list.length} index={list.indexOf(selected)} setIndex={setIndex} />;
}

function CreationView({ record, state, onDiscard }: { record: ManagerCreation; state?: CreationState; onDiscard: () => void }) {
  const text = !state ? 'Checking your manager creation…'
    : state.state === 'pending' ? 'Your manager is being created. This page opens it once the transaction confirms.'
    : state.state === 'failed' ? state.reason
    : state.state === 'created' ? 'Manager created.'
    : 'Creation confirmation is unavailable. Check your wallet before trying again.';
  return (
    <>
      <StatusBar head="Creating your manager." body={`${eth(BigInt(record.value), 2)} ETH from ${short(record.owner)}.`} />
      <main className="page narrow-page">
        <h1 className="title t2">Manager creation</h1>
        <p className="lead">{text}</p>
        {record.hash && <p className="note mono" style={{ marginTop: 14 }}>Transaction {record.hash}</p>}
        {state?.state === 'failed' && <button className="btn" style={{ marginTop: 20 }} onClick={onDiscard}>Back to create</button>}
      </main>
    </>
  );
}

const READING = 'Reading current costs';
const DRAFT_KEY = 'manager-draft';
/** The create form as saved: a preset (`style`) or custom proportions (`mix`, with style null), and the typed amount. */
type Draft = { style?: PackStyle | null; mix?: PackMix; amount?: string };
const loadDraft = (): Draft => { try { return (JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null') as Draft | null) ?? {}; } catch { return {}; } };
const PACK_STYLE_TILES: { key: PackStyle; label: string; hint: string }[] = [
  { key: 'small', label: 'Small packs', hint: '0.03 ETH packs. Lowest entry.' },
  { key: 'balanced', label: 'Balanced', hint: '0.03, 0.05 and 0.10 ETH packs.' },
  { key: 'large', label: 'Large packs', hint: '0.10 ETH packs. One mint fee each.' },
];

/** One pack's cost per size from PackManagerFactory.preview at the gas ceiling and the current mint fee: its Shapes,
 *  backing, mint fees, and in `total` also its build pay (opening cash less the reserve). Undefined until read.
 *  preview prices pay at min(block.basefee + maxTip, gasCeiling), and public RPCs run eth_call with basefee 0, so the
 *  live quote omits basefee and underfunds the build. With maxTip = gasCeiling it is the ceiling on every node: the
 *  most routine keeper pay can cost. preview ignores maxTip otherwise, and its config hash is not used here. */
type PackCost = { principal: bigint; backing: bigint; mint: bigint; total: bigint };
/** `liveKey` re-reads the quote when a live input outside `params` changes (the Shapes mint fee). */
function usePackCosts(sizes: number[], params: object = MANAGER_PARAMS, liveKey = '') {
  const pub = usePublicClient();
  const q = params as { backingRatioBps: number; gasCeiling: bigint; acceptedMintFee: bigint };
  const key = `${sizes.join(',')}:${q.backingRatioBps}:${q.gasCeiling}:${q.acceptedMintFee}:${liveKey}`;
  const [costs, setCosts] = useState<{ key: string; perPack: Record<number, PackCost>; error?: string }>();
  useEffect(() => {
    if (!pub || !MANAGER_FACTORY || !sizes.length) return;
    let live = true;
    Promise.all(sizes.map(async (u) => {
      const p = params as typeof MANAGER_PARAMS;
      const [, principal, backing, mint, openingCash] = await pub.readContract({ address: MANAGER_FACTORY!, abi: packManagerFactoryAbi, functionName: 'preview',
        args: [{ ...p, maxTip: p.gasCeiling, packUnitsMask: 1n << BigInt(u) }] });
      return [u, { principal, backing, mint, total: openingCash - (params as typeof MANAGER_PARAMS).reserve }] as const;
    })).then((rows) => live && setCosts({ key, perPack: Object.fromEntries(rows) }),
      (e) => live && setCosts({ key, perPack: {}, error: explain(e) }));
    return () => { live = false; };
  }, [pub, key]);
  return costs?.key === key ? costs : undefined;
}

/** The main pool's total weight and draw price, read once. */
function useMainPool() {
  const pub = usePublicClient();
  const [pool, setPool] = useState<{ totalWeight: bigint; drawPrice: bigint }>();
  useEffect(() => {
    if (!pub) return;
    let live = true;
    readMainPool(pub).then((p) => live && setPool(p), () => undefined);
    return () => { live = false; };
  }, [pub]);
  return pool;
}

/** Chance per draw that one of `mix`'s packs is picked once the mix is listed on the main pool. */
function chanceOf(mix: PackMix, pool: { totalWeight: bigint } | undefined, bps: number) {
  if (!pool) return undefined;
  const weight = (u: number) => weightOf(backingOf(u, bps));
  const sizes = sizesOf(mix);
  const total = pool.totalWeight + sizes.reduce((t, u) => t + weight(u) * BigInt(mix[u]), 0n);
  return sizes.reduce((t, u) => t + shareOf(weight(u), total) * mix[u], 0);
}

/** Exact pack counts by size. Any size can be zero. */
function HandCounts({ mix, onChange }: { mix: PackMix; onChange: (mix: PackMix) => void }) {
  const total = packCount(mix);
  const setCountAt = (u: number, n: number) => {
    const next = { ...mix, [u]: Math.max(0, Math.min(MAX_PER_SIZE, n)) };
    if (!next[u]) delete next[u];
    onChange(next);
  };
  const shown = [...new Set([...HAND_SIZES, ...sizesOf(mix)])].sort((a, b) => a - b);
  return (
    <div>
      {shown.map((u) => (
        <div className="mixrow" key={u}>
          <div className="t">{sizeLabel(u)}</div>
          <div className="stepper end">
            <button aria-label={`One fewer ${sizeLabel(u)}`} disabled={!mix[u]} onClick={() => setCountAt(u, (mix[u] ?? 0) - 1)}>−</button>
            <output aria-live="polite">{mix[u] ?? 0}</output>
            <button aria-label={`One more ${sizeLabel(u)}`} disabled={total >= MAX_PACKS || (mix[u] ?? 0) >= MAX_PER_SIZE} onClick={() => setCountAt(u, (mix[u] ?? 0) + 1)}>+</button>
          </div>
        </div>
      ))}
    </div>
  );
}

/** ETH breakdown of building `count` packs per size, as the community cost rows. */
function costParts(counts: PackMix, perPack: Record<number, PackCost>) {
  const t = { principal: 0n, backing: 0n, mint: 0n, total: 0n };
  for (const u of sizesOf(counts)) {
    const c = perPack[u], n = BigInt(counts[u]);
    if (!c) return undefined;
    t.principal += c.principal * n; t.backing += c.backing * n; t.mint += c.mint * n; t.total += c.total * n;
  }
  return t;
}

/** Creation on one screen: an ETH amount, a pack style, one transaction. The amount buys the most packs it pays for
 *  and the transaction carries exactly their cost, so nothing is left over. */
function CreateManager({ me, onCreated }: { me?: Address; onCreated: () => void }) {
  const pub = usePublicClient();
  const tx = useTx(() => undefined);
  // `exact` is a mix set by hand. Without it the mix is the most packs in `base`'s proportions the amount pays for.
  const [form, setForm] = useState<{ style?: PackStyle; base: PackMix; exact?: PackMix; amount: string }>(() => {
    const saved = loadDraft();
    const custom = saved.style === null && saved.mix && packCount(saved.mix) ? saved.mix : undefined;
    const style = custom ? undefined : saved.style ?? 'small';
    return { style, base: custom ?? PACK_STYLES[style ?? 'small'], exact: custom && !saved.amount ? custom : undefined, amount: saved.amount ?? '' };
  });
  const keep = (next: typeof form) => {
    setForm(next);
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ style: next.style ?? null, mix: next.exact ?? next.base, amount: next.exact ? '' : next.amount })); } catch { /* storage unavailable */ }
  };
  const [details, setDetails] = useState(false);
  const costs = usePackCosts(sizesOf(form.exact ?? form.base));
  const pool = useMainPool();
  const reserve = MANAGER_PARAMS.reserve;
  const costOf = (x: PackMix) => (costs && !costs.error ? costParts(x, costs.perPack)?.total : undefined);
  const budget = parse(form.amount);
  const mix = form.exact ?? (budget !== undefined && budget > reserve ? fitMix(form.base, budget - reserve, costOf) : undefined);
  const total = mix ? packCount(mix) : 0;
  const parts = mix && total && costs && !costs.error ? costParts(mix, costs.perPack) : undefined;
  const value = parts && parts.total + reserve;
  const onePack = costOf(scaleMix(form.base, 1));
  const chance = mix && total ? chanceOf(mix, pool, MANAGER_PARAMS.backingRatioBps) : undefined;
  const wallet = useBalance(me);
  const reason = !MANAGER_FACTORY ? 'Manager creation is not open yet'
    : costs?.error ? 'Current costs are unavailable'
    : !costs ? READING
    : form.exact && !total ? 'Choose at least one pack'
    : !form.exact && budget === undefined ? 'Enter an amount'
    : !mix || value === undefined ? (onePack === undefined ? READING : `One pack takes ${eth(onePack + reserve, 5)} ETH`)
    : wallet !== undefined && value > wallet ? `Your wallet has ${eth(wallet, 5)} ETH` : undefined;
  const run = async () => {
    if (!pub || !me || !mix || !value || reason || !MANAGER_FACTORY) return;
    const { design, mask } = encodeMix(mix);
    // Accept the live Shapes mint fee: a stale accepted fee would leave the new manager unable to build.
    const liveFee = await pub.readContract({ address: SHAPES, abi: shapesAbi, functionName: 'mintFee' }) as bigint;
    const params = { ...MANAGER_PARAMS, packUnitsMask: mask, acceptedMintFee: liveFee };
    const record: ManagerCreation = { chainId: chain.id, factory: MANAGER_FACTORY, owner: me, value: String(value),
      fromBlock: String(await pub.getBlockNumber()), since: Date.now() };
    const ok = await tx.send('Create manager', [['Create manager', async () => {
      const expected = await pub.readContract({ address: MANAGER_FACTORY!, abi: packManagerFactoryAbi, functionName: 'configHashFor', args: [params] });
      let hash;
      try {
        // Saved before the wallet opens, so a reload during or after signing resumes this creation.
        hash = await tx.write({ address: MANAGER_FACTORY!, abi: packManagerFactoryAbi, functionName: 'create', args: [me, params, design, expected], value },
          () => saveManagerCreation(record));
      } catch (e) {
        if (creationNotSubmitted(e)) clearManagerCreation();
        throw e;
      }
      const seen = await pub.getTransaction({ hash }).catch(() => undefined);
      try { saveManagerCreation({ ...record, hash, nonce: seen?.nonce }); } catch { /* the hashless record still resumes */ }
      return hash;
    }]]);
    if (ok) onCreated();
  };
  return (
    <main className="page mgr">
      <div>
        <span className="crumb">Main pool /</span>
        <h1 className="title t2">Create a manager</h1>
        <p className="lead">Your ETH becomes Shape packs listed on FWA's main pool. Only you can withdraw.</p>
      </div>
      {/* A mix set by hand shows what it costs; typing an amount returns to fitting packs to it. */}
      <Amount label="Amount" value={form.exact ? (value !== undefined ? formatEther(value) : '') : form.amount} unit="ETH"
        onChange={(s) => keep({ ...form, exact: undefined, amount: s })} />
      <div className="tiles three" role="group" aria-label="Pack style">
        {PACK_STYLE_TILES.map((g) => (
          <button key={g.key} aria-pressed={form.style === g.key}
            onClick={() => keep({ style: g.key, base: PACK_STYLES[g.key], exact: undefined, amount: form.exact && value !== undefined ? formatEther(value) : form.amount })}>
            <span className="t">{g.label}</span><span className="s">{g.hint}</span>
          </button>
        ))}
      </div>
      {mix && total > 0 && (
        <p className="sum"><b>{total} pack{total === 1 ? '' : 's'}</b>{sizesOf(mix).length > 1 && ` (${mixText(mix)})`}{chance ? ` · ${oneIn(chance)} draws` : ''}</p>
      )}
      <div>
        <button className="disclose" aria-expanded={details} onClick={() => setDetails(!details)}>Details {details ? '▴' : '▾'}</button>
        {details && <>
          {parts && value !== undefined && (
            <div className="cost" style={{ marginTop: 14 }}>
              <div className="sum"><span>To create the manager</span><span><b>{eth(value, 5)}</b> ETH</span></div>
              <div className="sub"><span>Pack Shapes</span><span>{eth(parts.principal, 5)}</span></div>
              <div className="sub"><span>Pack backing</span><span>{eth(parts.backing, 5)}</span></div>
              <div className="sub"><span>Shapes mint fees</span><span>{eth(parts.mint, 5)}</span></div>
              <div className="sub"><span>Keeper pay to build and list</span><span>{eth(parts.total - parts.principal - parts.backing - parts.mint, 5)}</span></div>
              <div className="sub"><span>Operating reserve</span><span>{eth(reserve, 5)}</span></div>
            </div>
          )}
          <p className="note" style={{ margin: '18px 0 6px' }}>Exact pack counts. Any size can be zero.</p>
          <HandCounts mix={mix ?? {}} onChange={(next) => keep({ style: undefined, base: packCount(next) ? next : form.base, exact: next, amount: '' })} />
        </>}
      </div>
      <div>
        {reason && reason !== 'Enter an amount' && <p className={`note${reason === READING ? '' : ' error'}`} role="status" style={{ marginBottom: 12 }}>{reason}</p>}
        {!me ? <Connect className="btn lg" label="Connect wallet to create this manager" />
          : <button className="btn lg" disabled={!!tx.busy || !!reason} onClick={run}>{tx.busy ? `${tx.busy}…` : value !== undefined ? `Create and list · ${eth(value, 5)} ETH` : 'Create and list'}</button>}
        <TxHelper tx={tx}>A keeper lists your packs within a few minutes.</TxHelper>
      </div>
    </main>
  );
}

/** The connected wallet's ETH, read once per address; undefined until read. */
function useBalance(me?: Address) {
  const pub = usePublicClient();
  const [bal, setBal] = useState<{ me: Address; wei: bigint }>();
  useEffect(() => {
    if (!pub || !me) return;
    let live = true;
    pub.getBalance({ address: me }).then((wei) => live && setBal({ me, wei }), () => undefined);
    return () => { live = false; };
  }, [pub, me]);
  return bal && bal.me === me ? bal.wei : undefined;
}

/** A live manager on one screen: what it holds, adding and withdrawing, and everything else under Advanced. */
function ManagerPage({ manager, v, me, count, index, setIndex }: { manager: Address; v?: Vault; me: Address; count: number; index: number; setIndex: (i: number) => void }) {
  const { data: m, error, refresh } = useManager(manager);
  const tx = useTx(refresh);
  const [advanced, setAdvanced] = useState(false);
  if (!m) return <p className={`txline${error ? ' bad' : ''}`}>{error ?? 'Loading your manager…'}</p>;
  const cost = v && m.edge[2] ? packCost(m.edge[1], v.deployCharge) : undefined;
  const owner = m.owner.toLowerCase() === me.toLowerCase();
  return (
    <div className="pp">
      <TxLine tx={tx} />
      {error && <p className="txline bad">{error}</p>}
      {!owner && <p className="txline">You are not the manager's owner. Changes need the owner's wallet.</p>}
      <main className="page mgr">
        <div>
          <span className="crumb">Main pool /</span>
          <h1 className="ph-name">Your manager</h1>
          <div className="ph-meta">
            <span className="mono" title={manager}>{short(manager)}</span>
            <button className="link quiet" onClick={() => navigator.clipboard?.writeText(manager)}>Copy address</button>
            {etherscan(manager) && <a href={etherscan(manager)} target="_blank" rel="noreferrer">Etherscan ↗</a>}
            {count > 1 && (
              <select className="select" value={index} aria-label="Manager" onChange={(e) => setIndex(Number(e.target.value))}>
                {Array.from({ length: count }, (_, i) => <option key={i} value={i}>Manager {i + 1} of {count}</option>)}
              </select>
            )}
          </div>
        </div>
        <ManagerCard m={m} manager={manager} me={me} owner={owner} tx={tx} cost={cost} />
        <div>
          <button className="disclose" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>Advanced {advanced ? '▴' : '▾'}</button>
          {advanced && <ManagerAdvanced m={m} manager={manager} me={me} owner={owner} tx={tx} />}
        </div>
      </main>
    </div>
  );
}

type LiveManager = NonNullable<ReturnType<typeof useManager>['data']>;
type ManagerTx = ReturnType<typeof useTx>;

/** The owner's target against what the manager holds: packs still to build and the ETH short of building them
 *  with the reserve, quoted at the manager's own parameters. `perPack` is that quote, undefined until read. */
function useTargetFunding(m: LiveManager) {
  const target = decodeMix(m.design);
  const costs = usePackCosts(sizesOf(target), m.params, String(m.mintFee));
  const perPack = costs && !costs.error ? costs.perPack : undefined;
  // With new builds off nothing is built, so nothing is missing or short.
  const toBuild: PackMix = Object.fromEntries(sizesOf(target).map((u) => [u, buildsOff(m.params) ? 0 : Math.max(0, target[u] - (m.held[u] ?? 0))]));
  const build = perPack ? costParts(toBuild, perPack)?.total : undefined;
  const needed = build === undefined ? undefined : build + m.params.reserve;
  const short = needed !== undefined && needed > m.balance ? needed - m.balance : 0n;
  return { target, perPack, missing: sizesOf(toBuild).reduce((t, u) => t + toBuild[u], 0), needed, short };
}

/** The owner's own build run: relist returned packs first (a build may not spend their booked backing), then
 *  build each size up to its count. Backings are the manager's own targets, read live (edge, relistEdgeFor), so the
 *  owner lists exactly as a keeper would. Returns undefined when nothing needs building or listing. */
function useOwnerBuild(m: LiveManager, manager: Address, tx: ManagerTx) {
  const pub = usePublicClient();
  const target = decodeMix(m.design);
  const calls = buildsOff(m.params) ? [] : buildCalls(target, m.held, MAX_BUILD_BATCH);
  const idle = m.book.idle;
  const able = !!pub && !m.exiting && !m.listingPaused && (calls.length > 0 || idle > 0);
  const unsettled = useUnsettledDraws(able ? manager : undefined);
  if (!pub || !able) return undefined;
  const B = { address: manager, abi: packManagerAbi } as const;
  const read = <T,>(functionName: string, args: unknown[] = []) => pub.readContract({ ...B, functionName: functionName as never, args: args as never }) as Promise<T>;
  const hash = () => read<`0x${string}`>('configurationHash');
  // The button is disabled while draws settle (below); a draw can still start between steps of one run, so each step
  // also waits them out rather than failing in the wallet.
  const settled = async () => {
    const fwa = await read<Address>('fwa');
    await waitForSettledDraws(() => pub.readContract({ address: fwa, abi: fwaV2Abi, functionName: 'unsettledAcquisitionCount' }) as Promise<bigint>);
  };
  const steps: [string, () => Promise<`0x${string}`>][] = [];
  if (idle > 0) steps.push([`List ${idle} returned pack${idle === 1 ? '' : 's'}`, async () => {
    await settled();
    const n = Number(await read<bigint>('idlePackCount'));
    // `list` relists from the end of the idle list.
    const ids = await Promise.all(Array.from({ length: Math.min(n, MAX_LIST_BATCH) }, (_, i) => read<bigint>('idlePackAt', [BigInt(n - 1 - i)])));
    const proposals = await Promise.all(ids.map(async (id) => {
      const [, backing, ok] = await read<readonly [bigint, bigint, boolean]>('relistEdgeFor', [id]);
      if (!ok) throw new Error("FWA's terms don't allow relisting right now.");
      return backing;
    }));
    return tx.write({ ...B, functionName: 'list', args: [proposals, 0n, await hash()] });
  }]);
  for (const c of calls) steps.push([`Build ${c.count} ${sizeLabel(c.units)}${c.count === 1 ? '' : 's'}`, async () => {
    await settled();
    const [, backing, ok] = await read<readonly [bigint, bigint, boolean]>('edge', [BigInt(c.units)]);
    if (!ok) throw new Error("FWA's terms don't allow new packs right now.");
    return tx.write({ ...B, functionName: 'build', args: [BigInt(c.units), Array<bigint>(c.count).fill(backing), 0n, await hash()] });
  }]);
  const label = calls.length ? 'Build and list now' : `List ${idle} returned pack${idle === 1 ? '' : 's'} now`;
  const settling = !!unsettled && unsettled > 0n;
  const gwei = (w: bigint) => (Number(w) / 1e9).toFixed(2);
  const note = settling
    ? `FWA doesn't take new listings while ${unsettled} draw${unsettled === 1n ? '' : 's'} wait for their random number. That usually clears within a minute; this button turns back on by itself.`
    : m.baseFee > m.params.gasCeiling
      ? `Builds and lists from your wallet now. Gas is ${gwei(m.baseFee)} gwei: you pay it, and the manager pays you back at up to its ${gwei(m.params.gasCeiling)} gwei ceiling.`
      : 'Builds and lists from your wallet now; you pay the gas and the manager pays you its keeper rate.';
  return { label: settling ? 'Waiting for FWA draws to settle' : label, run: () => tx.send(label, steps), busy: !!tx.busy, blocked: settling, note };
}

/** FWA's unsettled draw count, polled while the owner could build or list: build and list revert (Nothing) while it
 *  is above zero. Undefined until the first read, or when the read fails, so the button never waits on a dead RPC. */
function useUnsettledDraws(manager: Address | undefined) {
  const pub = usePublicClient();
  const [n, setN] = useState<{ manager: Address; count: bigint }>();
  useEffect(() => {
    if (!pub || !manager) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const fwa = await pub.readContract({ address: manager, abi: packManagerAbi, functionName: 'fwa' }) as Address;
        const count = await pub.readContract({ address: fwa, abi: fwaV2Abi, functionName: 'unsettledAcquisitionCount' }) as bigint;
        if (live) setN({ manager, count });
      } catch { if (live) setN(undefined); }
      // Poll quickly while draws settle, slowly otherwise.
      if (live) timer = setTimeout(tick, document.hidden ? 30_000 : 4_000);
    };
    void tick();
    return () => { live = false; clearTimeout(timer); };
  }, [pub, manager]);
  return n && n.manager === manager ? n.count : undefined;
}
const MAX_BUILD_BATCH = 4;  // VaultLib.MAX_BUILD_BATCH
const MAX_LIST_BATCH = 8;   // VaultLib.MAX_LIST_BATCH

/** The manager's card: value, listing progress, where the ETH is, Add and Withdraw, and whether new packs are
 *  built. A line appears above the numbers only when something needs the owner. */
function ManagerCard({ m, manager, me, owner, tx, cost }: { m: LiveManager; manager: Address; me: Address; owner: boolean; tx: ManagerTx; cost?: bigint }) {
  const pub = usePublicClient();
  const [mode, setMode] = useState<'add' | 'withdraw' | 'exit'>();
  const [amount, setAmount] = useState('');
  const f = useTargetFunding(m);
  const own = useOwnerBuild(m, manager, tx);
  const st = managerStatus(m, cost, f.needed === undefined ? undefined : { missing: f.missing, short: f.short });
  const shortBy = (st as { short?: bigint }).short ?? 0n;
  const busy = !!tx.busy;
  const M = { address: manager, abi: packManagerAbi } as const;
  const configuration = () => pub!.readContract({ ...M, functionName: 'configurationHash' });
  const total = packCount(f.target);
  const any = m.book.active.reduce((t, p) => t + shareOf(weightOf(p.backing), m.pool.totalWeight), 0);
  // ETH above what the target's unbuilt packs and the keeper reserve need; all of it while exiting.
  const spare = f.needed !== undefined && m.balance > f.needed ? m.balance - f.needed : f.needed === undefined || m.exiting ? m.balance : 0n;
  const value = parse(amount);
  // Withdraw opens prefilled with the spare, to five decimals rounded down so it never exceeds it.
  const open = (k: 'add' | 'withdraw' | 'exit') => { setAmount(k === 'withdraw' && mode !== k ? formatEther((spare / 10n ** 13n) * 10n ** 13n) : ''); setMode(mode === k ? undefined : k); };

  // Add ETH buys more packs in the target's proportions: the counts go up by what the amount pays for, then exactly
  // that cost is sent. A manager with no counts set takes a plain deposit.
  const room = MAX_PACKS - total;
  const costOf = (x: PackMix) => (f.perPack ? costParts(x, f.perPack)?.total : undefined);
  const extra = mode === 'add' && total > 0 && value !== undefined ? fitMix(f.target, value, costOf, room) : undefined;
  const extraCost = extra && costOf(extra);
  const onePack = total > 0 ? costOf(scaleMix(f.target, 1)) : undefined;
  const addReason = total === 0 ? undefined
    : room <= 0 ? `${MAX_PACKS} packs is the most`
    : !f.perPack ? READING
    : value !== undefined && !extra && onePack !== undefined ? `One more pack takes ${eth(onePack, 5)} ETH` : undefined;
  const add = async () => {
    const ok = total === 0
      ? value !== undefined && await tx.send(`Add ${amount} ETH`, [() => tx.transfer(manager, value)])
      : extra && extraCost !== undefined && await tx.send('Add ETH', [
        ['Raise pack counts', () => tx.write({ ...M, functionName: 'setDesign', args: [encodeMix(addMix(f.target, extra)).design] })],
        [`Add ${eth(extraCost, 5)} ETH`, () => tx.transfer(manager, extraCost)],
      ]);
    if (ok) setMode(undefined);
  };
  const withdraw = () => value !== undefined && tx.send('Withdraw', [() => tx.write({ ...M, functionName: 'withdraw', args: [me, value] })]).then((ok) => ok && setMode(undefined));
  const collect = () => tx.send(`Collect ${eth(m.book.fees, 5)} ETH`, collectCalls(m.book).map((ids) => () => tx.write({ ...M, functionName: 'harvest', args: [ids, 0n] })));

  // Withdraw everything walks the exit in order. Each step reads the chain when its turn comes and skips itself when
  // there is nothing left for it, so running it again continues where the last run stopped. Unlist and liquidate move
  // at most 16 packs a transaction. The crowned listing inside its 12 h window and picked packs stay until later.
  const left = m.book.listed + m.book.idle;
  const unlistRuns = Math.ceil(m.book.listed / 16), redeemRuns = Math.ceil(left / 16);
  const exitMost = (m.exiting ? 0 : 1) + unlistRuns + redeemRuns + 2;
  // An exit with nothing left in the manager: no pack, no ETH, no fees.
  const emptied = m.exiting && left + m.book.bought === 0 && m.balance === 0n && m.book.fees === 0n;
  const crownTime = m.exit.crownedUntil ? new Date(Number(m.exit.crownedUntil) * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
  const withdrawAll = () => tx.send('Withdraw everything', [
    ['Start exit', async () => (await pub!.readContract({ ...M, functionName: 'windingDown' })) ? undefined
      : tx.write({ ...M, functionName: 'setExiting', args: [true] })],
    ...Array.from({ length: unlistRuns }, (): TransactionStep => ['Unlist packs', async () => {
      const ids = (await readManager(pub!, manager)).exit.ids;
      return ids.length ? tx.write({ ...M, functionName: 'unlist', args: [ids, 0n, await configuration()] } as never) : undefined;
    }]),
    ...Array.from({ length: redeemRuns }, (): TransactionStep => ['Turn packs into ETH', async () =>
      (await pub!.readContract({ ...M, functionName: 'idlePackCount' })) > 0n
        ? tx.write({ ...M, functionName: 'liquidate', args: [16n, 0n, await configuration()] } as never) : undefined]),
    ['Collect fees', async () => {
      const book = (await readManager(pub!, manager)).book;
      return book.fees > 0n ? tx.write({ ...M, functionName: 'harvest', args: [collectCalls(book)[0], 0n] }) : undefined;
    }],
    ['Withdraw ETH', async () => {
      const all = await pub!.getBalance({ address: manager });
      return all > 0n ? tx.write({ ...M, functionName: 'withdraw', args: [me, all] }) : undefined;
    }],
  ]);

  const off = buildsOff(m.params);
  const plural = (n: number) => (n === 1 ? '' : 's');
  return (
    <>
      <div><span className="fig56">{eth(m.book.nav, 5)}</span><span className="u13">ETH</span></div>
      <div>
        <div className="pbar"><i style={{ width: `${total ? Math.min(100, Math.round((m.book.listed / total) * 100)) : 0}%` }} /></div>
        <p className="sum">
          <b>{total ? `${m.book.listed} of ${total} listed` : `${m.book.listed} listed`}</b>
          {m.book.bought > 0 && ` · ${m.book.bought} picked`}
          {m.book.idle > 0 && ` · ${m.book.idle} unlisted`}
          {any > 0 && ` · ${oneIn(any)} draws`}
          {owner && own && shortBy === 0n && <> · <button className="link" disabled={own.busy || own.blocked} title={own.note} onClick={own.run}>{own.busy ? `${tx.busy}…` : own.label}</button></>}
        </p>
        {owner && own?.blocked && <p className="note" aria-live="polite">{own.note}</p>}
      </div>
      {st.head !== 'Listing.' && (
        <div>
          <p className={shortBy > 0n ? 'warn' : 'desc'} role="status">{emptied ? <><b>Withdrawn.</b> Leave exit under Advanced to list again.</> : <><b>{st.head}</b> {st.body}</>}</p>
          {owner && !emptied && (shortBy > 0n || m.exiting || m.listingPaused || m.mintFee > m.params.acceptedMintFee) && (
            <div className="acts">
              {!m.exiting && m.listingPaused && <button className="btn" disabled={busy} onClick={() => tx.send('Resume listings', [() => tx.write({ ...M, functionName: 'setListingPaused', args: [false] })])}>Resume listing</button>}
              {shortBy > 0n && <button className="btn" disabled={busy} onClick={() => tx.send(`Add ${eth(shortBy, 5)} ETH`, [() => tx.transfer(manager, shortBy)])}>Add {eth(shortBy, 5)} ETH</button>}
              {!m.exiting && m.mintFee > m.params.acceptedMintFee && (
                <button className="btn" disabled={busy} onClick={() => tx.send('Accept mint fee', [async () => tx.write({ ...M, functionName: 'acceptMintFee', args: [m.mintFee, await configuration()] } as never)])}>Accept {eth(m.mintFee, 6)} ETH a Shape</button>
              )}
              {m.exiting && mode !== 'exit' && <button className="btn" disabled={busy} onClick={() => open('exit')}>Continue withdrawing</button>}
            </div>
          )}
        </div>
      )}
      <div className="kvs">
        <div className="kv"><span className="k">In packs</span><span>{eth(m.book.nav - m.balance - m.book.fees, 5)} ETH</span></div>
        <div className="kv"><span className="k">Free</span><span>{eth(m.balance, 5)} ETH</span></div>
        <div className="kv"><span className="k">Fees to collect</span><span>{eth(m.book.fees, 5)} ETH{owner && m.book.fees > 0n && <> · <button className="link" disabled={busy} onClick={collect}>Collect</button></>}</span></div>
      </div>
      {owner && (
        <div className="acts">
          {!m.exiting && !m.listingPaused && !off && <button className={mode === 'add' ? 'btn' : 'btn sec'} onClick={() => open('add')}>Add ETH</button>}
          <button className={mode === 'withdraw' ? 'btn' : 'btn sec'} onClick={() => open('withdraw')}>Withdraw</button>
        </div>
      )}
      {owner && mode === 'add' && (
        <div>
          <Amount label="Amount" value={amount} onChange={setAmount} unit="ETH" />
          {extra && <p className="sum"><b>{packCount(extra)} more pack{plural(packCount(extra))}</b>{sizesOf(extra).length > 1 && ` (${mixText(extra)})`}</p>}
          {addReason && <p className={`note${addReason === READING ? '' : ' error'}`} role="status">{addReason}</p>}
          <div className="acts">
            <button className="btn" disabled={busy || (total === 0 ? !value : !extra)} onClick={add}>
              {total === 0 ? `Add ${amount || '0'} ETH` : extraCost !== undefined ? `Add ${eth(extraCost, 5)} ETH` : 'Add ETH'}
            </button>
          </div>
        </div>
      )}
      {owner && mode === 'withdraw' && (
        <div>
          <div className="acts">
            <div className="field" style={{ width: 220 }}><input aria-label="Withdraw amount" className="big" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" /><span className="u">ETH</span></div>
            <button className="btn" disabled={busy || !value || value > m.balance} onClick={withdraw}>Withdraw {amount || '0'} ETH</button>
          </div>
          {value !== undefined && value > m.balance && <p className="note error" role="status">{eth(m.balance, 5)} ETH is free.</p>}
          {value !== undefined && value > spare && value <= m.balance && !m.exiting && !m.listingPaused
            && <p className="warn">More than {eth(spare, 5)} ETH leaves packs unbuilt or the keeper reserve short.</p>}
          {left + m.book.bought > 0 && <p className="foot">The rest is in packs. <button className="link inline" onClick={() => open('exit')}>Withdraw everything</button></p>}
        </div>
      )}
      {owner && mode === 'exit' && tx.sent !== 'Withdraw everything' && (
        <div className="progress">
          <h3 className="side-h">Withdraw everything</h3>
          <p className="pd">Unlists your packs, redeems them for the ETH in their Shapes and sends all ETH to your wallet. Up to {exitMost} transactions. You pay the gas. Listing stays paused.</p>
          {m.book.bought > 0 && <p className="note">{m.book.bought} picked pack{plural(m.book.bought)} return{m.book.bought === 1 ? 's' : ''} once FWA settles. Run this again then.</p>}
          {m.exit.crownedUntil > 0n && <p className="note">Your top-ranked pack can leave FWA without its 1% fee from {crownTime}. Run this again then.</p>}
          <div className="pacts">
            <button className="btn sec" onClick={() => setMode(undefined)}>Cancel</button>
            <button className="btn" disabled={busy} onClick={withdrawAll}>Confirm</button>
          </div>
        </div>
      )}
      {(tx.sent === 'Withdraw everything' || tx.sent === 'Add ETH') && tx.steps && (
        <StepsPanel tx={tx} title={tx.sent} done={tx.sent === 'Add ETH' ? 'The new packs are funded.' : 'Everything that could leave is in your wallet.'}
          onClose={() => { setMode(undefined); tx.reset(); }} />
      )}
      {owner && !m.exiting && (
        <div>
          <label className="toggle">
            <span>Build new packs</span>
            <input type="checkbox" role="switch" checked={!off} disabled={busy}
              onChange={() => tx.send(off ? 'Turn on new builds' : 'Turn off new builds', [async () => tx.write({ ...M, functionName: 'setParams', args: [withBuilds(m.params, m.design, off), await configuration()] } as never)])} />
          </label>
          <p className="note">{off ? 'A pack a buyer keeps is not replaced; its ETH stays in the manager. Returned packs still relist.'
            : 'Keepers build packs up to your counts and replace a pack a buyer keeps.'}</p>
        </div>
      )}
    </>
  );
}

/** Everything an owner rarely needs: exact pack counts, lifetime results, exit and pack moves, the numbers. */
function ManagerAdvanced({ m, manager, me, owner, tx }: { m: LiveManager; manager: Address; me: Address; owner: boolean; tx: ManagerTx }) {
  return (
    <div className="st solo">
      {owner && (
        <div className="grp">
          <h2 className="h">Pack counts</h2>
          <p className="desc">How many packs of each size the manager keeps listed. Lower counts stop new builds of that size. Packs already listed stay listed.</p>
          <EditPacks key={String(m.design)} m={m} manager={manager} tx={tx} />
        </div>
      )}
      <div className="grp">
        <h2 className="h">Results</h2>
        <p className="desc">Since the manager was created, through block {m.blockNumber.toLocaleString()}.</p>
        <div className="kvs" style={{ marginTop: 20 }}>
          <div className="kv"><span className="k">Kept by buyers, then rebuilt</span><span>{m.keeps}</span></div>
          <div className="kv"><span className="k">Bid back, then relisted</span><span>{m.bids}</span></div>
          <div className="kv"><span className="k">Draw fees earned</span><span>{eth(m.feesEarned, 5)} ETH</span></div>
          <div className="kv"><span className="k">Paid to keepers</span><span>{eth(m.keeperPay, 5)} ETH</span></div>
          <div className="kv"><span className="k">Withdrawn</span><span>{eth(m.withdrawn, 5)} ETH</span></div>
          <div className="kv"><span className="k">FWA token rewards burned, not paid out</span><span>{eth(m.tokensBurned, 2)} FWA</span></div>
        </div>
      </div>
      <ManagerSettings m={m} manager={manager} me={me} owner={owner} tx={tx} />
    </div>
  );
}

/** Exact pack counts on a live manager. Saving deposits what building the new counts needs. */
function EditPacks({ m, manager, tx }: { m: LiveManager; manager: Address; tx: ManagerTx }) {
  const pub = usePublicClient();
  const saved = decodeMix(m.design);
  const start = sizesOf(saved).length ? saved : presetMix('small', 1);
  const [draft, setDraft] = useState<PackMix>(start);
  const sizes = sizesOf(draft);
  const costs = usePackCosts(sizes, m.params, String(m.mintFee));
  const toBuild: PackMix = Object.fromEntries(sizes.map((u) => [u, Math.max(0, draft[u] - (m.held[u] ?? 0))]));
  const build = costs && !costs.error ? costParts(toBuild, costs.perPack)?.total : undefined;
  const needed = build === undefined ? undefined : build + m.params.reserve;
  const shortBy = needed !== undefined && needed > m.balance ? needed - m.balance : 0n;
  const { design, mask } = packCount(draft) ? encodeMix(draft) : { design: 0n, mask: 0n };
  const changed = design !== m.design;
  const M = { address: manager, abi: packManagerAbi } as const;
  // The design sets counts; packUnitsMask must admit exactly the chosen sizes, so it changes with them when needed.
  // With new builds off the mask stays zero and nothing is deposited: the counts apply when builds are turned on.
  const off = buildsOff(m.params);
  const maskChange = !off && mask !== m.params.packUnitsMask;
  const deposit = off ? 0n : shortBy;
  const actions = [changed && 'Save the pack counts', maskChange && 'allow the new pack sizes', changed && deposit > 0n && `deposit ${eth(deposit, 5)} ETH`].filter(Boolean) as string[];
  const save = () => {
    const steps = [() => tx.write({ ...M, functionName: 'setDesign', args: [design] })];
    if (maskChange) steps.push(async () => tx.write({ ...M, functionName: 'setParams',
      args: [{ ...m.params, packUnitsMask: mask }, await pub!.readContract({ ...M, functionName: 'configurationHash' })] } as never));
    if (deposit > 0n) steps.push(() => tx.transfer(manager, deposit));
    return tx.send('Save pack counts', steps);
  };
  const figureEth = (w: bigint | undefined) => (w === undefined ? <span className="muted">—</span> : <span>{eth(w, 5)} ETH</span>);
  return (
    <>
      <div style={{ marginTop: 20 }}><HandCounts mix={draft} onChange={setDraft} /></div>
      {costs?.error && <p className="note error" role="status">{costs.error}</p>}
      <div className="kvs" style={{ marginTop: 20 }}>
        <div className="kv"><span className="k">Needed to build these counts</span>{figureEth(needed)}</div>
        <div className="kv"><span className="k">Free in the manager</span>{figureEth(m.balance)}</div>
        {shortBy > 0n && <div className="kv"><span className="k">Deposited when you save</span>{figureEth(shortBy)}</div>}
      </div>
      <div className="acts" style={{ marginTop: 16 }}>
        <button className="btn" disabled={!!tx.busy || !changed || !packCount(draft)} onClick={save}>Save pack counts</button>
        {changed && <button className="link quiet" onClick={() => setDraft(start)}>Reset</button>}
      </div>
      {changed && <p className="note" style={{ marginTop: 10 }}>{actions.join(', ').replace(/^./, (c) => c.toUpperCase())}. Up to {actions.length} confirmation{actions.length === 1 ? '' : 's'} in your wallet.</p>}
    </>
  );
}

type TxStep = NonNullable<ManagerTx['steps']>[number];

/** Where a multi-step owner action stands: one wallet transaction per step, in order. */
function StepsPanel({ tx, title, done, onClose }: { tx: ManagerTx; title: string; done: string; onClose: () => void }) {
  const xs = tx.steps!;
  const n = xs.length;
  const failedAt = xs.findIndex((x) => x.state === 'failed');
  const failed = failedAt >= 0 ? xs[failedAt] : undefined;
  const allDone = xs.every((x) => x.state === 'done' || x.state === 'skipped');
  const at = failed ? failedAt : allDone ? n - 1 : Math.max(0, xs.findIndex((x) => x.state !== 'done' && x.state !== 'skipped'));
  const finished = xs.filter((x) => x.state === 'done' || x.state === 'skipped').length;
  const fill = (finished + (!failed && !allDone && (xs[at].state === 'wallet' || xs[at].state === 'submitted') ? 0.5 : 0)) / n;
  const link = (h?: Hash) => h && (txUrl(h) ? <a href={txUrl(h)} target="_blank" rel="noreferrer">{short(h)} ↗</a> : <span className="mono">{short(h)}</span>);
  const sub = (x: TxStep) => {
    switch (x.state) {
      case 'done': return <>Confirmed{x.hash && <> · {link(x.hash)}</>}</>;
      case 'skipped': return 'Not needed';
      case 'wallet': return 'Confirm in your wallet';
      case 'submitted': return <>Waiting for block · {link(x.hash)}</>;
      case 'failed': return x.declined ? 'Declined in your wallet' : <>{x.error ?? 'Failed'}{x.hash && <> · {link(x.hash)}</>}</>;
      default: return failed ? 'Not sent' : 'Next';
    }
  };
  const desc = allDone ? done
    : failed ? `Stopped. Steps marked confirmed went through; the rest were not sent.`
      : `${n} transactions, one after another. Confirm each in your wallet.`;
  return <div className="progress" role="status" aria-live="polite" style={{ margin: '12px 0 20px' }}>
    <div className="ph"><h3 className="side-h">{title}</h3>
      <span className={`cnt${failed ? ' error' : ''}`}>{failed ? `Stopped at step ${at + 1}` : allDone ? 'Done' : `Step ${at + 1} of ${n}`}</span></div>
    <p className="pd">{desc}</p>
    <div className={`pbar${failed ? ' bad' : allDone ? '' : ' active'}`}><i style={{ width: `${Math.round((allDone ? 1 : fill) * 100)}%` }} /></div>
    <ol className="psteps">
      {xs.map((x, k) => <li key={k} className={`ps ${x.state}`}>
        <span className="mk">{x.state === 'done' || x.state === 'skipped' ? '✓' : x.state === 'failed' ? '✕' : x.state === 'wallet' || x.state === 'submitted' ? '●' : k + 1}</span>
        <div><span className="lb">{x.label}</span><span className="sb">{sub(x)}</span></div>
      </li>)}
    </ol>
    {!tx.busy && <div className="pacts"><button className="btn sec" onClick={onClose}>Close</button></div>}
  </div>;
}


/** Exit, pack moves and the manager's numbers, as grouped rows under Advanced. */
function ManagerSettings({ m, manager, me, owner, tx }: { m: LiveManager; manager: Address; me: Address; owner: boolean; tx: ManagerTx }) {
  const [confirmExit, setConfirmExit] = useState(false);
  const busy = !!tx.busy;
  // A multi-step action's progress panel shows under its row until the next action or Close.
  const run = (name: string, steps: TransactionStep[]) => tx.send(name, steps);
  const panel = (name: string, done: string) => tx.sent === name && tx.steps
    && <StepsPanel tx={tx} title={name} done={done} onClose={tx.reset} />;
  const control = (name: string, fn: string, args: unknown[]) => tx.send(name, [() => tx.write({ address: manager, abi: packManagerAbi, functionName: fn, args } as never)]);
  const pub = usePublicClient();
  // Backing as a multiple of pack value. Below 1.06x a keep loses money; above 1.09x FWA's token bid beats keeping (A9.10).
  const [ratio, setRatio] = useState((m.params.backingRatioBps / 10_000).toFixed(2));
  const ratioBps = Math.round(Number(ratio) * 10_000);
  const ratioOk = ratio.trim() !== '' && ratioBps >= 10_600 && ratioBps <= 10_900;
  // One setParams with every other setting unchanged, bound to the configuration the manager holds now.
  const saveParams = (name: string, next: typeof m.params) => tx.send(name, [async () => tx.write({ address: manager, abi: packManagerAbi, functionName: 'setParams',
    args: [next, await pub!.readContract({ address: manager, abi: packManagerAbi, functionName: 'configurationHash' })] } as never)]);
  const saveRatio = () => saveParams('Change backing', { ...m.params, backingRatioBps: ratioBps });
  // Keepers wait while basefee + tip is above the ceiling, so a higher one keeps packs relisted through gas spikes.
  const gwei = (w: bigint) => String(Number(w) / 1e9);
  const [ceiling, setCeiling] = useState(gwei(m.params.gasCeiling));
  const ceilingNext = withGasCeiling(m.params, ceiling);
  const ceilingChanged = !!ceilingNext && (ceilingNext.gasCeiling !== m.params.gasCeiling || ceilingNext.essentialCeiling !== m.params.essentialCeiling);
  const [cap, setCap] = useState(formatEther(m.params.routineCap));
  const [rate, setRate] = useState(formatEther(m.params.routineRate));
  const budgetNext = withKeeperBudget(m.params, cap, rate);
  const budgetChanged = !!budgetNext && (budgetNext.routineCap !== m.params.routineCap || budgetNext.routineRate !== m.params.routineRate);
  // Exit work is unpaid (minPay 0) and no keeper does it: the owner sends it and pays the gas.
  const exitWork = (name: string, fn: 'unlist' | 'liquidate', first: unknown) => tx.send(name, [async () => {
    const expected = await pub!.readContract({ address: manager, abi: packManagerAbi, functionName: 'configurationHash' });
    return tx.write({ address: manager, abi: packManagerAbi, functionName: fn, args: [first, 0n, expected] } as never);
  }]);
  // Unlisting returns each pack's backing to the manager, which would build replacements from it. Sending some lowers
  // the pack counts by what leaves; sending all (or leaving no count) pauses new listings instead.
  const [sendCount, setSendCount] = useState(m.exit.ids.length);
  const n = Math.min(Math.max(1, sendCount), m.exit.ids.length);
  const sendIds = m.exit.ids.slice(0, n);
  const lowered = n < m.book.listed ? designAfterSend(m.design, m.book.positions, sendIds) : undefined;
  const pauseFirst = !m.listingPaused && lowered === undefined;
  const sendNote = m.listingPaused ? 'New listings are paused, so no replacements are built.'
    : pauseFirst ? 'Sending every pack pauses new listings first, so no replacements are built. Resume them to rebuild.'
      : 'Your pack counts go down by the packs sent, so the rest stay listed and nothing is rebuilt.';
  const importPacks = (ids: bigint[]) => run('Import packs', [
    ...(m.inWalletApproved ? [] : [['Approve packs', () => tx.write({ address: m.packs, abi: packsNftAbi, functionName: 'setApprovalForAll', args: [manager, true] })] as TransactionStep]),
    ['Import packs', async () => tx.write({ address: manager, abi: packManagerAbi, functionName: 'importPacks',
      args: [ids, await pub!.readContract({ address: manager, abi: packManagerAbi, functionName: 'configurationHash' })] } as never)],
    ...(m.inWalletApproved ? [] : [['Remove approval', () => tx.write({ address: m.packs, abi: packsNftAbi, functionName: 'setApprovalForAll', args: [manager, false] })] as TransactionStep]),
  ]);
  const importIds = m.inWallet.slice(0, 16);
  const sendPlan = [pauseFirst && 'pause new listings', lowered !== undefined && 'lower pack counts', 'unlist', 'send to your wallet'].filter(Boolean) as string[];
  const importPlan = [!m.inWalletApproved && 'approve', 'import', !m.inWalletApproved && 'remove approval'].filter(Boolean) as string[];
  const plan = (xs: string[]) => `${xs.length} transaction${xs.length === 1 ? '' : 's'}: ${xs.join(', ')}.`;
  const crownTime = m.exit.crownedUntil ? new Date(Number(m.exit.crownedUntil) * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
  const budget = (cap: bigint, rate: bigint, now: bigint) => `${eth(now, 4)} of ${eth(cap, 3)} ETH · ${eth(rate, 3)} ETH a day`;
  const group = (id: string, title: string, desc: string, rows: ReactNode) => (
    <div className="grp" id={`set-${id}`}><h2 className="h">{title}</h2><p className="desc">{desc}</p>{rows}</div>
  );
  return (
    <>
        {group('general', 'Exit and packs', 'Exit mode step by step, and moving packs between the manager and your wallet.', <>
          <SRow label="New listings" desc="Pausing stops new listings. Listed packs stay listed." value={m.listingPaused ? 'Paused' : 'On'}>
            <button className="btn sec" disabled={busy || !owner || m.exiting} onClick={() => control(m.listingPaused ? 'Resume listings' : 'Pause new listings', 'setListingPaused', [!m.listingPaused])}>{m.listingPaused ? 'Resume' : 'Pause'}</button>
          </SRow>
          <SRow label="Exit mode" desc={confirmExit ? 'Pauses listing so you can unlist every pack and turn it into ETH. Confirm to send.' : 'Pauses listing so you can unlist every pack and turn it into ETH. You pay the gas. Leaving exit mode resumes listing.'} value={m.exiting ? 'On' : 'Off'}>
            {m.exiting
              ? <button className="btn sec" disabled={busy || !owner} onClick={() => run('Leave exit mode', [
                  ['Leave exit mode', () => tx.write({ address: manager, abi: packManagerAbi, functionName: 'setExiting', args: [false] })],
                  ['Resume listings', () => tx.write({ address: manager, abi: packManagerAbi, functionName: 'setListingPaused', args: [false] })],
                ])}>{tx.sent === 'Leave exit mode' && busy ? `${tx.busy}…` : 'Leave exit and resume'}</button>
              : confirmExit
                ? <><button className="link quiet" onClick={() => setConfirmExit(false)}>Cancel</button><button className="btn sec" disabled={busy} onClick={() => { setConfirmExit(false); control('Start exit', 'setExiting', [true]); }}>Confirm exit</button></>
                : <button className="btn sec" disabled={busy || !owner} onClick={() => setConfirmExit(true)}>Start exit</button>}
          </SRow>
          {panel('Leave exit mode', 'Exit mode is off and listings are on again.')}
          {m.exiting && <>
            <SRow label="Listed packs" desc={m.exit.crownedUntil ? `Your top-ranked pack can leave FWA without its 1% fee from ${crownTime}.` : `Takes up to 16 packs off FWA per transaction.`} value={String(m.book.listed)}>
              <button className="btn sec" disabled={busy || !owner || m.exit.ids.length === 0} onClick={() => exitWork('Unlist packs', 'unlist', m.exit.ids)}>Unlist {m.exit.ids.length || ''} pack{m.exit.ids.length === 1 ? '' : 's'}</button>
            </SRow>
            {m.book.bought > 0 && <SRow label="Picked packs" desc="Come back once FWA settles them." value={String(m.book.bought)} />}
            <SRow label="Turn packs into ETH" desc="Redeems unlisted packs for their Shapes' backing. Up to 16 per transaction." value={String(m.book.idle)}>
              <button className="btn sec" disabled={busy || !owner || m.book.idle === 0} onClick={() => exitWork('Turn packs into ETH', 'liquidate', 16n)}>Turn into ETH</button>
            </SRow>
          </>}
          {!m.exiting && m.exit.ids.length > 0 && <SRow label="Send listed packs to your wallet" desc={m.exit.crownedUntil ? `Takes up to 16 packs off FWA and sends them to you, without exit mode. Your top-ranked pack can leave without FWA's 1% fee from ${crownTime}. ${sendNote}` : `Takes up to 16 packs off FWA and sends them to you, without exit mode. You pay the gas. ${sendNote}`} value={String(m.book.listed)} meta={plan(sendPlan)}>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
            {m.exit.ids.length > 1 && <div className="field" style={{ width: 130 }}><input aria-label="Packs to send" type="number" min={1} max={m.exit.ids.length} step={1} value={n} onChange={(e) => setSendCount(Number(e.target.value))} /><span className="u">of {m.exit.ids.length}</span></div>}
            <button className="btn sec" disabled={busy || !owner} onClick={() => run('Send packs to your wallet', [
              ...(pauseFirst ? [['Pause new listings', () => tx.write({ address: manager, abi: packManagerAbi, functionName: 'setListingPaused', args: [true] })] as TransactionStep] : []),
              ...(lowered !== undefined ? [['Lower pack counts', () => tx.write({ address: manager, abi: packManagerAbi, functionName: 'setDesign', args: [lowered] })] as TransactionStep] : []),
              ['Unlist packs', () => tx.write({ address: manager, abi: packManagerAbi, functionName: 'unlistForWithdrawal', args: [sendIds] })],
              ['Send packs', () => tx.write({ address: manager, abi: packManagerAbi, functionName: 'withdrawPacks', args: [me, BigInt(n)] })],
            ])}>{tx.sent === 'Send packs to your wallet' && busy ? 'Sending…' : `Send ${n} pack${n === 1 ? '' : 's'}`}</button>
            </div>
          </SRow>}
          {panel('Send packs to your wallet', 'The packs are in your wallet.')}
          <SRow label="Idle packs" desc="Takes unlisted packs to your wallet." value={String(m.book.idle)}>
            <button className="btn sec" disabled={busy || !owner || m.book.idle === 0} onClick={() => control('Withdraw packs', 'withdrawPacks', [me, BigInt(m.book.idle)])}>Withdraw packs</button>
          </SRow>
          {m.inWallet.length > 0 && <SRow label="Packs in your wallet" desc={`Moves packs from your wallet back into the manager, up to 16 per transaction. ${m.listingPaused || m.exiting ? 'They are listed once new listings resume.' : 'Keepers list them again.'}`} value={String(m.inWallet.length)} meta={plan(importPlan)}>
            <button className="btn sec" disabled={busy || !owner} onClick={() => importPacks(importIds)}>{tx.sent === 'Import packs' && busy ? 'Importing…' : `Import ${importIds.length} pack${importIds.length === 1 ? '' : 's'}`}</button>
          </SRow>}
          {panel('Import packs', 'The packs are back in the manager.')}
        </>)}
        {group('numbers', 'Numbers', 'The settings the manager was created with.', <>
          <SRow label="Backing" desc="Keepers list each pack at this multiple of its value. New listings use it; listed packs keep theirs." value={`${(m.params.backingRatioBps / 10_000).toFixed(4)}× pack value`}
            meta="Between 1.06× and 1.09×.">
            {owner && <div className="row" style={{ justifyContent: 'flex-end' }}>
              <div className="field" style={{ width: 120 }}><input aria-label="Backing, multiple of pack value" type="number" min="1.06" max="1.09" step="0.01" value={ratio} onChange={(e) => setRatio(e.target.value)} /><span className="u">×</span></div>
              <button className="btn sec" disabled={busy || !ratioOk || ratioBps === m.params.backingRatioBps} onClick={saveRatio}>{tx.busy?.startsWith('Change backing') ? 'Sending…' : 'Apply'}</button>
            </div>}
          </SRow>
          <SRow label="Operating reserve" value={`${eth(m.params.reserve, 5)} ETH`} />
          <SRow label="Pack sizes allowed" value={buildsOff(m.params) ? 'None while new builds are off' : `${Array.from({ length: 31 }, (_, u) => u).filter((u) => (m.params.packUnitsMask >> BigInt(u)) & 1n).map((u) => (u / 100).toFixed(2)).join(', ')} ETH`} />
          <SRow label="Keeper budget" desc="Most the manager pays keepers. Refills daily. A higher gas ceiling spends it faster while gas is high." value={budget(m.params.routineCap, m.params.routineRate, m.budget)}
            meta="Up to 0.3 ETH, refilling up to 0.02 ETH a day. Raising it adds no ETH now: the budget refills at the daily rate.">
            {owner && <div className="row" style={{ justifyContent: 'flex-end' }}>
              <div className="field" style={{ width: 120 }}><input aria-label="Keeper budget, ETH" type="number" min="0.001" max="0.3" step="0.005" value={cap} onChange={(e) => setCap(e.target.value)} /><span className="u">ETH</span></div>
              <div className="field" style={{ width: 150 }}><input aria-label="Keeper budget refill, ETH a day" type="number" min="0.001" max="0.02" step="0.001" value={rate} onChange={(e) => setRate(e.target.value)} /><span className="u">ETH/day</span></div>
              <button className="btn sec" disabled={busy || !budgetChanged} onClick={() => saveParams('Change keeper budget', budgetNext!)}>{tx.busy?.startsWith('Change keeper budget') ? 'Sending…' : 'Apply'}</button>
            </div>}
          </SRow>
          <SRow label="Gas ceiling" desc="Keepers are paid at most this gas price. Above it, routine work waits: returned packs are not relisted until gas falls. A higher ceiling keeps them listed through spikes; you pay more only while gas is that high." value={`${(Number(m.params.gasCeiling) / 1e9).toFixed(2)} gwei`}
            meta="Between 0.2 and 2 gwei.">
            {owner && <div className="row" style={{ justifyContent: 'flex-end' }}>
              <div className="field" style={{ width: 120 }}><input aria-label="Gas ceiling, gwei" type="number" min="0.2" max="2" step="0.1" value={ceiling} onChange={(e) => setCeiling(e.target.value)} /><span className="u">gwei</span></div>
              <button className="btn sec" disabled={busy || !ceilingChanged} onClick={() => saveParams('Change gas ceiling', ceilingNext!)}>{tx.busy?.startsWith('Change gas ceiling') ? 'Sending…' : 'Apply'}</button>
            </div>}
          </SRow>
          <SRow label="Minimum edge" desc="New packs are listed only while FWA's terms give at least this margin on a pick." value={`${(m.params.minEdgeBps / 100).toFixed(2)}%`} />
          <SRow label="Shapes mint fee" desc={m.mintFee > m.params.acceptedMintFee ? `Shapes raised its fee above the ${eth(m.params.acceptedMintFee, 6)} ETH this manager accepted. New packs are not built until you accept it.` : `This manager accepts up to ${eth(m.params.acceptedMintFee, 6)} ETH a Shape.`} value={`${eth(m.mintFee, 6)} ETH a Shape`}>
            {owner && m.mintFee > m.params.acceptedMintFee && <button className="btn sec" disabled={busy} onClick={() => tx.send('Accept mint fee', [async () => tx.write({ address: manager, abi: packManagerAbi, functionName: 'acceptMintFee',
              args: [m.mintFee, await pub!.readContract({ address: manager, abi: packManagerAbi, functionName: 'configurationHash' })] } as never)])}>{tx.busy?.startsWith('Accept mint fee') ? 'Sending…' : `Accept ${eth(m.mintFee, 6)} ETH`}</button>}
          </SRow>
        </>)}
    </>
  );
}
