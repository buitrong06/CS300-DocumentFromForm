import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link } from "react-router-dom";

import { AuthLayout } from "./AuthLayout";
import { useAuth } from "./useAuth";
import {
  forgotPasswordSchema,
  zodFormResolver,
  type ForgotPasswordFormValues,
} from "./validation";

export function ForgotPasswordPage() {
  const { mode, resetPassword } = useAuth();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [sentToEmail, setSentToEmail] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordFormValues>({
    resolver: zodFormResolver(forgotPasswordSchema),
    defaultValues: { email: "" },
  });

  const onSubmit = handleSubmit(async (values) => {
    setSubmitError(null);
    setSentToEmail(null);
    if (mode === "dev") {
      setSentToEmail(values.email);
      return;
    }
    try {
      await resetPassword(values.email);
      setSentToEmail(values.email);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Không thể gửi yêu cầu đặt lại mật khẩu.",
      );
    }
  });

  return (
    <AuthLayout>
      <form className="app-card auth-card" onSubmit={onSubmit} noValidate>
        <h1 className="app-heading">Quên mật khẩu</h1>
        <p className="app-subheading">
          Nhập email tài khoản của bạn để nhận liên kết đặt lại mật khẩu.
        </p>

        {submitError && (
          <div className="auth-alert" role="alert">
            {submitError}
          </div>
        )}

        {sentToEmail && (
          <div className="auth-success" role="status">
            Nếu tài khoản <strong>{sentToEmail}</strong> tồn tại trong hệ thống, liên kết đặt lại
            mật khẩu đã được gửi. Vui lòng kiểm tra hộp thư (kể cả mục Spam).
          </div>
        )}

        <div className="app-field-group">
          <label className="app-field-label" htmlFor="reset-email">
            Email
          </label>
          <input
            id="reset-email"
            className="app-input"
            type="email"
            autoComplete="email"
            placeholder="ban@donvi.gov.vn"
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={errors.email ? "reset-email-error" : undefined}
            {...register("email")}
          />
          <p className="auth-field-error" id="reset-email-error">
            {errors.email?.message ?? ""}
          </p>
        </div>

        <div className="auth-actions">
          <button type="submit" className="app-btn app-btn-primary" disabled={isSubmitting}>
            {isSubmitting ? "Đang gửi yêu cầu…" : "Gửi liên kết đặt lại mật khẩu"}
          </button>
        </div>

        <p className="auth-footer">
          <Link className="auth-link" to="/login">
            Quay lại đăng nhập
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}
