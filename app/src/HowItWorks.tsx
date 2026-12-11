import { useEffect, type CSSProperties } from 'react';
import { parseEther } from 'viem';
import { BY_VALUE, DENOMS, V1_ECONOMICS, capitalOf, economics, evaluate, maxSurchargeOf, prizeLabel, reserveBreakdownAt, restockFeeAt, type Counts } from '../../shared/planner';
import { ethNeeded, playerView, presetCounts, type DesignInputs, type Style } from '../../shared/design';
import { StatusBar, useVault } from './MainPool';
import { MAIN_POOL_OPEN, MANAGER_FACTORY, MANAGER_PARAMS, VAULT } from './main-pool';
import { MAX_UNITS, MIN_UNITS } from '../../shared/manager-design';
import { navigate } from './route';

// One worked example: a 0.2 ETH NFT, 20 small Shapes, 15% markup, 0.0005 ETH mint fee and 1 gwei basefee.
const EXAMPLE: DesignInputs = {
  profitAccounting: true, creatorFeeAccounting: true, curatedBases: [parseEther('0.2')], markupBps: 1500, edgeBps: 500, mintFee: parseEther('0.0005'), restockFee: restockFeeAt(10n ** 9n),
  have: Array(16).fill(0), baseFee: 10n ** 9n, gasPrice: 1_050_000_000n, v1Preview: true,
};
const SMALL = 20;
const STYLES: { key: Style; label: string }[] = [
  { key: 'lowPrice', label: 'Low draw price' }, { key: 'balanced', label: 'Balanced' },
  { key: 'bigWins', label: 'More big wins' }, { key: 'jackpot', label: 'Jackpot' },
];
const SHADES = ['#333', '#555', '#7a7a7a', '#b5b5b5'];
const eth = (wei: bigint, d = 3) => (Number(wei) / 1e18).toFixed(d).replace(/\.?0+$/, '');
const pct = (p: number) => `${(p * 100).toFixed(p < 0.01 ? 2 : 1)}%`;
const oneIn = (p: number) => `1 in ${1 / p < 10 ? (1 / p).toFixed(1) : Math.round(1 / p).toLocaleString()}`;

/** Groups of a mix, smallest value first, with shade, chance per draw and worth against the draw price. */
function groups(counts: Counts) {
  const ev = evaluate(counts, EXAMPLE);
  const view = playerView(ev);
  const sizes = BY_VALUE.filter((i) => counts[i] > 0);
  const shade = (k: number): CSSProperties => ({ background: sizes.length > 1 && k === sizes.length - 1 ? '#fff' : SHADES[Math.min(SHADES.length - 1, k)] });
  const out = sizes.map((i, k) => {
    const t = view.tiers.find((x) => x.kind === 'shape' && x.size === i)!;
    return { key: `s${i}`, label: prizeLabel(i), n: counts[i], odds: t.odds, multiple: t.multiple, style: shade(k), nft: false };
  });
  out.push({ key: 'nft', label: 'Your NFT', n: 1, odds: view.curated, multiple: view.tiers.find((t) => t.kind === 'curated')!.multiple, style: { border: '1.5px solid #fff' }, nft: true });
  return { ev, view, list: out };
}

function Squares({ counts, size = 18 }: { counts: Counts; size?: number }) {
  const { list } = groups(counts);
  return (
    <div className="hiw-squares" style={{ gridTemplateColumns: `repeat(auto-fill, ${size}px)` }} aria-hidden="true">
      {list.flatMap((g) => Array.from({ length: g.n }, (_, j) => <span key={`${g.key}${j}`} style={{ ...g.style, width: size, height: size }} />))}
    </div>
  );
}

/** A horizontal bar split into labelled parts, each sized by its share. */
function Bar({ parts }: { parts: { label: string; share: number; style: CSSProperties; note?: string }[] }) {
  return (
    <>
      <div className="hiw-bar" role="img" aria-label={parts.map((p) => `${p.label} ${pct(p.share)}`).join(', ')}>
        {parts.map((p) => <span key={p.label} style={{ ...p.style, flexGrow: p.share }} />)}
      </div>
      <div className="legend" style={{ marginTop: 12 }}>
        {parts.map((p) => <div key={p.label}><span className="sw" style={p.style} /><span><b>{pct(p.share)}</b> {p.label}{p.note && <span className="muted"> · {p.note}</span>}</span></div>)}
      </div>
    </>
  );
}

/** Tabs between the two How it works pages; community pools and the main pool are separate products. */
function HiwTabs({ main }: { main: boolean }) {
  if (!VAULT && !MANAGER_FACTORY) return null;
  return (
    <nav className="tabs sub" aria-label="How it works">
      <button aria-current={main ? undefined : 'page'} onClick={() => navigate('/how')}>Community pools</button>
      <button aria-current={main ? 'page' : undefined} onClick={() => navigate('/how/main')}>
        Main pool{!MAIN_POOL_OPEN && <span className="tab-tag">Coming soon</span>}
      </button>
    </nav>
  );
}

export function HowItWorks({ onDesign }: { onDesign: () => void }) {
  useEffect(() => { if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView(); }, []);
  const counts = presetCounts('balanced', EXAMPLE, SMALL);
  const { ev, view, list } = groups(counts);
  const econ = economics(counts, EXAMPLE);
  const draw = Number(ev.drawPrice) / 1e18;
  const creatorShare = econ.creatorEarningsPerDraw / draw;
  const retainedShare = econ.retainedRevenuePerDraw / draw;
  const edgeShare = (draw - econ.ownerProceeds) / draw;
  const inPrizes = capitalOf(counts);
  const needed = ethNeeded(counts, EXAMPLE);
  const capital = reserveBreakdownAt(counts, EXAMPLE.have, EXAMPLE.mintFee, 0, V1_ECONOMICS, EXAMPLE.baseFee);
  const deposit = needed;
  const initialCosts = capital.inventoryCost - inPrizes + capital.listingBudget;
  const reserve = capital.workingBuffer;
  return (
    <>
    <HiwTabs main={false} />
    <main className="page hiw">
      {(VAULT || MANAGER_FACTORY) && <p className="note hiw-switch">Pools a creator designs and runs with their own prizes.</p>}
      <h1 className="title">How it works</h1>
      <p className="lead">A pool is a prize inventory on FWA. Players pay a draw price and win one prize at random. You put in ETH and, optionally, your NFTs; keepers restock prizes from the pool's operating ETH.</p>
      <p className="note" style={{ marginTop: 10 }}>Every number below comes from one example: a 0.2 ETH NFT, the Balanced style at 20 small Shapes, and a 15% markup.</p>

      <section className="hiw-sec">
        <h2 className="h3">1. One inventory, two kinds of prizes</h2>
        <p className="hiw-p"><b>Your NFTs</b>, if you add any, are the prizes you give away. <b>Shapes</b> fill the rest: each is a token holding a fixed amount of ETH (0.01 to 100), which the winner can redeem. Values between the Shape sizes, like 0.02 or 0.25 ETH, are <b>Packs</b>: one token holding a few Shapes.</p>
        <Squares counts={counts} />
        <div className="legend">
          {list.map((g) => <div key={g.key}><span className="sw" style={g.style} /><span><b>{g.n}</b> × {g.label}{g.nft ? ` (${eth(EXAMPLE.curatedBases[0])} ETH)` : ''}</span></div>)}
        </div>
      </section>

      <section className="hiw-sec">
        <h2 className="h3">2. How a draw picks a prize</h2>
        <p className="hiw-p">FWA gives each prize a chance in proportion to 1 ÷ its price: a prize priced 20 times higher comes up 20 times less often, so a prize is rare exactly when it costs many times the others.</p>
        <Bar parts={list.map((g) => ({ label: g.label, share: g.odds, style: g.style, note: `${g.multiple.toFixed(2)}× the price` }))} />
        <div className="hiw-stats">
          <div><span className="figure-s">{eth(ev.drawPrice, 4)}</span><span className="unit">ETH</span><p className="note">Draw price</p></div>
          <div><span className="figure-s">{oneIn(view.winMore)}</span><p className="note">Win more than the draw price</p></div>
          <div><span className="figure-s">{oneIn(view.curated)}</span><p className="note">Win your NFT</p></div>
        </div>
        <p className="note" style={{ marginTop: 10 }}>Players also pay FWA's randomness (VRF) fee and gas, which are set at draw time.</p>
      </section>

      <section className="hiw-sec">
        <h2 className="h3">3. Won prizes are restocked</h2>
        <p className="hiw-p">You choose a target mix. When a prize is won, upkeep replenishes it when the pool has enough operating ETH. Prizes can be replaced in stages. Your NFTs are not replaced.</p>
        <ol className="hiw-cycle">
          <li><b>A player draws</b><span>and wins, say, a 0.05 ETH Shape.</span></li>
          <li><b>Draws continue</b><span>Players draw from the current inventory while the admission gate permits purchases.</span></li>
          <li><b>Upkeep restocks</b><span>Anyone can run it; keepers do. It mints a new 0.05 ETH Shape from the pool's ETH and lists it.</span></li>
          <li><b>Back to the mix</b><span>The target is restored when funding and upkeep are available.</span></li>
        </ol>
        <p className="note">Keepers are paid from your pool's ETH for each upkeep that restocks prizes or records draws; the restocking fee in each prize's price is your income toward that pay. Gas is reimbursed up to 5 gwei. Low inventory can pause purchases. If operating ETH is insufficient, lower gas alone may not restart the pool; add ETH or reduce the target.</p>
        <div id="how-restock" style={{ marginTop: 24, scrollMarginTop: 24 }}>
          <h3 className="ctl">The restocking charge</h3>
          <p className="hiw-p">Each new Shape's price includes a restocking charge: the gas to mint and list its replacement, plus {eth(V1_ECONOMICS.restockFlat, 4)} ETH toward keeper pay. It is set from the base fee when the Shape is listed and stays in that price. Gas above {Number(V1_ECONOMICS.gasPriceCeiling) / 1e9} gwei is not charged, so the charge never exceeds {eth(maxSurchargeOf(V1_ECONOMICS), 5)} ETH a Shape. The pool receives it with each sale; keepers are paid from your pool's ETH.</p>
          <div className="kvs">
            {[0.1, 0.5, 1, 2, 5].map((g) => <div key={g} className="kv"><span className="k">Base fee {g === 5 ? '5 gwei or more' : `${g} gwei`}</span><span>{eth(restockFeeAt(BigInt(g * 1e9)), 5)} ETH a Shape</span></div>)}
          </div>
        </div>
      </section>

      <section className="hiw-sec">
        <h2 className="h3">4. Where each draw's ETH goes</h2>
        <p className="hiw-p">On average, of every draw price:</p>
        <Bar parts={[
          { label: 'is the gross creator fee', share: creatorShare, style: { background: '#fff' } },
          { label: 'stays with the bankroll', share: retainedShare, style: { background: '#b5b5b5' } },
          { label: "is FWA's fee", share: edgeShare, style: { background: '#333' } },
        ]} />
        <p className="hiw-p" style={{ marginTop: 14 }}>Running costs are priced on top of your markup. Each Shape prize's price includes its Shapes mint fee ({eth(EXAMPLE.mintFee, 4)} ETH a Shape in this example) and a restocking fee set from the gas price when the prize is listed ({eth(EXAMPLE.restockFee, 5)} ETH a Shape at 1 gwei). It is your income toward keeper pay: keepers are paid from the pool's ETH for each call that restocks or records draws, and FWA's draw price spreads the fee over all buyers. Pools with automatic creator fees reserve that allocation from settled owner proceeds. The first 10 markup points stay with the bankroll; additional markup determines the creator fee. Withdrawals retain the current restocking and maintenance reserve. A creator may top up a funding gap from reserved fees. Curated NFT acquisition costs are not included. Actual wins and costs vary. Earlier pools retain their original accounting policy.</p>
      </section>

      <section className="hiw-sec">
        <h2 className="h3">5. Your ETH</h2>
        <p className="hiw-p">At the example gas price, this target needs {eth(deposit, 6)} ETH:</p>
        <Bar parts={[
          { label: 'buys the prizes', share: Number(inPrizes) / Number(deposit), style: { background: '#b5b5b5' }, note: `${eth(inPrizes)} ETH` },
          { label: 'funds minting and initial paid listing', share: Number(initialCosts) / Number(deposit), style: { background: '#555' }, note: `${eth(initialCosts, 6)} ETH` },
          { label: 'is the maintenance buffer', share: Number(reserve) / Number(deposit), style: { border: '1.5px solid #555' }, note: `${eth(reserve, 6)} ETH` },
        ]} />
        <p className="hiw-p" style={{ marginTop: 14 }}>With keeper pay on, the operating ETH needed covers missing inventory, its paid listing budget, outstanding draw reconciliation and a maintenance buffer. With keeper pay off, only missing prizes need pool ETH; an unpaid caller pays maintenance gas. It changes with gas and the work left. Keeper pay comes from operating ETH; sales top it up. Fees inside unsold prizes are expected income, not ETH already collected. Closing frees operating ETH that's no longer needed; outstanding work still affects withdrawals. Unlisted Shapes and Packs redeem for their exact backing.</p>
      </section>

      <section className="hiw-sec">
        <h2 className="h3">6. Shape styles</h2>
        <p className="hiw-p">A Shape style decides which Shapes sit next to your NFTs. The Shape pool size slider sets how many Shape prizes there are, in the style's proportions.</p>
        <div className="hiw-styles">
          {STYLES.map((s) => {
            const c = presetCounts(s.key, EXAMPLE, SMALL);
            const g = groups(c);
            return (
              <div key={s.key}>
                <b>{s.label}</b>
                <Squares counts={c} size={12} />
                <p className="note">Draw {eth(g.ev.drawPrice, 4)} ETH · {oneIn(g.view.winMore)} win more than paid · top Shape {eth(BY_VALUE.filter((i) => c[i] > 0).map((i) => DENOMS[i]).reduce((a, b) => (b > a ? b : a), 0n))} ETH</p>
              </div>
            );
          })}
        </div>
        <button className="btn" style={{ marginTop: 24 }} onClick={onDesign}>Design a community pool</button>
      </section>

      <section className="hiw-sec">
        <h2 className="h3">Questions</h2>
        <div className="hiw-faq">
          {FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}
        </div>
      </section>
    </main>
    </>
  );
}

const FAQ: [string, string][] = [
  ['What is a Shape?', 'An NFT from the Shapes project that holds a fixed amount of ETH. Whoever owns it can redeem it for exactly that ETH at any time, or keep it.'],
  ['What is a Pack?', 'One token holding a few Shapes, used for values between the Shape sizes (0.02, 0.03, 0.2, 0.25, 2, 2.5 and 25 ETH). It redeems for the sum of its Shapes.'],
  ['Who owns the pool?', 'A contract created for you owns the FWA pool permanently; you are its pool creator. You can hand the pool creator role to another address, which has to accept.'],
  ['What happens when someone wins my NFT?', 'It goes to them. If other curated NFTs remain, purchases continue while the inventory gate permits them. If it was your last NFT, Shapes keep selling; only a pool that requires a curated NFT pauses until you add another.'],
  ['Can I lose money?', 'Mint fees and restocking charges are built into prize prices. Successful purchases generate proceeds; refunded draws do not. Keepers are paid from your operating ETH, so low volume, large wins and gas costs can consume your capital. Fees in unsold prizes are not cash. Initial mint and keeper costs remain costs even if nobody buys. Shapes and Packs retain their redeemable backing.'],
  ['How do I get my ETH and NFTs back?', 'Pools with automatic creator fees allow fee and bankroll profit withdrawals after draws settle and maintenance reserves are covered. A funding gap can be topped up from creator fees. To recover capital, close purchases, unlist the prizes (each is redeemed for its ETH), withdraw your NFTs, then withdraw the remaining ETH. Earlier pools retain their original credit rules.'],
  ['Do purchases pause after draws?', 'Purchases may continue with a partially stocked target. They pause when the inventory gate is below 70% of the target weight, or at the busy threshold. If you chose to require a curated NFT, they also pause while none is available. A Shapes mint fee above the accepted amount stops restocking, not sales of listed prizes. The actual remaining inventory sets the current draw price and odds.'],
  ['Why does my design pause after a few unsettled draws?', 'A draw stays unsettled until its random number arrives and upkeep records which prize it won. Until then the pool cannot tell which prize is gone, so it assumes each unsettled draw took a 0.01 ETH Shape, the Shape most likely to be won. It accepts a new purchase only if the prizes left would still be at least 70% of your design, so a new player gets close to the odds shown. A mix with many small Shapes absorbs several unsettled draws; a mix with few small Shapes pauses sooner. A new purchase is also refused when at least five draws are unsettled; a batch can already be in flight. Settlement can release that busy condition, but an inventory or ETH shortage may still need pool creator action.'],
  ['Can sales replenish every shortage?', 'Only while purchases remain available and players keep buying. If inventory is too low to admit purchases and no sales are waiting to be collected, add ETH, reduce the target mix, or close and recover the remaining assets. No refill time is guaranteed.'],
  ['What does the player pay on top of the draw price?', "FWA's randomness (VRF) fee and the transaction's gas. Both are set by the network at draw time."],
  ['What sets creator fees?', 'Automatic creator fees follow markup and mix. The first 10 markup points stay with the bankroll. Fees are gross creator revenue; bankroll profit is separate. Withdrawals retain restocking and maintenance reserves. Earlier pools retain their original accounting policy.'],
  ['Can I change the design later?', "Yes. Prices & mix shows the current pool next to your changes before you save. A new markup applies to Shape prizes listed after the change; prizes already listed keep their price."],
];

/** The main pool page: personal managers (live) and the shared vault (when configured). Manager figures are MANAGER_PARAMS. */
export function HowItWorksMain() {
  const { data: v } = useVault();
  const p = MANAGER_PARAMS;
  const ratio = (p.backingRatioBps / 10_000).toFixed(2);
  let n = 0;
  const sec = (title: string) => <h2 className="h3">{++n}. {title}</h2>;
  return (
    <>
    <HiwTabs main />
    {!MAIN_POOL_OPEN && <StatusBar head="Not open yet." body="The main pool is coming soon." />}
    <main className="page hiw">
      <p className="note hiw-switch">Listing Shape packs on FWA's main pool with your own ETH.</p>
      <h1 className="title">How the main pool works</h1>
      <p className="lead">A personal manager is a contract that only you control. It turns your ETH into Shape packs, lists them on FWA's main pool with ETH backing, and earns a share of every draw.{VAULT ? ' The shared vault runs the same strategy for many holders at once.' : ''}</p>

      <section className="hiw-sec">
        {sec('The pack')}
        <p className="hiw-p">A pack is one token holding Shapes, minted straight into a ShapePack from the fewest 0.1, 0.05 and 0.01 ETH Shapes: a 0.03 ETH pack is three 0.01 Shapes, a 0.06 ETH pack one 0.05 and one 0.01. It redeems for exactly the ETH inside. You choose the mix: how many packs of each size, from {eth(BigInt(MIN_UNITS) * 10n ** 16n, 2)} to {eth(BigInt(MAX_UNITS) * 10n ** 16n, 2)} ETH. Every Shape minted pays the Shapes mint fee to the Shapes creator.</p>
      </section>

      <section className="hiw-sec">
        {sec('Listing with backing')}
        <p className="hiw-p">Each pack is listed with backing of <b>{ratio}×</b> its value by default: a 0.03 ETH pack posts {eth(3n * 10n ** 16n * BigInt(p.backingRatioBps) / 10_000n, 4)} ETH. You can set 1.06× to 1.09× under Advanced. Lower backing comes up more often; below 1.06× a kept pack loses money, and above 1.09× FWA's token bid pays a buyer more than keeping.</p>
      </section>

      <section className="hiw-sec">
        {sec('Draw fees')}
        <p className="hiw-p">Every draw on the main pool pays an acquisition fee, and FWA splits it equally among all listed packs, picked or not. Fees build up at FWA. <b>Collect</b> on your manager's page moves them into the manager, where you can withdraw them. Keepers also collect them when the manager needs the ETH.</p>
        <p className="hiw-p">FWA also pays token rewards to listings. The manager claims and burns them; they are never sold or paid out.</p>
      </section>

      <section className="hiw-sec">
        {sec('When a pack is picked')}
        <p className="hiw-p">FWA picks a listing at random, in proportion to 1 ÷ its backing. The buyer chooses:</p>
        <ol className="hiw-cycle">
          <li><b>Keep</b><span>The buyer takes the pack. Its backing comes back to the manager, less FWA's fee, and a new pack is built in its place.</span></li>
          <li><b>Bid</b><span>The buyer takes FWA's ETH bid instead, paid from the backing. The pack comes back to the manager and is listed again with new backing.</span></li>
        </ol>
        <p className="note">The buyer has 1 hour to choose alone. After that the manager settles it on the next keeper pass, taking the backing and sending the pack to the buyer (or taking the pack back if it is worth more). Until it is settled the buyer can still choose.</p>
      </section>

      <section className="hiw-sec">
        {sec('Keepers')}
        <p className="hiw-p">Keepers build, list and sync your packs. Each call is paid from the manager's ETH: the gas it used, priced at no more than {Number(p.gasCeiling) / 1e9} gwei, plus {eth(p.workFee, 5)} ETH. Paid work stays within a {eth(p.routineCap, 2)} ETH budget that refills {eth(p.routineRate, 2)} ETH a day. When gas is above {Number(p.gasCeiling) / 1e9} gwei keepers wait; you can build and list yourself at any time and pay your own gas.</p>
        <p className="hiw-p">The manager keeps a <b>{eth(p.reserve, 4)} ETH</b> reserve for keeper pay. Withdraw takes the spare ETH by default; taking more leaves packs unbuilt or keepers unpaid.</p>
      </section>

      <section className="hiw-sec">
        {sec('Your controls')}
        <ul className="hiw-p">
          <li><b>Packs:</b> change the mix. New counts are built from the manager's ETH; add ETH if it is short.</li>
          <li><b>Withdraw:</b> idle ETH and collected fees, at any time. Only you can withdraw; the factory that created the manager has no access.</li>
          <li><b>Mint fee:</b> if the Shapes mint fee rises above the one you accepted, building stops until you accept the new fee.</li>
          <li><b>Send packs to your wallet:</b> unlist packs and receive them as tokens.</li>
          <li><b>Exit mode:</b> pauses listing. Withdraw everything unlists every pack and turns it into ETH; you pay the gas. The top-ranked pack pays FWA a 1% fee to leave within 12 h of taking the top spot. A pack a buyer has drawn waits for FWA to settle it. Listing stays paused until you resume it.</li>
        </ul>
      </section>

      {VAULT && (
        <section className="hiw-sec">
          {sec("The shared vault")}
          <p className="hiw-p">Holders own shares that can't be transferred. Deposits and redemptions wait for the next <b>checkpoint</b>, which runs at most once every 12 hours, in FWA's quiet window, and prices them together.</p>
          <p className="hiw-p">A deposit can be cancelled for a full refund until it is priced. A redemption locks shares; each checkpoint fills it from the vault's free ETH and the rest stays invested until filled. Filled ETH waits for you to <b>claim</b> it. {v && v.requestCharge > 0n ? `Each request pays a ${eth(v.requestCharge, 6)} ETH charge toward its checkpoint.` : 'Each request pays a charge toward its checkpoint.'}</p>
        </section>
      )}

      <section className="hiw-sec">
        {sec('Costs')}
        <p className="hiw-p">Shapes mint fees, FWA's fees on picks and bids, and keeper pay. There is no manager fee and no factory fee.</p>
      </section>

      <section className="hiw-sec">
        {sec('Risks')}
        <p className="hiw-p">Earnings depend on how many draws the main pool gets and on which packs are picked. With few packs the outcome is mostly luck: a run of picks before many fees have built up can cost more than the fees earned. FWA's owner can change fees and settings, and its conditions can pause new listings; withdrawals continue.</p>
      </section>

      <section className="hiw-sec">
        <h2 className="h3">Questions</h2>
        <div className="hiw-faq">
          {MAIN_FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}
        </div>
      </section>
    </main>
    </>
  );
}

const MAIN_FAQ: [string, string][] = [
  ['Who controls my manager?', 'Only the wallet that created it. It can withdraw ETH and packs, change settings and hand ownership to another address. The factory that created it and the keepers cannot withdraw anything; keepers can only do the routine work they are paid for.'],
  ['Where do earnings come from?', "Draw fees: every draw's acquisition fee is split equally among all listings. A kept pack also returns its backing, less FWA's fee, for a pack that cost its value plus the mint fees. A bid costs the backing but returns the pack."],
  ['Can I lose money?', 'Yes. Mint fees, FWA fees, keeper pay and bids are costs, and a manager with few packs can be picked several times before it has earned much. Packs redeem for exactly their Shapes, so the ETH inside them is not at risk from price changes.'],
  ['How do I get my ETH back?', 'Withdraw takes idle ETH at any time. Collect moves draw fees into the manager first. For the ETH in listed packs, Withdraw everything unlists them and turns them into ETH, or send the packs to your wallet under Advanced.'],
  ['What if gas is high?', 'Keepers wait until gas falls below the ceiling, and the page says so. Packs already listed keep earning. You can build and list yourself at any time and pay your own gas.'],
  ['Is the contract audited?', 'No professional audit. The contracts have been through adversarial security reviews and tests against a fork of Ethereum mainnet. Only deposit what you are comfortable with.'],
  ['What if the buyer never chooses?', 'After FWA\'s 1-hour settlement window, the manager settles it on the next keeper pass: it takes back the backing and the buyer gets the pack. If the pack is worth more than the backing, the manager takes the pack back instead and the buyer gets the ETH bid. Anyone can also settle it on FWA after the hour. The buyer can still choose until it is settled.'],
  ['Who runs the keepers?', 'Anyone. Keeper calls are open, and each paid call pays whoever made it. The creator of this site runs a fallback keeper that checks every manager about once a minute, so nothing gets stuck. The keeper code is public.'],
  ['Does keeper pay go to the site creator?', `Keeper pay goes to whoever made the call: the gas it used plus ${eth(MANAGER_PARAMS.workFee, 5)} ETH, within a ${eth(MANAGER_PARAMS.routineCap, 2)} ETH budget that refills ${eth(MANAGER_PARAMS.routineRate, 2)} ETH a day. So far the fallback keeper has made these calls. There is no manager or factory fee.`],
  ['What happens to FWA token rewards?', 'The manager claims and burns them. They are never valued, sold or paid out.'],
];
