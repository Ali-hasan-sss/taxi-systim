import { brandingCacheReady } from "@taxi/expo-branding";
import { useEffect, useState } from "react";
import * as SplashScreen from "expo-splash-screen";
import { Redirect, type Href } from "expo-router";
import { View } from "react-native";
import { DriverScreenBackground } from "../src/components/DriverScreenBackground";
import { getDriverLocationAccessState, isDriverLocationReady } from "../src/lib/location-access";
import { ensurePushRegistrationForDriver } from "../src/lib/expo-push";
import { getDriverSession } from "../src/lib/session";
import { tryStartDriverWork } from "../src/lib/start-work";
import { useDriverStore } from "../src/store";

void SplashScreen.preventAutoHideAsync().catch(() => {});

export default function Index() {
  const [ready, setReady] = useState(false);
  const [target, setTarget] = useState<Href | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const s = await getDriverSession();
        if (!alive) return;
        if (!s?.accessToken) {
          useDriverStore.getState().setOnline(false);
          setTarget("/login");
          return;
        }

        void ensurePushRegistrationForDriver(s.accessToken);

        const locationState = await getDriverLocationAccessState();
        if (!alive) return;

        if (isDriverLocationReady(locationState)) {
          // بدء العمل تلقائيًا عند الدخول (ما لم يكن موقوفًا من السيرفر/المترتب)
          await tryStartDriverWork({ silent: true });
          setTarget("/(tabs)");
        } else {
          useDriverStore.getState().setOnline(false);
          setTarget("/location-access");
        }
      } catch {
        if (alive) {
          useDriverStore.getState().setOnline(false);
          setTarget("/login");
        }
      } finally {
        await Promise.race([
          brandingCacheReady,
          new Promise((resolve) => setTimeout(resolve, 4000))
        ]);
        if (alive) {
          await SplashScreen.hideAsync().catch(() => {});
          setReady(true);
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  if (!ready) {
    return (
      <DriverScreenBackground>
        <View style={{ flex: 1 }} />
      </DriverScreenBackground>
    );
  }

  if (!target) {
    return (
      <DriverScreenBackground>
        <View style={{ flex: 1 }} />
      </DriverScreenBackground>
    );
  }

  return <Redirect href={target} />;
}
