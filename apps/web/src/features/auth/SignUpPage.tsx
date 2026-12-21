import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link, Navigate, useNavigate } from "react-router-dom";

import { AuthLayout } from "./AuthLayout";
import { PopupCancelledError } from "./errors";
import { GoogleMark } from "./GoogleMark";
import { useAuth } from "./useAuth";
import { signUpSchema, zodFormResolver, type SignUpFormValues } from "./validation";

export function SignUpPage() {
  const { mode, status, signUp, signInWithGoogle } = useAuth();
  const navigate = useNavigate();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [googlePendingCount, setGooglePendingCount] = useState(0);
  const isGoogleSubmitting = googlePendingCount > 0;

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SignUpFormValues>({
    resolver: zodFormResolver(signUpSchema),
    defaultValues: {
      displayName: "",
      email: "",
      password: "",
      confirmPassword: "",
    },
  });

  if (mode === "firebase" && status === "authenticated") {
    return <Navigate to="/app/overview" replace />;
  }

  const onSubmit = handleSubmit(async (values) => {
    setSubmitError(null);
    if (mode === "dev") {
      navigate("/app/overview", { replace: true });
      return;
    }
    try {
      await signUp(values.email, values.password, values.displayName);
      navigate("/app/overview", { replace: true });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Đăng ký không thành công.");
    }
  });

  const handleGoogleSignIn = async () => {
    setSubmitError(null);
    if (mode === "dev") {
      navigate("/app/overview", { replace: true });
      return;
    }
    setGooglePendingCount((c) => c + 1);
    try {
      await signInWithGoogle();
      navigate("/app/overview", { replace: true });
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

  return (
    <AuthLayout>
      <form className="app-card auth-card" onSubmit={onSubmit} noValidate>
        <h1 className="app-heading">Tạo tài khoản</h1>
        <p className="app-subheading">
          Đăng ký tài khoản mới để tham gia workspace và xử lý biểu mẫu.
        </p>

        {submitError && (
          <div className="auth-alert" role="alert">
            {submitError}
          </div>
        )}

        <div className="app-field-group">
          <label className="app-field-label" htmlFor="signup-name">
            Tên hiển thị
          </label>
          <input
            id="signup-name"
            className="app-input"
            type="text"
            autoComplete="name"
            placeholder="Nguyễn Văn A"
            aria-invalid={errors.displayName ? true : undefined}
            aria-describedby={errors.displayName ? "signup-name-error" : undefined}
            {...register("displayName")}
          />
          <p className="auth-field-error" id="signup-name-error">
            {errors.displayName?.message ?? ""}
          </p>
        </div>

        <div className="app-field-group">
          <label className="app-field-label" htmlFor="signup-email">
            Email
          </label>
          <input
            id="signup-email"
            className="app-input"
            type="email"
            autoComplete="email"
            placeholder="ban@donvi.gov.vn"
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={errors.email ? "signup-email-error" : undefined}
            {...register("email")}
          />
          <p className="auth-field-error" id="signup-email-error">
            {errors.email?.message ?? ""}
          </p>
        </div>

        <div className="app-field-group">
          <label className="app-field-label" htmlFor="signup-pw">
            Mật khẩu
          </label>
          <input
            id="signup-pw"
            className="app-input"
            type="password"
            autoComplete="new-password"
            placeholder="Tối thiểu 6 ký tự"
            aria-invalid={errors.password ? true : undefined}
            aria-describedby={errors.password ? "signup-pw-error" : undefined}
            {...register("password")}
          />
          <p className="auth-field-error" id="signup-pw-error">
            {errors.password?.message ?? ""}
          </p>
        </div>

        <div className="app-field-group">
          <label className="app-field-label" htmlFor="signup-confirm-pw">
            Xác nhận mật khẩu
          </label>
          <input
            id="signup-confirm-pw"
            className="app-input"
            type="password"
            autoComplete="new-password"
            placeholder="Nhập lại mật khẩu"
            aria-invalid={errors.confirmPassword ? true : undefined}
            aria-describedby={errors.confirmPassword ? "signup-confirm-pw-error" : undefined}
            {...register("confirmPassword")}
          />
          <p className="auth-field-error" id="signup-confirm-pw-error">
            {errors.confirmPassword?.message ?? ""}
          </p>
        </div>

        <div className="auth-actions">
          <button type="submit" className="app-btn app-btn-primary" disabled={isFormLocked}>
            {isSubmitting ? "Đang tạo tài khoản…" : "Đăng ký"}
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
        </div>

        <p className="auth-footer">
          Đã có tài khoản?{" "}
          <Link className="auth-link" to="/login">
            Đăng nhập
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}
