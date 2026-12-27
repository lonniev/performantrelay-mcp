/** Load-once readers shared by every page that shows the account or the SLA. */

import { useCallback, useEffect, useState } from "react";
import {
  checkRelayStatus,
  discoverPublicRelays,
  getRaceLeaderboard,
  getRelayMetrics,
  type Leaderboard,
  type RelayAccount,
  type RelayDirectory,
  type RelayMetrics,
} from "./relay.ts";

export interface Reading<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  refresh: () => Promise<void>;
}

function useReading<T>(read: () => Promise<T>, enabled = true): Reading<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setData(await read());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [read]);
  useEffect(() => {
    if (enabled) void refresh();
  }, [refresh, enabled]);
  return { data, error, loading, refresh };
}

/** The signed-in patron's relay account; pass false while signed out to skip the call. */
export const useRelayAccount = (enabled = true): Reading<RelayAccount> => useReading(checkRelayStatus, enabled);
export const useRelayMetrics = (): Reading<RelayMetrics> => useReading(getRelayMetrics);
export const usePublicRelays = (): Reading<RelayDirectory> => useReading(discoverPublicRelays);
export const useRaceLeaderboard = (): Reading<Leaderboard> => useReading(getRaceLeaderboard);
