import { Worker } from "node:worker_threads";

// The SDK computes proof-of-work in one blocking WASM call that can take tens of seconds. On the
// main thread that would freeze the whole site, so each nonce gets its own short-lived worker.
// The worker is plain source text because the server runs both from .ts (tsx) and from built .js.
const WORKER_SOURCE = `
  const { parentPort, workerData } = require("node:worker_threads");
  import(workerData.moduleUrl)
    .then((pow) => pow.generate(workerData.hash, workerData.difficulty))
    .then((nonce) => parentPort.postMessage(nonce));
`;

// The package only exports its entry point; the proof-of-work module sits next to it.
function powModuleUrl(): string {
  return new URL("./pow/pow.js", import.meta.resolve("znn-typescript-sdk")).href;
}

/** Computes a proof-of-work nonce off the main thread. The worker is stopped if it takes longer than timeoutMs. */
export function generatePow(hash: string, difficulty: number, timeoutMs: number): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const worker = new Worker(WORKER_SOURCE, {
      eval: true,
      execArgv: [],
      // The worker needs nothing from the environment, which holds the faucet mnemonic.
      env: {},
      workerData: { moduleUrl: powModuleUrl(), hash, difficulty }
    });
    const timer = setTimeout(() => finish(() => reject(new Error(`Proof-of-work timed out after ${timeoutMs / 1000}s`))), timeoutMs);
    function finish(settle: () => void): void {
      clearTimeout(timer);
      settle();
      void worker.terminate();
    }
    worker.once("message", (nonce: string) => finish(() => resolve(nonce)));
    worker.once("error", (error) => finish(() => reject(error)));
    worker.once("exit", (code) => finish(() => reject(new Error(`Proof-of-work worker stopped with code ${code}`))));
  });
}
