package com.taxioffice.driver

import android.accessibilityservice.AccessibilityServiceInfo
import android.content.Context
import android.content.pm.ApplicationInfo
import android.view.MotionEvent
import android.view.accessibility.AccessibilityManager
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap

object CaptureGuardState {
  @Volatile
  private var obscuredAt: Long = 0

  fun markObscured() {
    obscuredAt = System.currentTimeMillis()
  }

  fun isObscuredRecently(): Boolean {
    val at = obscuredAt
    return at != 0L && System.currentTimeMillis() - at < 20_000
  }
}

object CaptureGuard {
  private val allowedPackages = setOf(
    "com.google.android.marvin.talkback",
    "com.google.android.accessibility.selecttospeak",
    "com.google.android.accessibility.switchaccess",
    "com.google.android.apps.accessibility.voiceaccess",
    "com.android.talkback",
    "com.samsung.android.accessibility.talkback",
    "com.samsung.accessibility"
  )

  fun touchIsObscured(event: MotionEvent): Boolean {
    return (event.flags and MotionEvent.FLAG_WINDOW_IS_OBSCURED) != 0
  }

  fun inspect(context: Context): WritableMap {
    val services = Arguments.createArray()
    val manager = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
    val enabled = manager?.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK).orEmpty()
    for (info in enabled) {
      val packageName = info.resolveInfo?.serviceInfo?.packageName ?: continue
      if (packageName == context.packageName || allowedPackages.contains(packageName)) continue
      val canReadScreen =
        (info.capabilities and AccessibilityServiceInfo.CAPABILITY_CAN_RETRIEVE_WINDOW_CONTENT) != 0
      if (!canReadScreen) continue
      if (isSystemPackage(context, packageName)) continue
      val label = info.resolveInfo?.loadLabel(context.packageManager)?.toString()?.trim().orEmpty()
      val row = Arguments.createMap()
      row.putString("packageName", packageName)
      row.putString("label", if (label.isEmpty()) packageName else label)
      services.pushMap(row)
    }
    val overlay = CaptureGuardState.isObscuredRecently()
    val map = Arguments.createMap()
    map.putBoolean("overlay", overlay)
    map.putArray("services", services)
    map.putBoolean("blocked", overlay || services.size() > 0)
    return map
  }

  private fun isSystemPackage(context: Context, packageName: String): Boolean {
    return try {
      val info = context.packageManager.getApplicationInfo(packageName, 0)
      (info.flags and ApplicationInfo.FLAG_SYSTEM) != 0
    } catch (_: Exception) {
      false
    }
  }
}
