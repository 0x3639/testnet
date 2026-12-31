import { useCallback, useEffect, useState } from "react";
import type { FaucetStatus } from "../../shared/types";
import { api } from "../shared/api";

/** Undefined until the first answer. A faucet whose status has never loaded counts as off. */
export function useFaucetStatus(): { status: FaucetStatus | undefined; reload: () => void } {
  const [status, setStatus] = useState<FaucetStatus>();

  const reload = useCallback(() => {
    api<FaucetStatus>("/api/faucet/status")
      .then(setStatus)
      .catch(() => setStatus((previous) => previous ?? { enabled: false }));
  }, []);

  useEffect(() => {
    reload();
    const interval = window.setInterval(reload, 30000);
    return () => window.clearInterval(interval);
  }, [reload]);

  return { status, reload };
}
