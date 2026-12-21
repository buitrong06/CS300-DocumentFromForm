import { useSyncExternalStore } from "react";

import { getDevPersonaRevision, subscribeDevPersona } from "./http";

/** Bumps whenever the local Dev persona changes so screens can refetch in place. */
export function useDevPersonaRevision(): number {
  return useSyncExternalStore(subscribeDevPersona, getDevPersonaRevision, () => 0);
}
