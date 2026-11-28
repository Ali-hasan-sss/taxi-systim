import { useDriverStore } from "../store";
import { fetchDriverOrderStats } from "./api";
import { feedback } from "./feedback";
import { getDriverLocationAccessState, isDriverLocationReady } from "./location-access";
import { getDriverSession } from "./session";

export const DRIVER_DEBT_BLOCK_FALLBACK =
  "تم إيقافك عن العمل لأن المبلغ المترتب عليك تجاوز الحد المسموح. سدّد المستحق لتعود للعمل تلقائياً.";

export type StartDriverWorkResult = "started" | "blocked" | "need-location" | "failed" | "skipped";

export async function tryStartDriverWork(opts?: { silent?: boolean }): Promise<StartDriverWorkResult> {
  const locationState = await getDriverLocationAccessState();
  if (!isDriverLocationReady(locationState)) {
    useDriverStore.getState().setOnline(false);
    return "need-location";
  }

  const session = await getDriverSession();
  const store = useDriverStore.getState();
  if (session?.accessToken) {
    try {
      const stats = await fetchDriverOrderStats(session.accessToken);
      store.applyDebtWorkState(stats);
      if (stats.workBlocked) {
        if (!opts?.silent) {
          feedback.warning(stats.workBlockMessage ?? DRIVER_DEBT_BLOCK_FALLBACK, "إيقاف عن العمل");
        }
        store.setOnline(false);
        return "blocked";
      }
    } catch {
      if (useDriverStore.getState().workBlocked) {
        if (!opts?.silent) {
          feedback.warning(useDriverStore.getState().workBlockMessage ?? DRIVER_DEBT_BLOCK_FALLBACK, "إيقاف عن العمل");
        }
        useDriverStore.getState().setOnline(false);
        return "blocked";
      }
    }
  } else if (store.workBlocked) {
    if (!opts?.silent) {
      feedback.warning(store.workBlockMessage ?? DRIVER_DEBT_BLOCK_FALLBACK, "إيقاف عن العمل");
    }
    store.setOnline(false);
    return "blocked";
  }

  const next = useDriverStore.getState();
  next.setWorkPausedByUser(false);
  next.setOnline(true);
  return "started";
}

/**
 * عند فتح التطبيق / العودة للمقدمة: ابدأ العمل تلقائيًا
 * إلا إذا أوقف السائق العمل يدويًا أو كان موقوفًا من السيرفر/المترتب.
 */
export async function tryAutoResumeDriverWork(): Promise<StartDriverWorkResult> {
  const state = useDriverStore.getState();
  if (state.isOnline) return "skipped";
  if (state.workPausedByUser) return "skipped";
  if (state.workBlocked) return "blocked";
  return tryStartDriverWork({ silent: true });
}
