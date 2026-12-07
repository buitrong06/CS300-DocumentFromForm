import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";

import { ForgotPasswordPage } from "../features/auth/ForgotPasswordPage";
import { LoginPage } from "../features/auth/LoginPage";
import { RequireAuth } from "../features/auth/RequireAuth";
import { SignUpPage } from "../features/auth/SignUpPage";
import { useAuth } from "../features/auth/useAuth";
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

function DefaultEntryRedirect() {
  const { mode, status } = useAuth();
  if (mode === "firebase") {
    if (status === "loading") {
      return (
        <p className="route-loading" role="status">
          Đang xác thực phiên đăng nhập…
        </p>
      );
    }
    if (status === "anonymous") {
      return <Navigate to="/login" replace />;
    }
    return <Navigate to="/app/overview" replace />;
  }
  return <Navigate to="/app/forms/new" replace />;
}

export function AppRoutes() {
  return (
    <Suspense fallback={<p className="route-loading">Đang tải…</p>}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignUpPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/app/login" element={<Navigate to="/login" replace />} />
        <Route path="/library" element={<Navigate to="/app/forms" replace />} />
        <Route path="/templates/new" element={<Navigate to="/app/forms/new" replace />} />
        <Route path="/templates/import" element={<Navigate to="/app/forms/new" replace />} />
        <Route path="/templates/:id" element={<LegacyDocumentRoute section="forms" />} />
        <Route path="/drafts/:id" element={<LegacyDocumentRoute section="drafts" />} />
        <Route path="/prototype" element={<PrototypeApp />} />
        <Route
          path="/app/*"
          element={
            <RequireAuth>
              <FigmaApp />
            </RequireAuth>
          }
        />
        <Route path="*" element={<DefaultEntryRedirect />} />
      </Routes>
    </Suspense>
  );
}
