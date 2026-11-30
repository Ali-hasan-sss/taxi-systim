import { Text, View } from "react-native";
import { useTheme, useThemedStyles } from "./ThemeProvider";
import { rtlText } from "./rtl";
import { formatUpdateBytes, type InAppUpdateProgress } from "./inAppUpdate";

export function UpdateProgressBar({ progress }: { progress: InAppUpdateProgress }) {
  const { theme } = useTheme();
  const styles = useThemedStyles((t) => ({
    wrap: {
      marginTop: 10,
      gap: 8
    },
    meta: {
      flexDirection: "row-reverse" as const,
      justifyContent: "space-between" as const,
      gap: 8
    },
    label: {
      flex: 1,
      color: t.colors.text,
      fontSize: 13,
      fontWeight: "700" as const,
      ...rtlText
    },
    bytes: {
      color: t.colors.textMuted,
      fontSize: 12,
      fontWeight: "600" as const
    },
    track: {
      height: 10,
      borderRadius: 999,
      overflow: "hidden" as const,
      backgroundColor: t.colors.surfaceMuted
    },
    bar: {
      height: 10,
      borderRadius: 999,
      backgroundColor: t.colors.primary
    },
    error: {
      color: t.colors.danger,
      fontSize: 12,
      fontWeight: "700" as const,
      ...rtlText
    }
  }));

  const width = Math.max(progress.phase === "idle" ? 0 : 2, Math.min(100, progress.percent));

  return (
    <View style={styles.wrap}>
      <View style={styles.meta}>
        <Text style={styles.label}>{progress.message}</Text>
        {progress.phase === "downloading" && progress.totalBytes > 0 ? (
          <Text style={styles.bytes} dir="ltr">
            {formatUpdateBytes(progress.loadedBytes)} / {formatUpdateBytes(progress.totalBytes)}
          </Text>
        ) : null}
      </View>
      <View style={styles.track}>
        <View style={[styles.bar, { width: `${width}%`, backgroundColor: theme.colors.primary }]} />
      </View>
      {progress.phase === "error" ? <Text style={styles.error}>{progress.message}</Text> : null}
    </View>
  );
}
