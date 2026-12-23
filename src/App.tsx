import { useEffect, useRef } from "react";
import { useUIStore } from "./store/ui-store.js";
import { installFetchInterceptor } from "./lib/fetch-interceptor.js";
import { useNotificationPolling } from "./hooks/useNotificationPolling.js";
import { Sidebar } from "./components/layout/Sidebar.js";
import { Navbar } from "./components/layout/Navbar.js";
import { LoginView } from "./components/views/LoginView.js";
import { RegisterView } from "./components/views/RegisterView.js";
import { DashboardView } from "./components/views/DashboardView.js";
import { ProjectsView } from "./components/views/ProjectsView.js";
import { ProjectDetailsView } from "./components/views/ProjectDetailsView.js";
import { TasksListView } from "./components/views/TasksListView.js";
import { TaskDetailsView } from "./components/views/TaskDetailsView.js";
import { TeamsView } from "./components/views/TeamsView.js";
import { UsersApprovalView } from "./components/views/UsersApprovalView.js";
import { NotificationsView } from "./components/views/NotificationsView.js";
import TrashBinView from "./components/views/TrashBinView.js";
import { Feedback } from "./components/ui/Feedback.js";
import { ToastNotificationManager } from "./components/layout/ToastNotificationManager.js";
import { ActivityLogView } from "./components/views/ActivityLogView.js";
import { JoinView } from "./components/views/JoinView.js";
import { WorkspacesView } from "./components/views/WorkspacesView.js";
import { invitationInAddress } from "./lib/workspace.js";
import { mayBeSignedIn } from "./lib/session.js";
import { ForgotPasswordView } from "./components/views/ForgotPasswordView.js";

installFetchInterceptor();

export default function App() {
  const user = useUIStore((s) => s.user);
  const currentPath = useUIStore((s) => s.currentPath);
  const setSession = useUIStore((s) => s.setSession);

  useNotificationPolling();

  useEffect(() => {
    if (!mayBeSignedIn()) return;
    fetch("/api/auth/session", { credentials: "include" })
      .then((r) => {
        if (r.ok) return r.json().then((d) => setSession(d.user, d.workspace));

        if (r.status === 401 || r.status === 403) {
          localStorage.removeItem("projectflow_user");
          localStorage.removeItem("projectflow_token");
          setSession(null);
          return;
        }
      })
      .catch(() => {
      });
  }, [setSession]);

  useEffect(() => {
    const prevent = (e: DragEvent) => e.preventDefault();
    window.addEventListener("dragover", prevent, false);
    window.addEventListener("drop", prevent, false);
    return () => {
      window.removeEventListener("dragover", prevent);
      window.removeEventListener("drop", prevent);
    };
  }, []);

  // A new page starts at its top.
  const main = useRef<HTMLElement>(null);
  useEffect(() => { main.current?.scrollTo(0, 0); }, [currentPath]);

  if (!user) {
    if (currentPath === "forgot-password" || currentPath === "reset-password") return <ForgotPasswordView />;
    return currentPath === "register" ? <RegisterView /> : <LoginView />;
  }

  if (currentPath === "register" && invitationInAddress()) return <JoinView token={invitationInAddress()} />;
  if (currentPath === "login" || currentPath === "register") {
    window.location.hash = "#/dashboard";
    return <DashboardView />;
  }

  const renderView = () => {
    switch (currentPath) {
      case "dashboard": return <DashboardView />;
      case "projects": return <ProjectsView />;
      case "tasks": return <TasksListView />;
      case "teams": return <TeamsView />;
      case "users": return <UsersApprovalView />;
      case "notifications": return <NotificationsView />;
      case "trash": return <TrashBinView />;
      case "workspaces": return <WorkspacesView />;
      case "activity": return <ActivityLogView />;
      default: {
        const proj = currentPath.match(/^projects\/(.+)$/);
        if (proj) return <ProjectDetailsView projectId={proj[1]} />;
        const task = currentPath.match(/^tasks\/(.+)$/);
        if (task) return <TaskDetailsView taskId={task[1]} />;
        return <DashboardView />;
      }
    }
  };

  return (
    <div className="flex h-dvh overflow-hidden">
      <a href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }} className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-control focus:bg-surface focus:px-4 focus:py-2 focus:font-medium">Skip to content</a>
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Navbar />
        <main id="main" ref={main} tabIndex={-1} className="flex-1 overflow-y-auto px-4 py-6 pb-16 sm:p-[30px]">
          <div key={currentPath} className="mx-auto max-w-[1100px] animate-rise">{renderView()}</div>
        </main>
      </div>
      <ToastNotificationManager />
      <Feedback />
    </div>
  );
}
