import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link } from "react-router-dom";

import "../../figma-app/styles.css";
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
      <form
        className="fapp-card"
        style={{ width: "100%", maxWidth: 420 }}
        onSubmit={onSubmit}
        noValidate
      >
          <h1 className="fapp-heading" style={{ fontSize: 26 }}>
            Quên mật khẩu
          </h1>
          <p className="fapp-subheading" style={{ marginBottom: 24 }}>
            Nhập email tài khoản của bạn để nhận liên kết đặt lại mật khẩu.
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

          {sentToEmail && (
            <div
              role="status"
              style={{
                padding: "10px 12px",
                borderRadius: 8,
                background: "#ecfdf5",
                border: "1px solid #a7f3d0",
                color: "#065f46",
                fontSize: 13,
                marginBottom: 16,
              }}
            >
              Nếu tài khoản <strong>{sentToEmail}</strong> tồn tại trong hệ thống, liên kết đặt lại
              mật khẩu đã được gửi. Vui lòng kiểm tra hộp thư (kể cả mục Spam).
            </div>
          )}

          <div className="fapp-field-group">
            <label className="fapp-field-label" htmlFor="reset-email">
              Email
            </label>
            <input
              id="reset-email"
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

          <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 24 }}>
            <button type="submit" className="fapp-btn fapp-btn-primary" disabled={isSubmitting}>
              {isSubmitting ? "Đang gửi yêu cầu…" : "Gửi liên kết đặt lại mật khẩu"}
            </button>
          </div>

          <p style={{ fontSize: 13.5, color: "#475569", marginTop: 20, textAlign: "center" }}>
            <Link to="/login" style={{ color: "#2563eb", fontWeight: 600 }}>
              Quay lại đăng nhập
            </Link>
          </p>
      </form>
    </AuthLayout>
  );
}
