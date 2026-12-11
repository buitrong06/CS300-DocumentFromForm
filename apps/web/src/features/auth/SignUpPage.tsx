import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link, Navigate, useNavigate } from "react-router-dom";

import "../../figma-app/styles.css";
import { AuthLayout } from "./AuthLayout";
import { PopupCancelledError } from "./errors";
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
      <form
        className="fapp-card"
        style={{ width: "100%", maxWidth: 420 }}
        onSubmit={onSubmit}
        noValidate
      >
          <h1 className="fapp-heading" style={{ fontSize: 26 }}>
            Tạo tài khoản
          </h1>
          <p className="fapp-subheading" style={{ marginBottom: 24 }}>
            Đăng ký tài khoản mới để tham gia workspace và xử lý biểu mẫu.
          </p>

          {submitError && (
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
              {submitError}
            </div>
          )}

          <div className="fapp-field-group">
            <label className="fapp-field-label" htmlFor="signup-name">
              Tên hiển thị
            </label>
            <input
              id="signup-name"
              className="fapp-input"
              type="text"
              autoComplete="name"
              placeholder="Nguyễn Văn A"
              {...register("displayName")}
            />
            {errors.displayName && (
              <p style={{ color: "#b91c1c", fontSize: 12.5, marginTop: 4 }}>
                {errors.displayName.message}
              </p>
            )}
          </div>

          <div className="fapp-field-group">
            <label className="fapp-field-label" htmlFor="signup-email">
              Email
            </label>
            <input
              id="signup-email"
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
            <label className="fapp-field-label" htmlFor="signup-pw">
              Mật khẩu
            </label>
            <input
              id="signup-pw"
              className="fapp-input"
              type="password"
              autoComplete="new-password"
              placeholder="Tối thiểu 6 ký tự"
              {...register("password")}
            />
            {errors.password && (
              <p style={{ color: "#b91c1c", fontSize: 12.5, marginTop: 4 }}>
                {errors.password.message}
              </p>
            )}
          </div>

          <div className="fapp-field-group">
            <label className="fapp-field-label" htmlFor="signup-confirm-pw">
              Xác nhận mật khẩu
            </label>
            <input
              id="signup-confirm-pw"
              className="fapp-input"
              type="password"
              autoComplete="new-password"
              placeholder="Nhập lại mật khẩu"
              {...register("confirmPassword")}
            />
            {errors.confirmPassword && (
              <p style={{ color: "#b91c1c", fontSize: 12.5, marginTop: 4 }}>
                {errors.confirmPassword.message}
              </p>
            )}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 24 }}>
            <button
              type="submit"
              className="fapp-btn fapp-btn-primary"
              disabled={isFormLocked}
            >
              {isSubmitting ? "Đang tạo tài khoản…" : "Đăng ký"}
            </button>

            <button
              type="button"
              className="fapp-btn fapp-btn-secondary"
              disabled={isFormLocked}
              onClick={() => void handleGoogleSignIn()}
            >
              {isGoogleSubmitting ? "Tiếp tục với Google (mở lại)" : "Tiếp tục với Google"}
            </button>
          </div>

          <p style={{ fontSize: 13.5, color: "#475569", marginTop: 20, textAlign: "center" }}>
            Đã có tài khoản?{" "}
            <Link to="/login" style={{ color: "#2563eb", fontWeight: 600 }}>
              Đăng nhập
            </Link>
          </p>
      </form>
    </AuthLayout>
  );
}
