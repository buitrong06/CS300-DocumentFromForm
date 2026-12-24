import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";

import { AuthLayout } from "./AuthLayout";
import { PopupCancelledError } from "./errors";
import { GoogleMark } from "./GoogleMark";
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
      <form className="app-card auth-card" onSubmit={onSubmit} noValidate>
        <h1 className="app-heading">Đăng nhập</h1>
        <p className="app-subheading">Đăng nhập để làm việc trong workspace của bạn.</p>

        {mode === "dev" && (
          <div className="auth-dev-note" role="status">
            Chế độ phát triển — có thể vào workspace ngay.
            <details>
              <summary>Chi tiết môi trường local</summary>
              <code>VITE_AUTH_MODE=dev</code>
              {" · "}
              chuyển sang <code>VITE_AUTH_MODE=firebase</code> để đăng nhập thật.
            </details>
          </div>
        )}

        {activeError && (
          <div className="auth-alert" role="alert">
            {activeError}
          </div>
        )}

        <div className="app-field-group">
          <label className="app-field-label" htmlFor="login-email">
            Email
          </label>
          <input
            id="login-email"
            className="app-input"
            type="email"
            autoComplete="email"
            placeholder="ban@donvi.gov.vn"
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={errors.email ? "login-email-error" : undefined}
            {...register("email")}
          />
          <p className="auth-field-error" id="login-email-error">
            {errors.email?.message ?? ""}
          </p>
        </div>

        <div className="app-field-group">
          <div className="auth-password-row">
            <label className="app-field-label" htmlFor="login-pw">
              Mật khẩu
            </label>
            <Link className="auth-link auth-link-quiet" to="/forgot-password">
              Quên mật khẩu?
            </Link>
          </div>
          <input
            id="login-pw"
            className="app-input"
            type="password"
            autoComplete="current-password"
            placeholder="Tối thiểu 6 ký tự"
            aria-invalid={errors.password ? true : undefined}
            aria-describedby={errors.password ? "login-pw-error" : undefined}
            {...register("password")}
          />
          <p className="auth-field-error" id="login-pw-error">
            {errors.password?.message ?? ""}
          </p>
        </div>

        <div className="auth-actions">
          <button type="submit" className="app-btn app-btn-primary" disabled={isFormLocked}>
            {isSubmitting ? "Đang đăng nhập…" : "Đăng nhập"}
          </button>

          <div className="auth-divider" role="separator">
            hoặc
          </div>

          <button
            type="button"
            className="app-btn app-btn-secondary"
            disabled={isFormLocked}
            onClick={() => void handleGoogleSignIn()}
          >
            <GoogleMark />
            {isGoogleSubmitting ? "Tiếp tục với Google (mở lại)" : "Tiếp tục với Google"}
          </button>

          {mode === "dev" && (
            <button
              type="button"
              className="app-btn app-btn-ghost"
              onClick={() => navigate(redirectTarget, { replace: true })}
            >
              Vào nhanh chế độ Dev
            </button>
          )}
        </div>

        <p className="auth-footer">
          Chưa có tài khoản?{" "}
          <Link className="auth-link" to="/signup">
            Đăng ký ngay
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}
