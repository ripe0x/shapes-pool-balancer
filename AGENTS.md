# shapes-pool-balancer: agent notes

## See an app change on mainnet
- `npm run dev:mainnet` serves the dashboard against mainnet with the production addresses (`app/.env.mainnet`;
  public values, the same as the Netlify site). `.env.example` is for a local anvil fork only.
- `npm run preview:manager -- --manager <address> [--tab overview|packs|settings] [--patch <view>=<value>] [--patch-for <s>]`
  opens a real PackManager as its owner with a watch-only wallet (it cannot sign), screenshots it, and prints the
  status line and buttons. `--patch` rewrites a zero-argument uint/bool view in every RPC response, including inside
  the Multicall3 batches the app reads through (`fwa.unsettled=3`, `listingPaused()=1`); `--patch-for` lifts the
  patches after that many seconds and screenshots again. Use it instead of waiting for live chain events.
- Wallet-driven checks use fresh watch-only wallets like this one; never a dev key.

## Checks
`npm run typecheck`, `npx vitest run app/src`, `npm run build:app`. Live site: pools.shapes.ripe.wtf (Netlify, deploys main).
