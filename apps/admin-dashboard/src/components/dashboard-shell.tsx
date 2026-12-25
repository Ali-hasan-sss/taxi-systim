"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { api } from "../lib/api";
import { DashboardSidebar } from "./dashboard-sidebar";
import { DashboardNavbar } from "./dashboard-navbar";
import { CaptureAlertsBanner } from "./capture-alerts-banner";

const titles: Record<string, { title: string; subtitle?: string }> = {
  "/": { title: "لوحة التحكم", subtitle: "نظرة عامة على العمليات والأداء" },
  "/orders-room": { title: "غرفة الطلبات", subtitle: "مراقبة مباشرة لحالات الطلبات والسائقين" },
  "/orders": { title: "جميع الطلبات", subtitle: "جدول الطلبات مع البحث والتعديل والحذف" },
  "/customers": { title: "الزبائن", subtitle: "قائمة الزبائن حسب النشاط والانقطاع" },
  "/promotions": { title: "العروض", subtitle: "خصومات الولاء وروابط الويب للزبائن" },
  "/chat": { title: "المحادثات", subtitle: "المحادثة العامة ومحادثات الطلبات" },
  "/employees": { title: "الموظفون", subtitle: "إدارة المستخدمين والأدوار" },
  "/drivers-distribution": { title: "توزع السائقين", subtitle: "خريطة مباشرة لمواقع السائقين وإجراءات سريعة" },
  "/finance": { title: "المالية", subtitle: "تحصيل العمولات وأرصدة السائقين" },
  "/finance/logs": { title: "السجلات", subtitle: "سجل الشحن والتعويضات والغرامات والخصومات" },
  "/debts-dues": { title: "الديون والمستحقات", subtitle: "ديون السائقين والمستحقات لهم مع التسديد والتقبيض" },
  "/settings": { title: "الإعدادات", subtitle: "حساب الأدمن والعمولة وكلمة المرور" }
};

export const DashboardShell = ({ children }: { children: React.ReactNode }) => {
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;
    const checkSession = async () => {
      const raw = localStorage.getItem("taxi_admin_session");
      if (!raw) {
        router.replace("/login");
        return;
      }
      try {
        const token = (JSON.parse(raw) as { accessToken?: string }).accessToken;
        if (!token) {
          api.clearSession();
          router.replace("/login");
          return;
        }
        await api.me(token);
      } catch (err) {
        if (!cancelled && err instanceof Error && err.message === "SESSION_EXPIRED") {
          router.replace("/login");
        }
      }
    };
    void checkSession();
    const onFocus = () => {
      void checkSession();
    };
    window.addEventListener("focus", onFocus);
    const timer = window.setInterval(() => {
      void checkSession();
    }, 15000);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
      window.clearInterval(timer);
    };
  }, [router]);
  const isImmersivePage =
    pathname === "/chat" ||
    pathname.startsWith("/chat/") ||
    pathname === "/drivers-distribution" ||
    pathname.startsWith("/drivers-distribution/");
  const meta =
    titles[pathname] ??
    (pathname.startsWith("/chat")
      ? titles["/chat"]
      : pathname.startsWith("/orders-room")
        ? titles["/orders-room"]
        : pathname === "/orders" || pathname.startsWith("/orders/")
          ? titles["/orders"]
      : pathname.startsWith("/customers")
        ? titles["/customers"]
      : pathname.startsWith("/promotions")
        ? titles["/promotions"]
      : pathname.startsWith("/employees")
      ? titles["/employees"]
      : pathname.startsWith("/drivers-distribution")
        ? titles["/drivers-distribution"]
      : pathname.startsWith("/finance/logs")
        ? titles["/finance/logs"]
      : pathname.startsWith("/finance")
        ? titles["/finance"]
      : pathname.startsWith("/debts-dues")
        ? titles["/debts-dues"]
      : pathname.startsWith("/settings")
        ? titles["/settings"]
        : { title: "لوحة التحكم" });

  return (
    <div className="dashboard-layout">
      <DashboardSidebar />
      <div className="dashboard-layout__main">
        <DashboardNavbar title={meta.title} subtitle={meta.subtitle} />
        <CaptureAlertsBanner />
        <div className={`dashboard-content${isImmersivePage ? " dashboard-content--immersive" : ""}`}>{children}</div>
      </div>
    </div>
  );
};
