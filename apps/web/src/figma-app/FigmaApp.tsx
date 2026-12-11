import { lazy, Suspense, useState } from 'react';
import { Link, matchPath, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { Sidebar } from './components/Sidebar';
import {
  INITIAL_FILL_VALUES,
  type FillDocumentValues,
} from './state';
import { OverviewScreen } from './screens/OverviewScreen';
import { AssignTaskScreen } from './screens/AssignTaskScreen';
import { FormFillingScreen } from './screens/FormFillingScreen';
import { ContentCheckResultScreen } from './screens/ContentCheckResultScreen';
import { ExportDocumentScreen } from './screens/ExportDocumentScreen';
import { PresetsScreen } from './screens/PresetsScreen';
import { TeamScreen } from './screens/TeamScreen';
import { ProfileScreen, WorkspaceScreen } from './screens/AccountScreens';
import { useAuth, userInitials } from '../features/auth/useAuth';
import './styles.css';
import './pa04.css';

const TemplateImportPage = lazy(async () => {
  const module = await import('../features/template-authoring/TemplateImportPage');
  return { default: module.TemplateImportPage };
});

const LibraryPage = lazy(async () => {
  const module = await import('../features/library/LibraryPage');
  return { default: module.LibraryPage };
});

const DraftEditorPage = lazy(async () => {
  const module = await import('../features/document-filling/DraftEditorPage');
  return { default: module.DraftEditorPage };
});

const WorkspacesPage = lazy(async () => {
  const module = await import('../features/workspaces/WorkspacesPage');
  return { default: module.WorkspacesPage };
});

const WorkspaceDetailPage = lazy(async () => {
  const module = await import('../features/workspaces/WorkspaceDetailPage');
  return { default: module.WorkspaceDetailPage };
});

const CreateTaskPage = lazy(async () => {
  const module = await import('../features/tasks/CreateTaskPage');
  return { default: module.CreateTaskPage };
});

const MyTasksPage = lazy(async () => {
  const module = await import('../features/tasks/MyTasksPage');
  return { default: module.MyTasksPage };
});

const TaskDetailPage = lazy(async () => {
  const module = await import('../features/tasks/TaskDetailPage');
  return { default: module.TaskDetailPage };
});

const SubmissionDetailPage = lazy(async () => {
  const module = await import('../features/submissions/SubmissionDetailPage');
  return { default: module.SubmissionDetailPage };
});

const InboxPage = lazy(async () => {
  const module = await import('../features/apply-inbox/InboxPage');
  return { default: module.InboxPage };
});

// Route keys keep unsaved editor state local to one template or Draft.
function TemplatePage() {
  const { templateId } = useParams();
  return <TemplateImportPage key={templateId ?? 'new'} />;
}

function DraftPage() {
  const { draftId } = useParams();
  return <DraftEditorPage key={draftId} />;
}

interface PageMeta {
  breadcrumb: string;
  title: string;
  sub?: string;
}

const META_BY_PATH: Record<string, PageMeta> = {
  '/app': { breadcrumb: 'Workspace / Tổng quan', title: 'Tổng quan người giao', sub: 'Theo dõi tiến độ người nhận, hạn nộp, bài nộp lỗi và phản hồi.' },
  '/app/overview': { breadcrumb: 'Workspace / Tổng quan', title: 'Tổng quan người giao', sub: 'Theo dõi tiến độ người nhận, hạn nộp, bài nộp lỗi và phản hồi.' },
  '/app/workspaces': { breadcrumb: 'Không gian làm việc', title: 'Không gian làm việc', sub: 'Quản lý Workspace, thành viên và công việc được giao.' },
  '/app/tasks': { breadcrumb: 'Công việc / Việc của tôi', title: 'Việc của tôi', sub: 'Theo dõi các công việc được giao và tiến độ nộp bài.' },
  '/app/tasks/assign': { breadcrumb: 'Công việc / Giao việc', title: 'Giao việc', sub: 'Gửi biểu mẫu kèm bộ tài liệu cho người nhận.' },
  '/app/tasks/fill': { breadcrumb: 'Công việc / Điền biểu mẫu', title: 'Điền biểu mẫu' },
  '/app/tasks/check': { breadcrumb: 'Không gian làm việc / Kết quả kiểm tra', title: 'Kết quả kiểm tra nội dung', sub: 'Xem lỗi xác định, cảnh báo ngữ nghĩa và bằng chứng cho từng kết quả.' },
  '/app/tasks/export': { breadcrumb: 'Không gian làm việc / Xuất tài liệu', title: 'Xuất tài liệu', sub: 'Chọn định dạng và tải tài liệu đã được kiểm tra.' },
  '/app/presets': { breadcrumb: 'Workspace / Preset', title: 'Thư viện preset', sub: 'Quy chuẩn định dạng để tạo mẫu và dựng file xuất.' },
  '/app/team': { breadcrumb: 'Workspace / Nhóm', title: 'Nhóm và workspace', sub: 'Giao việc, trao đổi và theo dõi tài liệu trong workspace.' },
  '/app/inbox': { breadcrumb: 'Thông báo', title: 'Thông báo', sub: 'Cập nhật giao việc, bài nộp, duyệt, hủy việc và thảo luận.' },
  '/app/workspace': { breadcrumb: 'Tài khoản / Workspace', title: 'Chọn workspace', sub: 'Chọn nơi bạn muốn làm việc.' },
  '/app/profile': { breadcrumb: 'Tài khoản / Hồ sơ', title: 'Hồ sơ cá nhân', sub: 'Quản lý thông tin tài khoản và workspace.' },
};

function resolvePageMeta(pathname: string): PageMeta {
  if (META_BY_PATH[pathname]) return META_BY_PATH[pathname];
  if (matchPath('/app/workspaces/:workspaceId/tasks/new', pathname)) {
    return { breadcrumb: 'Không gian làm việc / Giao việc', title: 'Giao việc mới' };
  }
  if (matchPath('/app/workspaces/:workspaceId', pathname)) {
    return { breadcrumb: 'Không gian làm việc / Chi tiết', title: 'Chi tiết Workspace' };
  }
  if (matchPath('/app/tasks/:taskId/submissions/:submissionId', pathname)) {
    return { breadcrumb: 'Công việc / Bài nộp', title: 'Chi tiết bài nộp' };
  }
  if (matchPath('/app/tasks/:taskId', pathname)) {
    return { breadcrumb: 'Công việc / Chi tiết', title: 'Chi tiết công việc' };
  }
  return META_BY_PATH['/app/overview'];
}

export function FigmaApp() {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const [fillValues, setFillValues] = useState<FillDocumentValues>(INITIAL_FILL_VALUES);
  const [toast, setToast] = useState<{ title: string; detail: string } | null>(null);

  const notify = (title: string, detail: string) => {
    setToast({ title, detail });
    setTimeout(() => setToast(null), 3500);
  };

  const isPA04 = Boolean(matchPath('/app/forms/*', pathname) || matchPath('/app/drafts/:id', pathname));
  const meta = resolvePageMeta(pathname);
  const avatarInitials = userInitials(user?.display_name);
  const avatarTitle = user?.display_name
    ? `${user.display_name} · Hồ sơ cá nhân`
    : 'Hồ sơ cá nhân';

  return (
    <div className={isPA04 ? 'fapp-shell fapp-pa04' : 'fapp-shell'} lang="vi">
      <Sidebar />

      <main className="fapp-main">
        {!isPA04 && (
          <header className="fapp-page-header">
            <div>
              <div className="fapp-breadcrumb">{meta.breadcrumb}</div>
              <h1 className="fapp-heading">{meta.title}</h1>
              {meta.sub && <p className="fapp-subheading">{meta.sub}</p>}
            </div>

            <div className="fapp-header-right">
              <Link to="/app/profile" className="fapp-avatar" title={avatarTitle}>
                {avatarInitials}
              </Link>
            </div>
          </header>
        )}

        <div className="fapp-page-body">
          <Suspense fallback={<p role="status">Đang tải…</p>}>
            <Routes>
              <Route index element={<OverviewScreen />} />
              <Route path="overview" element={<OverviewScreen />} />
              <Route path="forms" element={<LibraryPage />} />
              <Route path="forms/new" element={<TemplatePage />} />
              <Route path="forms/extract" element={<Navigate to="/app/forms/new" replace />} />
              <Route path="forms/config" element={<Navigate to="/app/forms" replace />} />
              <Route path="forms/checklist" element={<Navigate to="/app/forms" replace />} />
              <Route path="forms/finalize" element={<Navigate to="/app/forms" replace />} />
              <Route path="forms/:templateId" element={<TemplatePage />} />
              <Route path="drafts/:draftId" element={<DraftPage />} />
              <Route path="workspaces" element={<WorkspacesPage />} />
              <Route path="workspaces/:workspaceId" element={<WorkspaceDetailPage />} />
              <Route path="workspaces/:workspaceId/tasks/new" element={<CreateTaskPage />} />
              <Route path="tasks" element={<MyTasksPage />} />
              <Route path="tasks/assign" element={<AssignTaskScreen />} />
              <Route
                path="tasks/fill"
                element={
                  <FormFillingScreen
                    values={fillValues}
                    onChange={(patch) => setFillValues((prev) => ({ ...prev, ...patch }))}
                    onNotify={notify}
                  />
                }
              />
              <Route path="tasks/check" element={<ContentCheckResultScreen values={fillValues} />} />
              <Route
                path="tasks/export"
                element={<ExportDocumentScreen values={fillValues} onNotify={notify} />}
              />
              <Route path="tasks/:taskId/submissions/:submissionId" element={<SubmissionDetailPage />} />
              <Route path="tasks/:taskId" element={<TaskDetailPage />} />
              <Route path="presets" element={<PresetsScreen />} />
              <Route path="team" element={<TeamScreen onNotify={notify} />} />
              <Route path="inbox" element={<InboxPage />} />
              <Route path="workspace" element={<WorkspaceScreen />} />
              <Route path="profile" element={<ProfileScreen />} />
              <Route path="*" element={<Navigate to="/app/overview" replace />} />
            </Routes>
          </Suspense>
        </div>
      </main>

      {toast && (
        <div className="fapp-toast" role="status">
          <div style={{ fontSize: 14, fontWeight: 700, color: '#111827', marginBottom: 4 }}>{toast.title}</div>
          <div style={{ fontSize: 13, color: '#64748b' }}>{toast.detail}</div>
        </div>
      )}
    </div>
  );
}

export default FigmaApp;
