import { lazy, Suspense, useEffect, useState } from "react";
import { matchPath, Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { NotificationBell } from "./NotificationBell";
import { PageHeader } from "./PageHeader";
import { Sidebar } from "./Sidebar";
import { OverviewScreen } from "./screens/OverviewScreen";
import { AssignTaskScreen } from "./screens/AssignTaskScreen";
import { ProfileScreen } from "./screens/AccountScreens";
import { useAuth, userInitials } from "../features/auth/useAuth";
import { SkeletonList } from "../shared/ui";

const TemplateImportPage = lazy(async () => {
  const module = await import("../features/template-authoring/TemplateImportPage");
  return { default: module.TemplateImportPage };
});

const PresetsPage = lazy(async () => {
  const module = await import("../features/presets/PresetsPage");
  return { default: module.PresetsPage };
});

const PresetImportPage = lazy(async () => {
  const module = await import("../features/presets/PresetImportPage");
  return { default: module.PresetImportPage };
});

const PresetDetailPage = lazy(async () => {
  const module = await import("../features/presets/PresetDetailPage");
  return { default: module.PresetDetailPage };
});

const LibraryPage = lazy(async () => {
  const module = await import("../features/library/LibraryPage");
  return { default: module.LibraryPage };
});

const DraftEditorPage = lazy(async () => {
  const module = await import("../features/document-filling/DraftEditorPage");
  return { default: module.DraftEditorPage };
});

const WorkspacesPage = lazy(async () => {
  const module = await import("../features/workspaces/WorkspacesPage");
  return { default: module.WorkspacesPage };
});

const WorkspaceDetailPage = lazy(async () => {
  const module = await import("../features/workspaces/WorkspaceDetailPage");
  return { default: module.WorkspaceDetailPage };
});

const CreateTaskPage = lazy(async () => {
  const module = await import("../features/tasks/CreateTaskPage");
  return { default: module.CreateTaskPage };
});

const MyTasksPage = lazy(async () => {
  const module = await import("../features/tasks/MyTasksPage");
  return { default: module.MyTasksPage };
});

const TaskDetailPage = lazy(async () => {
  const module = await import("../features/tasks/TaskDetailPage");
  return { default: module.TaskDetailPage };
});

const SubmissionDetailPage = lazy(async () => {
  const module = await import("../features/submissions/SubmissionDetailPage");
  return { default: module.SubmissionDetailPage };
});

const InboxPage = lazy(async () => {
  const module = await import("../features/apply-inbox/InboxPage");
  return { default: module.InboxPage };
});

// Route keys keep unsaved editor state local to one template or Draft.
function TemplatePage() {
  const { templateId } = useParams();
  return <TemplateImportPage key={templateId ?? "new"} />;
}

function TemplateChecklistPage() {
  const { templateId } = useParams();
  return <TemplateImportPage key={`${templateId ?? "new"}:checklist`} initialTab="checklist" />;
}

function DraftPage() {
  const { draftId } = useParams();
  return <DraftEditorPage key={draftId} />;
}

function WorkspaceTaskForm() {
  const { workspaceId } = useParams();
  return <CreateTaskPage key={workspaceId} />;
}

function TaskPage() {
  const { taskId } = useParams();
  return <TaskDetailPage key={taskId} />;
}

interface PageMeta {
  title: string;
  sub?: string;
}

const META_BY_PATH: Record<string, PageMeta> = {
  "/app": { title: "Tổng quan" },
  "/app/overview": { title: "Tổng quan" },
  "/app/forms": { title: "Thư viện tài liệu" },
  "/app/workspaces": { title: "Không gian làm việc" },
  "/app/tasks": { title: "Việc của tôi" },
  "/app/tasks/assign": { title: "Giao việc" },
  "/app/presets/import": { title: "Import preset" },
  "/app/presets": { title: "Thư viện preset" },
  "/app/inbox": { title: "Thông báo" },
  "/app/profile": { title: "Hồ sơ cá nhân" },
};

function resolvePageMeta(pathname: string): PageMeta {
  if (META_BY_PATH[pathname]) return META_BY_PATH[pathname];
  if (matchPath("/app/presets/:presetId", pathname)) {
    return { title: "Chi tiết preset" };
  }
  if (matchPath("/app/workspaces/:workspaceId/tasks/new", pathname)) {
    return { title: "Giao việc mới" };
  }
  if (matchPath("/app/workspaces/:workspaceId", pathname)) {
    return { title: "Chi tiết Workspace" };
  }
  if (matchPath("/app/team", pathname)) return META_BY_PATH["/app/workspaces"];
  if (matchPath("/app/tasks/:taskId/submissions/:submissionId", pathname)) {
    return { title: "Chi tiết bài nộp" };
  }
  if (matchPath("/app/tasks/:taskId", pathname)) {
    return { title: "Chi tiết công việc" };
  }
  return META_BY_PATH["/app/overview"];
}

// The form pages (template authoring and Draft editing) render their own
// PageHeader because their title and actions come from page state, not route meta.
function pageOwnsHeader(pathname: string): boolean {
  return Boolean(
    matchPath("/app/forms/:templateId", pathname) ||
      matchPath("/app/forms/:templateId/checklist", pathname) ||
      matchPath("/app/drafts/:id", pathname),
  );
}

export function AppShell() {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const [profileOpen, setProfileOpen] = useState(false);
  const meta = resolvePageMeta(pathname);
  const avatarInitials = user ? userInitials(user.display_name) : "";
  const avatarTitle = user?.display_name ? `${user.display_name} - Hồ sơ cá nhân` : "Hồ sơ cá nhân";
  const editorRoute = pageOwnsHeader(pathname);
  const fixedEditorViewport = editorRoute && !matchPath("/app/forms/new", pathname);
  const wideGrid = pathname === "/app/forms" || pathname === "/app/presets";

  useEffect(() => {
    if (!profileOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setProfileOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [profileOpen]);

  return (
    <div className={`app-shell${fixedEditorViewport ? " is-editor-route" : ""}`} lang="vi">
      <Sidebar />

      <main className="app-main app-main-enter">
        {!editorRoute && (
          <PageHeader
            title={meta.title}
            sub={meta.sub}
            right={
              <>
                <NotificationBell key={user?.id ?? "anon"} currentTitle={meta.title} />
                <button
                  type="button"
                  className="app-avatar-link"
                  aria-haspopup="dialog"
                  aria-expanded={profileOpen}
                  title={avatarTitle}
                  onClick={() => setProfileOpen((open) => !open)}
                >
                  <span className={`app-avatar${user ? "" : " is-placeholder"}`}>{avatarInitials}</span>
                  {user?.display_name && <span className="app-avatar-name">{user.display_name}</span>}
                </button>
              </>
            }
          />
        )}

        {profileOpen && (
          <>
            <div
              className="app-profile-backdrop"
              aria-hidden="true"
              onMouseDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setProfileOpen(false);
              }}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setProfileOpen(false);
              }}
            />
            <div className="app-profile-popover" role="dialog" aria-label="Hồ sơ cá nhân">
              <ProfileScreen compact onClose={() => setProfileOpen(false)} />
            </div>
          </>
        )}

        <div className={`app-page-body${wideGrid ? " is-wide-grid" : ""}`}>
          <div key={pathname} className="app-page-enter">
            <Suspense fallback={<SkeletonList rows={5} label="Đang tải…" />}>
              <Routes>
                <Route index element={<OverviewScreen />} />
                <Route path="overview" element={<OverviewScreen />} />
                <Route path="forms" element={<LibraryPage />} />
                <Route path="forms/new" element={<TemplatePage />} />
                <Route path="forms/extract" element={<Navigate to="/app/forms/new" replace />} />
                <Route path="forms/config" element={<Navigate to="/app/forms" replace />} />
                <Route path="forms/checklist" element={<Navigate to="/app/forms" replace />} />
                <Route path="forms/finalize" element={<Navigate to="/app/forms" replace />} />
                <Route path="forms/:templateId/checklist" element={<TemplateChecklistPage />} />
                <Route path="forms/:templateId" element={<TemplatePage />} />
                <Route path="drafts/:draftId" element={<DraftPage />} />
                <Route path="workspaces" element={<WorkspacesPage />} />
                <Route path="workspaces/:workspaceId" element={<WorkspaceDetailPage />} />
                <Route path="workspaces/:workspaceId/tasks/new" element={<WorkspaceTaskForm />} />
                <Route path="tasks" element={<MyTasksPage />} />
                <Route path="tasks/assign" element={<AssignTaskScreen />} />
                <Route path="tasks/fill" element={<Navigate to="/app/tasks" replace />} />
                <Route path="tasks/check" element={<Navigate to="/app/tasks" replace />} />
                <Route path="tasks/export" element={<Navigate to="/app/tasks" replace />} />
                <Route
                  path="tasks/:taskId/submissions/:submissionId"
                  element={<SubmissionDetailPage />}
                />
                <Route path="tasks/:taskId" element={<TaskPage />} />
                <Route path="presets" element={<PresetsPage />} />
                <Route path="presets/import" element={<PresetImportPage />} />
                <Route path="presets/:presetId" element={<PresetDetailPage />} />
                {/* The group screen now lives inside each Workspace: keep old bookmarks working. */}
                <Route path="team" element={<Navigate to="/app/workspaces" replace />} />
                <Route path="inbox" element={<InboxPage />} />
                <Route path="workspace" element={<Navigate to="/app/workspaces" replace />} />
                <Route path="profile" element={<ProfileScreen />} />
                <Route path="*" element={<Navigate to="/app/overview" replace />} />
              </Routes>
            </Suspense>
          </div>
        </div>
      </main>
    </div>
  );
}

export default AppShell;
