import { Suspense } from "react";
import { Navigate, Route, Routes, useParams } from "react-router-dom";

import { ForgotPasswordPage } from "../features/auth/ForgotPasswordPage";
import { LoginPage } from "../features/auth/LoginPage";
import { RequireAuth } from "../features/auth/RequireAuth";
import { SignUpPage } from "../features/auth/SignUpPage";
import { useAuth } from "../features/auth/useAuth";
import { SkeletonList } from "../shared/ui";
import { AppShell } from "./AppShell";
import { LegacyRedirect } from "./LegacyRedirect";

function LegacyDocumentRoute({ section }: { section: "forms" | "drafts" }) {
  const { id } = useParams();
  return <LegacyRedirect to={`/app/${section}/${id}`} />;
}

function DefaultEntryRedirect() {
  const { mode, status } = useAuth();
  if (mode === "firebase") {
    if (status === "loading") {
      return <SkeletonList rows={4} label="Đang xác thực phiên đăng nhập…" />;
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
    <Suspense fallback={<SkeletonList rows={5} label="Đang tải…" />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignUpPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/app/login" element={<LegacyRedirect to="/login" />} />
        <Route path="/library" element={<LegacyRedirect to="/app/forms" />} />
        <Route path="/templates/new" element={<LegacyRedirect to="/app/forms/new" />} />
        <Route path="/templates/import" element={<LegacyRedirect to="/app/forms/new" />} />
        <Route path="/templates/:id" element={<LegacyDocumentRoute section="forms" />} />
        <Route path="/drafts/:id" element={<LegacyDocumentRoute section="drafts" />} />
        <Route
          path="/app/*"
          element={
            <RequireAuth>
              <AppShell />
            </RequireAuth>
          }
        />
        <Route path="*" element={<DefaultEntryRedirect />} />
      </Routes>
    </Suspense>
  );
}
