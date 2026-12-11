import { BaseError, ContractFunctionRevertedError, decodeErrorResult, parseAbi } from 'viem';

// FWA's errors, and the manager strategy libraries' (they revert by DELEGATECALL, so they are not in the account ABI).
const FWA_ERRORS = parseAbi(['error WithdrawLocked()', 'error Amount()', 'error BadWitness()', 'error CatchUpFirst()',
  'error InsufficientBacking()', 'error InvalidBacking()', 'error InvalidJournal()', 'error InvalidListing()',
  'error MintFeeNotAccepted()', 'error NeedsPrune()', 'error Nothing()', 'error OutOfBounds()', 'error OutOfOrder()',
  'error Paused()', 'error Payment()', 'error StaleAllocation()', 'error UnlistNotAllowed()', 'error UnusedPaidInput()',
  'error WindingDown()', 'error WrongState()']);

const ERRORS: Record<string, string> = {
  CreationPaused: 'public pool creation is paused',
  NoUpkeepNeeded: 'nothing to do right now',
  WithdrawLocked: 'draws are settling on FWA; try again in a minute',
  InsufficientSurplus: 'amount exceeds claimable surplus',
  ReserveNotFunded: 'deposit the reserve first',
  InvalidConfig: 'check the markup, earnings rate and target mix; the Shapes mint fee may have risen above the one shown',
  Unauthorized: 'only the creator can do this',
  NotClosed: 'close purchases first',
  InvalidPlan: 'the mix needs at least one prize and no more than this pool allows',
  ShapesNotCurated: 'Shapes cannot be listed as curated NFTs',
  ProtectedAsset: 'this contract does not hold that NFT outside FWA (listed, pending or not owned)',
  InvalidItem: 'not available for this action (check its FWA status)',
  SettingOutOfRange: 'a value is outside its allowed range',
  StaleSettings: 'the keeper settings changed; refresh and try again',
  InvalidPolicy: 'the address does not support the keeper policy interface',
  InvalidGrace: 'the paused processing wait cannot be longer than the normal one',
  PolicyUnavailable: 'the policy could not quote payment; run maintenance yourself',
  PaymentUnavailable: 'keeper pay is unavailable; run maintenance yourself',
  MinimumPaymentNotMet: 'the offered payment is below the transaction minimum',
  KeeperBudgetExceeded: 'the pool payment allowance needs time to refill',
  MintFeeNotAccepted: 'the Shapes mint fee rose; accept the new fee on your manager first',
  ExplicitFeeAcceptanceRequired: 'the Shapes mint fee changes only through Accept on your manager',
  ConfigurationChanged: 'the manager settings changed; refresh and try again',
  Nothing: 'nothing to do right now (FWA may still be settling draws)',
  InsufficientBacking: 'not enough ETH in the manager for that',
  InvalidBacking: "FWA's terms don't allow that backing right now",
  UnlistNotAllowed: 'that pack is still earning; use exit mode or send it to your wallet',
  WindingDown: 'the manager is in exit mode',
  Paused: 'new listings are paused; resume them on your manager',
  BadBatch: 'that is more packs than your pack counts allow, or too many at once',
  UnusedPaidInput: 'some packs in that request no longer qualify; refresh and try again',
  Payment: 'that work is unpaid; send it with no minimum payment',
  WrongState: 'that pack is not in a state that allows this; refresh and try again',
  InvalidDesign: 'choose at least one pack',
  InvalidPack: 'that pack cannot be used here',
  Tracked: 'that pack is listed or held by the manager',
  OutOfBounds: 'a setting is outside its allowed range',
  StaleAllocation: 'FWA has moved since the last update; wait for the next keeper run',
  CatchUpFirst: 'the manager needs a sync first; wait for the next keeper run',
};

export function explain(e: unknown): string {
  if (e instanceof BaseError) {
    const reverted = e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    let name = reverted?.data?.errorName;
    // FWA's own errors bubble up through the Balancer but are not in its ABI.
    if (!name && reverted?.raw) {
      try {
        name = decodeErrorResult({ abi: FWA_ERRORS, data: reverted.raw }).errorName;
      } catch {} // not one of FWA's either: fall through to the short message
    }
    // Error(string) reverts carry their message as the reason.
    if (name === 'Error' && reverted?.reason) return reverted.reason;
    if (name) return ERRORS[name] ?? name;
    return e.shortMessage;
  }
  return (e as Error).message;
}
