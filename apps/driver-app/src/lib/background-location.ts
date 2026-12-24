import * as Location from "expo-location";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { Platform } from "react-native";
import { gpsFixFromLocation, type GpsFix } from "./gps-fix";

export const DRIVER_BACKGROUND_LOCATION_TASK = "driver-background-location";

type LocationEmit = (fix: GpsFix, at: number) => void;

let emitLocation: LocationEmit | null = null;
let runningMode: "idle" | "trip" | null = null;

export function setDriverBackgroundLocationEmitter(emit: LocationEmit | null) {
  emitLocation = emit;
}

try {
  TaskManager.defineTask(DRIVER_BACKGROUND_LOCATION_TASK, async ({ data, error }) => {
    if (error) return;
    const locations = (data as { locations?: Location.LocationObject[] } | undefined)?.locations;
    if (!locations?.length || !emitLocation) return;
    for (const loc of locations) {
      const fix = gpsFixFromLocation(loc);
      if (fix) emitLocation(fix, loc.timestamp || Date.now());
    }
  });
} catch {
  /* الوحدة الأصلية غير مدمجة بعد — يبقى التتبع داخل التطبيق */
}

async function ensureNotificationPermission(): Promise<void> {
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.status !== "granted") {
      await Notifications.requestPermissionsAsync();
    }
  } catch {
    /* الإشعار ليس شرطاً لمنع إرسال الموقع */
  }
}

export async function startDriverBackgroundLocation(trip: boolean): Promise<boolean> {
  const mode = trip ? "trip" : "idle";
  try {
    const fg = await Location.getForegroundPermissionsAsync();
    if (fg.status !== Location.PermissionStatus.GRANTED) {
      const requested = await Location.requestForegroundPermissionsAsync();
      if (requested.status !== Location.PermissionStatus.GRANTED) return false;
    }

    if (Platform.OS === "ios") {
      const bg = await Location.getBackgroundPermissionsAsync();
      if (bg.status !== Location.PermissionStatus.GRANTED) {
        await Location.requestBackgroundPermissionsAsync();
      }
    } else {
      const bg = await Location.getBackgroundPermissionsAsync();
      if (bg.status !== Location.PermissionStatus.GRANTED) {
        const requestedBg = await Location.requestBackgroundPermissionsAsync();
        if (requestedBg.status !== Location.PermissionStatus.GRANTED) {
          // بدون صلاحية الخلفية على أندرويد لن تظهر خدمة الموقع الدائمة.
          return false;
        }
      }
    }

    await ensureNotificationPermission();

    const started = await Location.hasStartedLocationUpdatesAsync(DRIVER_BACKGROUND_LOCATION_TASK).catch(
      () => false
    );
    if (started && runningMode === mode) return true;
    if (started) {
      await Location.stopLocationUpdatesAsync(DRIVER_BACKGROUND_LOCATION_TASK).catch(() => undefined);
    }

    await Location.startLocationUpdatesAsync(DRIVER_BACKGROUND_LOCATION_TASK, {
      accuracy: Location.Accuracy.BestForNavigation,
      timeInterval: trip ? 1_000 : 2_000,
      // أثناء الرحلة نأخذ عينات زمنية ثم نُسقط الاهتزاز محلياً حتى يظهر المسار الحقيقي.
      distanceInterval: trip ? 0 : 8,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      foregroundService: {
        notificationTitle: "كابتن برو",
        notificationBody: trip
          ? "رحلة نشطة — التتبع يعمل في الخلفية"
          : "متصل للعمل — التتبع يعمل في الخلفية",
        notificationColor: "#ea580c",
        // false: بعض الأجهزة تقتل الخدمة عند التصغير إذا كانت true
        killServiceOnDestroy: false
      }
    });
    runningMode = mode;
    return true;
  } catch {
    runningMode = null;
    return false;
  }
}

export async function stopDriverBackgroundLocation(): Promise<void> {
  runningMode = null;
  try {
    const started = await Location.hasStartedLocationUpdatesAsync(DRIVER_BACKGROUND_LOCATION_TASK);
    if (started) await Location.stopLocationUpdatesAsync(DRIVER_BACKGROUND_LOCATION_TASK);
  } catch {
    /* الخدمة غير شغّالة */
  }
}
