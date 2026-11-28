import { BackHandler, Platform } from "react-native";
import type { Socket } from "socket.io-client";
import { stopDriverBackgroundLocation } from "./background-location";
import { useDriverStore } from "../store";

type ExitHelpers = {
  getSocket: () => Socket | null;
  getDriverId: () => string | null;
};

let helpers: ExitHelpers | null = null;

/** يُسجَّل من DriverSocketProvider لإرسال offline قبل الخروج. */
export function registerDriverExitHelpers(next: ExitHelpers | null) {
  helpers = next;
}

/**
 * يوقف التتبع بالخلفية، يعلن السائق غير متصل، ثم يغلق التطبيق (أندرويد).
 * على iOS لا يمكن إنهاء العملية برمجيًا؛ يكفي إيقاف التتبع.
 */
export async function exitDriverAppAndStopTracking(): Promise<"exited" | "tracking-stopped"> {
  // لا نضع workPausedByUser — عند إعادة الفتح يُستأنف العمل تلقائيًا إن لم يكن موقوفًا من السيرفر
  useDriverStore.getState().setOnline(false);
  await stopDriverBackgroundLocation();

  const socket = helpers?.getSocket() ?? null;
  const driverId = helpers?.getDriverId() ?? null;
  if (socket?.connected && driverId) {
    socket.emit("driver:offline", driverId);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  socket?.disconnect();

  if (Platform.OS === "android") {
    BackHandler.exitApp();
    return "exited";
  }
  return "tracking-stopped";
}
