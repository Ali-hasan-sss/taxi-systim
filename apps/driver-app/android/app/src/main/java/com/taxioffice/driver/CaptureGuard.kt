package com.taxioffice.driver

import android.accessibilityservice.AccessibilityServiceInfo
import android.app.Activity
import android.content.Context
import android.content.pm.ApplicationInfo
import android.view.MotionEvent
import android.view.accessibility.AccessibilityManager
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap

object CaptureGuardState {
  @Volatile
  private var stickyOverlay: Boolean = false

  @Volatile
  private var lastFullyObscuredAt: Long = 0

  @Volatile
  private var cleanTouchStreak: Int = 0

  @Volatile
  var multiWindow: Boolean = false

  @Volatile
  var pictureInPicture: Boolean = false

  /**
   * نعتمد فقط على FLAG_WINDOW_IS_OBSCURED الكامل.
   * PARTIALLY_OBSCURED كثيرًا ما يأتي من شريط الحالة/التنقل ويسبب إنذارًا كاذبًا.
   */
  fun onTouchFullyObscured(fullyObscured: Boolean) {
    if (fullyObscured) {
      stickyOverlay = true
      lastFullyObscuredAt = System.currentTimeMillis()
      cleanTouchStreak = 0
      return
    }
    if (!stickyOverlay) return
    if (multiWindow || pictureInPicture) {
      cleanTouchStreak = 0
      return
    }
    cleanTouchStreak += 1
    // لمسات نظيفة قليلة تكفي لإزالة الحظر إن لم تتكرر تغطية كاملة
    if (cleanTouchStreak >= 2) {
      stickyOverlay = false
      cleanTouchStreak = 0
    }
  }

  fun markObscured() {
    stickyOverlay = true
    lastFullyObscuredAt = System.currentTimeMillis()
    cleanTouchStreak = 0
  }

  fun clearOverlay() {
    stickyOverlay = false
    cleanTouchStreak = 0
  }

  fun isOverlayActive(): Boolean {
    if (!stickyOverlay) return false
    // إن مرّت مدة بلا تغطية كاملة ولم نكن في multi-window، أزل الحظر تلقائيًا
    if (!multiWindow && !pictureInPicture) {
      val age = System.currentTimeMillis() - lastFullyObscuredAt
      if (age > 8_000) {
        stickyOverlay = false
        cleanTouchStreak = 0
        return false
      }
    }
    return true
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

  fun touchIsFullyObscured(event: MotionEvent): Boolean {
    return (event.flags and MotionEvent.FLAG_WINDOW_IS_OBSCURED) != 0
  }

  fun syncActivityMode(activity: Activity?) {
    if (activity == null) return
    multiWindowSafe(activity)
    pictureInPictureSafe(activity)
  }

  private fun multiWindowSafe(activity: Activity) {
    CaptureGuardState.multiWindow =
      try {
        activity.isInMultiWindowMode
      } catch (_: Exception) {
        false
      }
  }

  private fun pictureInPictureSafe(activity: Activity) {
    CaptureGuardState.pictureInPicture =
      try {
        activity.isInPictureInPictureMode
      } catch (_: Exception) {
        false
      }
  }

  fun inspect(context: Context, activity: Activity?): WritableMap {
    syncActivityMode(activity)

    // خدمات الوصول تُبلَّغ للمراجعة فقط؛ لا تُستخدم وحدها لحظر الشاشة
    // لأن كثير من التطبيقات الشرعية تفعّلها وتسبب إنذارًا كاذبًا.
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

    val overlay = CaptureGuardState.isOverlayActive()
    val multiWindow = CaptureGuardState.multiWindow
    val pictureInPicture = CaptureGuardState.pictureInPicture
    // الحظر فقط عند نافذة عائمة مؤكدة / تقسيم / PiP — وليس بسبب خدمات الوصول وحدها
    val blocked = overlay || multiWindow || pictureInPicture

    val map = Arguments.createMap()
    map.putBoolean("overlay", overlay)
    map.putBoolean("multiWindow", multiWindow)
    map.putBoolean("pictureInPicture", pictureInPicture)
    map.putArray("services", services)
    map.putBoolean("blocked", blocked)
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
