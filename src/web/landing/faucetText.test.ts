import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeAmounts, describeClaim } from "./faucetText.js";

const claim = { address: "z1qq9n7fpaqd8lpcljandzmx4xtku9w4ftwyg0mq", txHashes: {} };

describe("faucet text", () => {
  it("names only the coins that are given out", () => {
    assert.equal(describeAmounts({ znn: "1000000000", qsr: "10000000000" }), "10 ZNN + 100 QSR");
    assert.equal(describeAmounts({ znn: "50000000", qsr: "0" }), "0.5 ZNN");
    assert.equal(describeAmounts({ znn: "0", qsr: "123456700000000" }), "1,234,567 QSR");
  });

  it("says what was sent, what was not, and what is not known", () => {
    const both = { znn: "1000000000", qsr: "10000000000" };
    const znnOnly = { znn: "1000000000", qsr: "0" };
    assert.equal(describeClaim({ ...claim, status: "sent", amounts: both }), "Sent 10 ZNN + 100 QSR");
    assert.equal(describeClaim({ ...claim, status: "sent", amounts: znnOnly }), "Sent 10 ZNN");
    assert.equal(
      describeClaim({ ...claim, status: "partial", amounts: znnOnly, txHashes: { znn: "a" } }),
      "Sent 10 ZNN. The faucet could not send QSR this time."
    );
    assert.equal(
      describeClaim({ ...claim, status: "unconfirmed", amounts: znnOnly, txHashes: { znn: "a", qsr: "b" } }),
      "Sent 10 ZNN. The network has not confirmed the other transfer yet. Check the explorer in a few minutes."
    );
    assert.equal(
      describeClaim({ ...claim, status: "unconfirmed", amounts: { znn: "0", qsr: "0" }, txHashes: { znn: "a" } }),
      "The network has not confirmed this transfer yet. Check the explorer in a few minutes."
    );
  });
});
