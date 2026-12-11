import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";

import "../../figma-app/styles.css";
import { AuthLayout } from "./AuthLayout";
import { PopupCancelledError } from "./errors";
import { useAuth } from "./useAuth";
import { loginSchema, zodFormResolver, type LoginFormValues } from "./validation";

function resolveSafeRedirect(state: unknown): string {
  if (typeof state === "object" && state !== null && "from" in state) {
    const candidate = (state as { from?: unknown }).from;
    if (
      typeof candidate === "string" &&
      candidate.startsWith("/") &&
      !candidate.startsWith("//") &&
      !candidate.startsWith("/login") &&
      !candidate.startsWith("/signup") &&
      !candidate.startsWith("/forgot-password")
    ) {
      return candidate;
    }
  }
  return "/app/overview";
}

export function LoginPage() {
  const { mode, status, error: contextError, signIn, signInWithGoogle } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTarget = resolveSafeRedirect(location.state);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [googlePendingCount, setGooglePendingCount] = useState(0);
  const isGoogleSubmitting = googlePendingCount > 0;

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodFormResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  });

  if (mode === "firebase" && status === "authenticated") {
    return <Navigate to={redirectTarget} replace />;
  }

  const onSubmit = handleSubmit(async (values) => {
    setSubmitError(null);
    if (mode === "dev") {
      navigate(redirectTarget, { replace: true });
      return;
    }
    try {
      await signIn(values.email, values.password);
      navigate(redirectTarget, { replace: true });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Đăng nhập không thành công.");
    }
  });

  const handleGoogleSignIn = async () => {
    setSubmitError(null);
    if (mode === "dev") {
      navigate(redirectTarget, { replace: true });
      return;
    }
    setGooglePendingCount((c) => c + 1);
    try {
      await signInWithGoogle();
      navigate(redirectTarget, { replace: true });
    } catch (err) {
      if (err instanceof PopupCancelledError) {
        return;
      }
      setSubmitError(err instanceof Error ? err.message : "Đăng nhập Google không thành công.");
    } finally {
      setGooglePendingCount((c) => Math.max(0, c - 1));
    }
  };

  const isFormLocked = isSubmitting || status === "loading";
  const activeError = submitError ?? contextError;

  return (
    <AuthLayout>
      <form
        className="fapp-card"
        style={{ width: "100%", maxWidth: 420 }}
        onSubmit={onSubmit}
        noValidate
      >
          <h1 className="fapp-heading" style={{ fontSize: 26 }}>
            Đăng nhập
          </h1>
          <p className="fapp-subheading" style={{ marginBottom: 24 }}>
            Đăng nhập để làm việc trong workspace của bạn.
          </p>

          {mode === "dev" && (
            <div
              role="status"
              style={{
                padding: "10px 12px",
                borderRadius: 8,
                background: "#eef2ff",
                color: "#3730a3",
                fontSize: 13,
                marginBottom: 16,
              }}
            >
              Đang chạy chế độ phát triển (<code>VITE_AUTH_MODE=dev</code>). Bạn có thể vào thẳng
              workspace hoặc chuyển sang <code>VITE_AUTH_MODE=firebase</code> để đăng nhập thật.
            </div>
          )}

          {activeError && (
            <div
              role="alert"
              style={{
                padding: "10px 12px",
                borderRadius: 8,
                background: "#fef2f2",
                border: "1px solid #fecaca",
                color: "#b91c1c",
                fontSize: 13,
                marginBottom: 16,
              }}
            >
              {activeError}
            </div>
          )}

          <div className="fapp-field-group">
            <label className="fapp-field-label" htmlFor="login-email">
              Email
            </label>
            <input
              id="login-email"
              className="fapp-input"
              type="email"
              autoComplete="email"
              placeholder="ban@donvi.gov.vn"
              {...register("email")}
            />
            {errors.email && (
              <p style={{ color: "#b91c1c", fontSize: 12.5, marginTop: 4 }}>
                {errors.email.message}
              </p>
            )}
          </div>

          <div className="fapp-field-group">
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "baseline",
              }}
            >
              <label className="fapp-field-label" htmlFor="login-pw">
                Mật khẩu
              </label>
              <Link
                to="/forgot-password"
                style={{ fontSize: 12.5, color: "#2563eb", fontWeight: 500 }}
              >
                Quên mật khẩu?
              </Link>
            </div>
            <input
              id="login-pw"
              className="fapp-input"
              type="password"
              autoComplete="current-password"
              placeholder="Tối thiểu 6 ký tự"
              {...register("password")}
            />
            {errors.password && (
              <p style={{ color: "#b91c1c", fontSize: 12.5, marginTop: 4 }}>
                {errors.password.message}
              </p>
            )}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 24 }}>
            <button
              type="submit"
              className="fapp-btn fapp-btn-primary"
              disabled={isFormLocked}
            >
              {isSubmitting ? "Đang đăng nhập…" : "Đăng nhập"}
            </button>

            <button
              type="button"
              className="fapp-btn fapp-btn-secondary"
              disabled={isFormLocked}
              onClick={() => void handleGoogleSignIn()}
            >
              {isGoogleSubmitting ? "Tiếp tục với Google (mở lại)" : "Tiếp tục với Google"}
            </button>

            {mode === "dev" && (
              <button
                type="button"
                className="fapp-btn fapp-btn-secondary"
                onClick={() => navigate(redirectTarget, { replace: true })}
              >
                Vào nhanh chế độ Dev
              </button>
            )}
          </div>

          <p style={{ fontSize: 13.5, color: "#475569", marginTop: 20, textAlign: "center" }}>
            Chưa có tài khoản?{" "}
            <Link to="/signup" style={{ color: "#2563eb", fontWeight: 600 }}>
              Đăng ký ngay
            </Link>
          </p>
      </form>
    </AuthLayout>
  );
}
