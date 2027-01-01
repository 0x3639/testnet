import { CheckCircle2, Clock3, Droplets, ExternalLink } from "lucide-react";
import { FormEvent, useState } from "react";
import type { FaucetClaimResult, FaucetStatus } from "../../shared/types";
import { api, ApiError } from "../shared/api";
import { formatCoins } from "../shared/format";
import { AddressValue, Button } from "../shared/ui";
import { EXPLORER_URL } from "./ChainActivityDashboard";
import { describeAmounts, describeClaim } from "./faucetText";

function TxLink({ label, hash }: { label: string; hash?: string }) {
  if (!hash) return null;
  return (
    <a className="faucetTxLink mono" href={`${EXPLORER_URL}/transaction/${hash}`} target="_blank" rel="noreferrer">
      {label} {hash.slice(0, 10)}...{hash.slice(-6)}
      <ExternalLink size={13} />
    </a>
  );
}

export function FaucetPanel({
  status,
  onClaimed
}: {
  status: Extract<FaucetStatus, { enabled: true }>;
  onClaimed: (result: FaucetClaimResult) => void;
}) {
  const [address, setAddress] = useState("");
  const [claiming, setClaiming] = useState(false);
  const [result, setResult] = useState<FaucetClaimResult | null>(null);
  const [error, setError] = useState("");

  async function claim(event: FormEvent) {
    event.preventDefault();
    setClaiming(true);
    setResult(null);
    setError("");
    try {
      const claimed = await api<FaucetClaimResult>("/api/faucet/claim", {
        method: "POST",
        body: JSON.stringify({ address: address.trim() })
      });
      setResult(claimed);
      onClaimed(claimed);
    } catch (err) {
      setError(
        err instanceof ApiError && err.explained
          ? err.message
          : "The faucet did not answer. Your claim may still have gone through, so check your balance before trying again."
      );
    } finally {
      setClaiming(false);
    }
  }

  const unavailableReason = !status.online
    ? "The faucet cannot reach the network right now."
    : !status.available
      ? "The faucet is low on funds. Please check back later."
      : "";
  const looksOff = address.trim().length > 0 && !address.trim().toLowerCase().startsWith("z1");

  return (
    <section className="faucetSection" id="faucet">
      <div className="statsHeader">
        <span className={`liveDot${status.available ? " on" : ""}`} aria-hidden="true" />
        <span className="ledger">Faucet</span>
      </div>
      <div className="faucetGrid">
        <form className="panel faucetForm" onSubmit={claim}>
          <h2>Get testnet {[status.drip.znn !== "0" && "ZNN", status.drip.qsr !== "0" && "QSR"].filter(Boolean).join(" & ")}</h2>
          <p className="mutedText">
            Each address can claim <strong>{describeAmounts(status.drip)}</strong> once every {status.cooldownHours} hours. Testnet
            tokens have no value.
          </p>
          <label>
            <span>Your testnet address</span>
            <input
              className="mono"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder="z1q..."
              autoComplete="off"
              spellCheck={false}
            />
            {looksOff ? <small>Zenon addresses start with "z1".</small> : null}
          </label>
          <Button type="submit" icon={<Droplets size={18} />} disabled={claiming || !address.trim() || Boolean(unavailableReason)}>
            {claiming ? "Sending" : "Claim"}
          </Button>
          {unavailableReason ? <div className="alert">{unavailableReason}</div> : null}
          {error ? (
            <div className="alert" role="alert">
              {error}
            </div>
          ) : null}
          {result ? (
            <div className="faucetResult" role="status">
              <span className={`faucetOutcome ${result.status === "sent" ? "ok" : "warn"}`}>
                {result.status === "unconfirmed" ? <Clock3 size={16} /> : <CheckCircle2 size={16} />}
                {describeClaim(result)}
              </span>
              <TxLink label="ZNN" hash={result.txHashes.znn} />
              <TxLink label="QSR" hash={result.txHashes.qsr} />
            </div>
          ) : null}
        </form>
        <div className="panel faucetMeta">
          <div className="field">
            <span className="ledger">Faucet address</span>
            <AddressValue value={status.address} />
          </div>
          <div className="field">
            <span className="ledger">Balance</span>
            <span className="mono">{status.online ? `${formatCoins(status.balances.znn)} ZNN` : "—"}</span>
            <span className="mono">{status.online ? `${formatCoins(status.balances.qsr)} QSR` : "—"}</span>
          </div>
          <small className="mutedText">Send unused testnet funds back to the faucet address to keep it topped up.</small>
        </div>
      </div>
    </section>
  );
}
