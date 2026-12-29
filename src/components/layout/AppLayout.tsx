import { lazy, Suspense, useEffect } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { SidebarProvider } from "@/components/ui/sidebar";
import { AppSidebar } from "./AppSidebar";
import { AppHeader } from "./AppHeader";
import { ErrorBoundary } from "@/components/ErrorBoundary";

const AiAgentChat = lazy(() => import("@/components/AiAgentChat").then((module) => ({ default: module.AiAgentChat })));

export default function AppLayout() {
  const { pathname } = useLocation();
  const isGeoWorkspace = pathname === "/geo";
  useEffect(() => { window.scrollTo({ top: 0, behavior: "instant" }); }, [pathname]);

  return (
    <SidebarProvider>
      <a href="#main-content" className="sr-only z-[100] rounded-md bg-primary px-4 py-3 text-primary-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-4">
        Skip to content
      </a>
      <div className={`flex w-full bg-background ${isGeoWorkspace ? "h-[100dvh] overflow-hidden" : "min-h-screen"}`}>
        {!isGeoWorkspace && <AppSidebar />}
        <div className="relative flex min-w-0 flex-1 flex-col">
          {!isGeoWorkspace && <AppHeader />}
          <main
            id="main-content"
            tabIndex={-1}
            className={`min-w-0 flex-1 outline-none ${isGeoWorkspace ? "min-h-0 overflow-hidden p-0" : "pb-20 md:pb-0"}`}
          >
            <ErrorBoundary key={pathname}><Outlet /></ErrorBoundary>
          </main>
          {!isGeoWorkspace && <Suspense fallback={null}><AiAgentChat /></Suspense>}
        </div>
      </div>
    </SidebarProvider>
  );
}
