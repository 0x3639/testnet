import { CheckCircle2, Droplets, ExternalLink } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import type { FaucetClaimResult, FaucetStatus } from "../../shared/types";
import { api } from "../shared/api";
import { formatCoins } from "../shared/format";
import { AddressValue, Button } from "../shared/ui";
import { EXPLORER_URL } from "./ChainActivityDashboard";

function TxLink({ label, hash }: { label: string; hash?: string }) {
  if (!hash) return null;
  return (
    <a className="faucetTxLink mono" href={`${EXPLORER_URL}/transaction/${hash}`} target="_blank" rel="noreferrer">
      {label} {hash.slice(0, 10)}...{hash.slice(-6)}
      <ExternalLink size={13} />
    </a>
  );
}

export function FaucetPanel() {
  const [status, setStatus] = useState<FaucetStatus | null>(null);
  const [address, setAddress] = useState("");
  const [claiming, setClaiming] = useState(false);
  const [result, setResult] = useState<FaucetClaimResult | null>(null);
  const [error, setError] = useState("");

  function loadStatus() {
    return api<FaucetStatus>("/api/faucet/status")
      .then(setStatus)
      .catch(() => undefined);
  }

  useEffect(() => {
    void loadStatus();
    const interval = window.setInterval(() => void loadStatus(), 30000);
    return () => window.clearInterval(interval);
  }, []);

  async function claim(event: FormEvent) {
    event.preventDefault();
    setClaiming(true);
    setResult(null);
    setError("");
    try {
      setResult(
        await api<FaucetClaimResult>("/api/faucet/claim", {
          method: "POST",
          body: JSON.stringify({ address: address.trim() })
        })
      );
      void loadStatus();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setClaiming(false);
    }
  }

  if (!status?.enabled) return null;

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
          <h2>Get testnet ZNN &amp; QSR</h2>
          <p className="mutedText">
            Each address can claim{" "}
            <strong className="mono">
              {formatCoins(status.drip.znn)} ZNN + {formatCoins(status.drip.qsr)} QSR
            </strong>{" "}
            once every {status.cooldownHours} hours. Testnet tokens have no value.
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
          </label>
          {looksOff ? <small className="mutedText">Zenon addresses start with "z1".</small> : null}
          <Button type="submit" icon={<Droplets size={18} />} disabled={claiming || !address.trim() || Boolean(unavailableReason)}>
            {claiming ? "Sending" : "Claim"}
          </Button>
          {unavailableReason ? <div className="alert">{unavailableReason}</div> : null}
          {error ? <div className="alert">{error}</div> : null}
          {result ? (
            <div className="faucetResult" role="status">
              <span className="successLine">
                <CheckCircle2 size={16} />
                {result.status === "sent"
                  ? `Sent ${formatCoins(result.amounts.znn)} ZNN + ${formatCoins(result.amounts.qsr)} QSR`
                  : `Sent ${result.txHashes.znn ? `${formatCoins(result.amounts.znn)} ZNN` : `${formatCoins(result.amounts.qsr)} QSR`} only; the other asset is unavailable right now`}
              </span>
              <TxLink label="ZNN" hash={result.txHashes.znn} />
              <TxLink label="QSR" hash={result.txHashes.qsr} />
            </div>
          ) : null}
        </form>
        <div className="panel mutedPanel faucetMeta">
          <div className="field">
            <span className="ledger">Faucet address</span>
            <AddressValue value={status.address} />
          </div>
          <div className="field">
            <span className="ledger">Balance</span>
            <strong className="mono">{status.online ? `${formatCoins(status.balances.znn)} ZNN` : "—"}</strong>
            <strong className="mono">{status.online ? `${formatCoins(status.balances.qsr)} QSR` : "—"}</strong>
          </div>
          <small className="mutedText">Send unused testnet funds back to the faucet address to keep it topped up.</small>
        </div>
      </div>
    </section>
  );
}
