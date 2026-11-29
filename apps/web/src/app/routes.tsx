import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";

import { FigmaApp } from "../figma-app/FigmaApp";

const PrototypeApp = lazy(async () => {
  const module = await import("../prototype/PrototypeApp");
  return { default: module.PrototypeApp };
});

function LegacyDocumentRoute({ section }: { section: "forms" | "drafts" }) {
  const { id } = useParams();
  const { search, hash } = useLocation();
  return <Navigate to={{ pathname: `/app/${section}/${id}`, search, hash }} replace />;
}

export function AppRoutes() {
  return (
    <Suspense fallback={<p className="route-loading">Đang tải…</p>}>
      <Routes>
        <Route path="/library" element={<Navigate to="/app/forms" replace />} />
        <Route path="/templates/new" element={<Navigate to="/app/forms/new" replace />} />
        <Route path="/templates/import" element={<Navigate to="/app/forms/new" replace />} />
        <Route path="/templates/:id" element={<LegacyDocumentRoute section="forms" />} />
        <Route path="/drafts/:id" element={<LegacyDocumentRoute section="drafts" />} />
        <Route path="/prototype" element={<PrototypeApp />} />
        <Route path="/app/*" element={<FigmaApp />} />
        <Route path="*" element={<Navigate to="/app/forms/new" replace />} />
      </Routes>
    </Suspense>
  );
}
