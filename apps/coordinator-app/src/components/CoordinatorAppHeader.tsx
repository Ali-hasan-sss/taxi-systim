import { AppBrandMark, useBranding } from "@taxi/expo-branding";
import { resolveExpoApiBase } from "@taxi/expo-api-base";
import { ManualUpdateModal, ThemeToggleRow, useTheme, useThemedStyles } from "@taxi/expo-theme";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as Application from "expo-application";
import Constants from "expo-constants";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Dimensions, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { coordinatorMe } from "../lib/api";
import { shouldLoadExpoPushModule } from "../lib/push-environment";
import { clearSession, getSession } from "../lib/session";
import { rtlText } from "../lib/rtl-text";
import { useWebInquiryRealtime } from "../lib/use-web-inquiry-realtime";
import { WebInquiriesNavButton } from "./WebInquiriesNavButton";
import { CustomersNavButton } from "./CustomersNavButton";
import { GlassIconCircle } from "./GlassIconCircle";

function resolveAppVersion(): string {
  const native = Application.nativeApplicationVersion?.trim();
  if (native) return native;
  return Constants.expoConfig?.version?.trim() || "—";
}

export function CoordinatorAppHeader() {
  useWebInquiryRealtime();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const { ready, appName, logoSource } = useBranding();
  const avatarAnchorRef = useRef<View>(null);
  const [userMenuAnchor, setUserMenuAnchor] = useState<{ top: number; left: number; width: number } | null>(null);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [name, setName] = useState("");
  const [phoneDisplay, setPhoneDisplay] = useState("");

  const styles = useThemedStyles((t) => ({
    rtlScreen: { direction: "rtl" as const, alignItems: "stretch" as const },
    topBar: {
      position: "absolute" as const,
      top: 0,
      left: 0,
      right: 0,
      zIndex: 30,
      elevation: 0,
      direction: "ltr" as const,
      flexDirection: "row" as const,
      alignItems: "center" as const,
      justifyContent: "space-between" as const,
      paddingBottom: 10,
      borderWidth: 0,
      backgroundColor: "rgba(0,0,0,0)",
      overflow: "visible" as const,
      pointerEvents: "box-none" as const
    },
    logoCreamBox: {
      flex: 1,
      minWidth: 0,
      flexDirection: "row" as const,
      justifyContent: "flex-start" as const,
      alignItems: "center" as const,
      marginEnd: 8,
      backgroundColor: "transparent"
    },
    topBarActions: { flexDirection: "row" as const, alignItems: "center" as const, gap: 10 },
    avatarAnchor: { justifyContent: "center" as const, alignItems: "center" as const },
    avatarBtn: { justifyContent: "center" as const, alignItems: "center" as const },
    avatarCircle: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: "transparent",
      alignItems: "center" as const,
      justifyContent: "center" as const
    },
    menuModalRoot: { flex: 1 },
    menuBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: t.colors.overlay },
    menuPositionLayer: { ...StyleSheet.absoluteFillObject, direction: "ltr" as const, pointerEvents: "box-none" as const },
    dropdownPanel: {
      position: "absolute" as const,
      minWidth: 220,
      direction: "rtl" as const,
      backgroundColor: t.colors.menuBg,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: t.colors.menuBorder,
      elevation: 12,
      zIndex: 10,
      shadowColor: t.colors.shadow,
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.12,
      shadowRadius: 16,
      overflow: "hidden" as const
    },
    dropdownScroll: { flexGrow: 0 },
    dropdownScrollContent: {
      paddingVertical: 12,
      paddingHorizontal: 14
    },
    dropdownTitle: { fontSize: 16, fontWeight: "800" as const, color: t.colors.menuText, ...rtlText },
    dropdownSubtitle: { marginTop: 4, fontSize: 13, color: t.colors.menuTextSecondary, ...rtlText },
    dropdownDivider: { height: 1, backgroundColor: t.colors.menuDivider, marginVertical: 12 },
    dropdownRow: {
      flexDirection: "row-reverse" as const,
      alignItems: "center" as const,
      justifyContent: "flex-end" as const,
      gap: 10,
      paddingVertical: 10,
      paddingHorizontal: 4
    },
    dropdownActionText: { fontSize: 16, fontWeight: "800" as const, color: t.colors.menuText, ...rtlText, flex: 1 },
    dropdownLogoutText: { fontSize: 16, fontWeight: "800" as const, color: t.colors.danger, ...rtlText, flex: 1 },
    dropdownVersion: {
      marginTop: 2,
      fontSize: 12,
      fontWeight: "600" as const,
      color: t.colors.menuTextMuted,
      textAlign: "center" as const
    }
  }));

  const appVersion = useMemo(() => resolveAppVersion(), []);
  const menuMaxHeight = useMemo(() => {
    const winH = Dimensions.get("window").height;
    const top = userMenuAnchor?.top ?? insets.top + 52;
    return Math.max(180, winH - top - Math.max(insets.bottom, 12) - 12);
  }, [userMenuAnchor?.top, insets.top, insets.bottom]);

  const refreshIdentity = useCallback(async () => {
    const session = await getSession();
    if (!session?.accessToken) return;
    try {
      const me = await coordinatorMe(session.accessToken);
      setName(me.fullName);
      setPhoneDisplay(me.phone?.trim() || me.email?.trim() || "—");
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    void refreshIdentity();
  }, [refreshIdentity]);

  const closeMenu = () => {
    setUserMenuOpen(false);
    setUserMenuAnchor(null);
  };

  const logout = async () => {
    closeMenu();
    if (shouldLoadExpoPushModule()) {
      const { unregisterCoordinatorPushOnServer } = await import("../lib/expo-push");
      await unregisterCoordinatorPushOnServer();
    }
    await clearSession();
    router.replace("/login");
  };

  const openUserMenu = () => {
    const applyAnchor = (top: number, left: number, width: number) => {
      setUserMenuAnchor({ top, left, width });
      setUserMenuOpen(true);
    };
    const fallback = () => {
      const sw = Dimensions.get("window").width;
      const panelW = Math.min(240, sw * 0.88);
      const left = Math.max(12, sw - insets.right - panelW - 12);
      applyAnchor(insets.top + 52, left, panelW);
    };
    avatarAnchorRef.current?.measureInWindow((x, y, w, h) => {
      if (w <= 0 || h <= 0) {
        fallback();
        return;
      }
      const sw = Dimensions.get("window").width;
      const panelW = Math.min(Math.max(220, 200), sw * 0.88);
      let left = x + w - panelW;
      if (left < 12) left = 12;
      if (left + panelW > sw - 12) left = sw - 12 - panelW;
      applyAnchor(y + h + 6, left, panelW);
    });
  };

  return (
    <>
      <View
        style={[
          styles.topBar,
          {
            paddingTop: Math.max(insets.top, 12) + 8,
            paddingLeft: Math.max(insets.left, 8),
            paddingRight: Math.max(insets.right, 12)
          }
        ]}
      >
        <View style={styles.logoCreamBox}>
          <AppBrandMark
            ready={ready}
            logoSource={logoSource}
            appName={appName}
            nameColor={theme.colors.text}
            accessibilityLabel={appName || "منسق برو"}
          />
        </View>
        <View style={styles.topBarActions}>
          <CustomersNavButton />
          <WebInquiriesNavButton />
          <View ref={avatarAnchorRef} collapsable={false} style={styles.avatarAnchor}>
            <Pressable onPress={openUserMenu} style={styles.avatarBtn} accessibilityRole="button" accessibilityLabel="قائمة الحساب" hitSlop={8}>
              <View style={styles.avatarCircle}>
                <GlassIconCircle>
                  <Ionicons name="person" size={20} color={theme.colors.text} />
                </GlassIconCircle>
              </View>
            </Pressable>
          </View>
        </View>
      </View>

      <Modal visible={userMenuOpen} transparent animationType="fade" onRequestClose={closeMenu}>
        <View style={[styles.menuModalRoot, styles.rtlScreen]} pointerEvents="box-none">
          <Pressable style={styles.menuBackdrop} onPress={closeMenu} />
          <View style={styles.menuPositionLayer} pointerEvents="box-none">
            {userMenuAnchor ? (
              <View
                style={[
                  styles.dropdownPanel,
                  {
                    top: userMenuAnchor.top,
                    left: userMenuAnchor.left,
                    width: userMenuAnchor.width,
                    maxHeight: menuMaxHeight
                  }
                ]}
              >
                <ScrollView
                  style={styles.dropdownScroll}
                  contentContainerStyle={styles.dropdownScrollContent}
                  nestedScrollEnabled
                  keyboardShouldPersistTaps="handled"
                  bounces={false}
                  showsVerticalScrollIndicator
                >
                  <Text style={styles.dropdownTitle} numberOfLines={1}>
                    {name || "منسق"}
                  </Text>
                  <Text style={styles.dropdownSubtitle} numberOfLines={1}>
                    {phoneDisplay}
                  </Text>
                  <View style={styles.dropdownDivider} />
                  <Pressable
                    style={styles.dropdownRow}
                    onPress={() => {
                      closeMenu();
                      router.push("/change-password");
                    }}
                  >
                    <Text style={styles.dropdownActionText}>تغيير كلمة المرور</Text>
                    <Ionicons name="key-outline" size={22} color={theme.colors.text} />
                  </Pressable>
                  <View style={styles.dropdownDivider} />
                  <Pressable
                    style={styles.dropdownRow}
                    onPress={() => {
                      closeMenu();
                    router.push("/(tabs)/drivers");
                  }}
                >
                  <Text style={styles.dropdownActionText}>السائقون</Text>
                  <Ionicons name="map-outline" size={22} color={theme.colors.text} />
                </Pressable>
                  <View style={styles.dropdownDivider} />
                  <Pressable
                    style={styles.dropdownRow}
                    onPress={() => {
                      closeMenu();
                      router.push("/(tabs)/archive");
                    }}
                  >
                    <Text style={styles.dropdownActionText}>الأرشيف</Text>
                    <Ionicons name="archive-outline" size={22} color={theme.colors.text} />
                  </Pressable>
                  <View style={styles.dropdownDivider} />
                  <Pressable
                    style={styles.dropdownRow}
                    onPress={() => {
                      closeMenu();
                      router.push("/(tabs)/reports");
                    }}
                  >
                    <Text style={styles.dropdownActionText}>التقارير</Text>
                    <Ionicons name="bar-chart-outline" size={22} color={theme.colors.text} />
                  </Pressable>
                  <View style={styles.dropdownDivider} />
                  <Pressable
                    style={styles.dropdownRow}
                    onPress={() => {
                      closeMenu();
                      setUpdateModalOpen(true);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="التحقق من التحديثات"
                  >
                    <Text style={styles.dropdownActionText}>التحقق من التحديثات</Text>
                    <Ionicons name="cloud-download-outline" size={22} color={theme.colors.text} />
                  </Pressable>
                  <View style={styles.dropdownDivider} />
                  <ThemeToggleRow inMenu />
                  <View style={styles.dropdownDivider} />
                  <Pressable style={styles.dropdownRow} onPress={() => void logout()}>
                    <Text style={styles.dropdownLogoutText}>تسجيل الخروج</Text>
                    <Ionicons name="log-out-outline" size={22} color={theme.colors.dangerText} />
                  </Pressable>
                  <View style={styles.dropdownDivider} />
                  <Text style={styles.dropdownVersion}>الإصدار {appVersion}</Text>
                </ScrollView>
              </View>
            ) : null}
          </View>
        </View>
      </Modal>

      <ManualUpdateModal
        visible={updateModalOpen}
        onClose={() => setUpdateModalOpen(false)}
        apiBase={resolveExpoApiBase()}
        app="coordinator"
        currentVersion={appVersion === "—" ? "0.0.0" : appVersion}
      />
    </>
  );
}
