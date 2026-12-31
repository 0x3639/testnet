import type { FaucetAmounts, FaucetClaimResult } from "../../shared/types";
import { formatCoins } from "../shared/format";

/** Names the non-zero amounts, for example "10 ZNN + 100 QSR". */
export function describeAmounts(amounts: FaucetAmounts): string {
  return [
    BigInt(amounts.znn) > 0n ? `${formatCoins(amounts.znn)} ZNN` : "",
    BigInt(amounts.qsr) > 0n ? `${formatCoins(amounts.qsr)} QSR` : ""
  ]
    .filter(Boolean)
    .join(" + ");
}

export function describeClaim(result: FaucetClaimResult): string {
  const sent = describeAmounts(result.amounts);
  if (result.status === "sent") return `Sent ${sent}`;
  if (result.status === "partial") {
    return `Sent ${sent}. The faucet could not send ${result.txHashes.znn ? "QSR" : "ZNN"} this time.`;
  }
  return `${sent ? `Sent ${sent}. ` : ""}The network has not confirmed ${sent ? "the other" : "this"} transfer yet. Check the explorer in a few minutes.`;
}
