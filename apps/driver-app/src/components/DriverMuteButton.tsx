import { useTheme } from "@taxi/expo-theme";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useState } from "react";
import { Pressable } from "react-native";
import { isAppSoundMuted, setAppSoundMuted, subscribeAppSoundMuted } from "../lib/sound-mute";
import { GlassIconCircle } from "./GlassIconCircle";

export function DriverMuteButton() {
  const { theme } = useTheme();
  const [muted, setMuted] = useState(isAppSoundMuted());

  useEffect(() => subscribeAppSoundMuted(setMuted), []);

  return (
    <Pressable
      onPress={() => void setAppSoundMuted(!muted)}
      accessibilityRole="button"
      accessibilityLabel={muted ? "تشغيل صوت التطبيق" : "كتم صوت التطبيق"}
      hitSlop={8}
    >
      <GlassIconCircle>
        <Ionicons name={muted ? "volume-mute" : "volume-high"} size={20} color={theme.colors.text} />
      </GlassIconCircle>
    </Pressable>
  );
}
