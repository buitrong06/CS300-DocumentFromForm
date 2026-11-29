import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useParams } from "react-router-dom";

import { FigmaApp } from "../figma-app/FigmaApp";

const TemplateImportPage = lazy(async () => {
  const module = await import("../features/template-authoring/TemplateImportPage");
  return { default: module.TemplateImportPage };
});
const DraftEditorPage = lazy(async () => {
  const module = await import("../features/document-filling/DraftEditorPage");
  return { default: module.DraftEditorPage };
});
const LibraryPage = lazy(async () => {
  const module = await import("../features/library/LibraryPage");
  return { default: module.LibraryPage };
});
const WorkspaceListPage = lazy(async () => {
  const module = await import("../features/workspaces/WorkspaceListPage");
  return { default: module.WorkspaceListPage };
});
const WorkspacePage = lazy(async () => {
  const module = await import("../features/workspaces/WorkspacePage");
  return { default: module.WorkspacePage };
});
const PrototypeApp = lazy(async () => {
  const module = await import("../prototype/PrototypeApp");
  return { default: module.PrototypeApp };
});

function TemplateRoute() {
  const { templateId } = useParams();
  return <TemplateImportPage key={templateId ?? "new"} />;
}

function DraftRoute() {
  const { draftId } = useParams();
  return <DraftEditorPage key={draftId} />;
}

function WorkspaceRoute() {
  const { workspaceId } = useParams();
  return workspaceId ? <WorkspacePage key={workspaceId} workspaceId={workspaceId} /> : null;
}

function LegacyTemplateRoute() {
  const { templateId } = useParams();
  return <Navigate to={`/app/forms/${templateId}`} replace />;
}

function LegacyDraftRoute() {
  const { draftId } = useParams();
  return <Navigate to={`/app/drafts/${draftId}`} replace />;
}

export function AppRoutes() {
  return (
    <Suspense fallback={<p className="route-loading">Đang tải…</p>}>
      <Routes>
        <Route path="/app" element={<FigmaApp />}>
          <Route index element={<Navigate to="forms" replace />} />
          <Route path="forms" element={<LibraryPage />} />
          <Route path="forms/new" element={<TemplateRoute />} />
          <Route path="forms/extract" element={<Navigate to="/app/forms/new" replace />} />
          <Route path="forms/config" element={<Navigate to="/app/forms" replace />} />
          <Route path="forms/checklist" element={<Navigate to="/app/forms" replace />} />
          <Route path="forms/finalize" element={<Navigate to="/app/forms" replace />} />
          <Route path="forms/:templateId" element={<TemplateRoute />} />
          <Route path="drafts/:draftId" element={<DraftRoute />} />
          <Route path="workspace" element={<WorkspaceListPage />} />
          <Route path="workspaces/:workspaceId" element={<WorkspaceRoute />} />
          <Route path="workspaces/:workspaceId/drafts/:draftId" element={<DraftRoute />} />
          <Route path="tasks/*" element={<Navigate to="/app/workspace" replace />} />
          <Route path="overview" element={<Navigate to="/app/workspace" replace />} />
          <Route path="team" element={<Navigate to="/app/workspace" replace />} />
          <Route path="*" element={<Navigate to="/app/forms" replace />} />
        </Route>
        <Route path="/library" element={<Navigate to="/app/forms" replace />} />
        <Route path="/templates/new" element={<Navigate to="/app/forms/new" replace />} />
        <Route path="/templates/import" element={<Navigate to="/app/forms/new" replace />} />
        <Route path="/templates/:templateId" element={<LegacyTemplateRoute />} />
        <Route path="/drafts/:draftId" element={<LegacyDraftRoute />} />
        <Route path="/prototype" element={<PrototypeApp />} />
        <Route path="*" element={<Navigate to="/app/forms/new" replace />} />
      </Routes>
    </Suspense>
  );
}
