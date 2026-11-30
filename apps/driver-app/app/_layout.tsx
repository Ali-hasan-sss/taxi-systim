import { ThemeProvider, useTheme, SystemChrome, KeyboardInsetsProvider, NetworkOfflineBanner, ForceUpdateGate, OptionalUpdateBanner } from "@taxi/expo-theme";
import { BrandingProvider } from "@taxi/expo-branding";
import { resolveExpoApiBase } from "@taxi/expo-api-base";
import Constants from "expo-constants";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ChatSocketProvider } from "../src/chat-socket-context";
import { BlockSplitScreenOverlay } from "../src/components/BlockSplitScreenOverlay";
import { DriverForegroundWorkGuard } from "../src/components/DriverForegroundWorkGuard";
import { ChatIncomingToastHost } from "../src/components/ChatIncomingToastHost";
import { DriverExitGuard } from "../src/components/DriverExitGuard";
import { DriverPushBootstrap } from "../src/lib/expo-push";
import { FeedbackHost } from "../src/lib/feedback";

void SplashScreen.preventAutoHideAsync();

function RootLayoutInner() {
  const { theme } = useTheme();

  return (
    <View style={{ flex: 1, direction: "rtl" as const, backgroundColor: theme.colors.background }}>
      <StatusBar style={theme.statusBar} />
      <NetworkOfflineBanner />
      <ForceUpdateGate
        apiBase={resolveExpoApiBase()}
        app="driver"
        currentVersion={Constants.expoConfig?.version ?? "0.0.0"}
      />
      <OptionalUpdateBanner
        apiBase={resolveExpoApiBase()}
        app="driver"
        currentVersion={Constants.expoConfig?.version ?? "0.0.0"}
      />
      <SystemChrome />
      <DriverPushBootstrap />
      <ChatSocketProvider>
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: "transparent", direction: "rtl" }
          }}
        />
      </ChatSocketProvider>
      <ChatIncomingToastHost />
      <FeedbackHost />
      <DriverExitGuard />
      <BlockSplitScreenOverlay />
      <DriverForegroundWorkGuard />
    </View>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <KeyboardInsetsProvider>
          <ThemeProvider accent="driver">
            <BrandingProvider
              kind="driver"
              apiBase={resolveExpoApiBase()}
              fallbackLogo={require("../assets/images/logo-removebg-preview.png")}
              fallbackBackground={require("../assets/images/background.jpeg")}
            >
              <RootLayoutInner />
            </BrandingProvider>
          </ThemeProvider>
        </KeyboardInsetsProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
