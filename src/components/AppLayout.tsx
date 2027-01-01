import { SidebarProvider } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/AppSidebar";
import { TopBar } from "@/components/TopBar";
import { MobileBottomNav } from "@/components/MobileBottomNav";
import { PullToRefresh } from "@/components/PullToRefresh";
import { GuiaInstalar, TarjetaInstalar } from "@/components/InstalarApp";
import { SubscriptionBanner } from "@/components/SubscriptionBanner";
import { FuncionDelPlan } from "@/components/FuncionDelPlan";
import { Outlet, Navigate, useLocation } from "react-router-dom";
import { useAccesoApp } from "@/hooks/useAccesoApp";

export default function AppLayout() {
  const { blocked, loading } = useAccesoApp();
  const location = useLocation();

  // When blocked (suspendida/cancelada/sin_suscripcion), only allow /mi-suscripcion
  const isAllowedRoute = location.pathname === "/mi-suscripcion";

  if (!loading && blocked && !isAllowedRoute) {
    return <Navigate to="/mi-suscripcion" replace />;
  }

  return (
    <SidebarProvider>
      <div className="min-h-screen flex w-full">
        <AppSidebar />
        <div className="flex-1 flex flex-col min-w-0">
          <TopBar />
          <SubscriptionBanner />
          <PullToRefresh>
            <main className="px-3 py-4 pb-24 sm:p-4 md:p-6 md:pb-6">
              <TarjetaInstalar />
              <div className="min-w-0">
                <FuncionDelPlan><Outlet /></FuncionDelPlan>
              </div>
            </main>
          </PullToRefresh>
        </div>
        <MobileBottomNav />
        <GuiaInstalar />
      </div>
    </SidebarProvider>
  );
}
