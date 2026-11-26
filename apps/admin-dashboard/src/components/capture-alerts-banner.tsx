"use client";

import { socketEvents } from "@taxi/config";
import { useEffect, useState } from "react";
import { io } from "socket.io-client";
import { api, getSocketOrigin, type AdminCaptureAlert } from "../lib/api";

function readToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem("taxi_admin_session");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { accessToken?: string };
    return parsed.accessToken ?? null;
  } catch {
    return null;
  }
}

function describe(alert: AdminCaptureAlert): string {
  if (alert.kind === "accessibility") {
    const extra = alert.detail ? ` (${alert.detail})` : "";
    return `يشغّل تطبيقاً يقرأ الشاشة ويضغط زر الاستلام${extra}`;
  }
  return "وصلت لمسة من تطبيق فوق الشاشة أثناء محاولة استلام الطلب";
}

export function CaptureAlertsBanner() {
  const [alerts, setAlerts] = useState<AdminCaptureAlert[]>([]);

  useEffect(() => {
    let stopped = false;
    const load = async () => {
      const token = readToken();
      if (!token) return;
      try {
        const result = await api.captureAlerts(token);
        if (!stopped) setAlerts(result.alerts);
      } catch {
        /* تبقى آخر قائمة */
      }
    };
    void load();
    const timer = setInterval(() => void load(), 20_000);
    const origin = getSocketOrigin();
    const socket = io(origin, { transports: ["websocket"] });
    socket.on("connect", () => socket.emit("admin:register"));
    socket.on(socketEvents.DRIVER_CAPTURE_ALERT, (payload: AdminCaptureAlert) => {
      if (!payload?.id) return;
      setAlerts((prev) => (prev.some((item) => item.id === payload.id) ? prev : [payload, ...prev]));
    });
    return () => {
      stopped = true;
      clearInterval(timer);
      socket.close();
    };
  }, []);

  const dismiss = async (id: string) => {
    const token = readToken();
    setAlerts((prev) => prev.filter((item) => item.id !== id));
    if (!token) return;
    try {
      await api.markCaptureAlertSeen(token, id);
    } catch {
      void api.captureAlerts(token).then((result) => setAlerts(result.alerts)).catch(() => undefined);
    }
  };

  if (!alerts.length) return null;

  return (
    <div className="capture-alerts">
      {alerts.map((alert) => (
        <div className="capture-alerts__item" key={alert.id}>
          <div>
            <strong>تنبيه التقاط طلبات</strong>
            <p>
              السائق {alert.driverName}
              {alert.driverPhone ? ` — ${alert.driverPhone}` : ""} {describe(alert)}
            </p>
          </div>
          <button type="button" onClick={() => void dismiss(alert.id)}>
            تم الاطلاع
          </button>
        </div>
      ))}
    </div>
  );
}
