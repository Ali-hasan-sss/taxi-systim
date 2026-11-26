package com.taxioffice.driver

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.Promise
import com.facebook.react.uimanager.ViewManager

class CaptureGuardModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {
  override fun getName(): String = "CaptureGuard"

  @ReactMethod
  fun getCaptureStatus(promise: Promise) {
    try {
      promise.resolve(CaptureGuard.inspect(reactApplicationContext))
    } catch (error: Exception) {
      promise.reject("CAPTURE_GUARD", error.message, error)
    }
  }
}

class CaptureGuardPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(CaptureGuardModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
