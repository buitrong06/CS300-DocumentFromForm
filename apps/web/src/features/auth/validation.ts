import type { FieldErrors, FieldValues, Resolver } from "react-hook-form";
import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().trim().min(1, "Vui lòng nhập email.").email("Địa chỉ email không hợp lệ."),
  password: z.string().min(6, "Mật khẩu cần tối thiểu 6 ký tự."),
});

export type LoginFormValues = z.infer<typeof loginSchema>;

export const forgotPasswordSchema = z.object({
  email: z.string().trim().min(1, "Vui lòng nhập email.").email("Địa chỉ email không hợp lệ."),
});

export type ForgotPasswordFormValues = z.infer<typeof forgotPasswordSchema>;

export const signUpSchema = z
  .object({
    displayName: z
      .string()
      .trim()
      .min(2, "Tên hiển thị cần tối thiểu 2 ký tự.")
      .max(100, "Tên hiển thị tối đa 100 ký tự."),
    email: z.string().trim().min(1, "Vui lòng nhập email.").email("Địa chỉ email không hợp lệ."),
    password: z.string().min(6, "Mật khẩu cần tối thiểu 6 ký tự."),
    confirmPassword: z.string().min(1, "Vui lòng xác nhận mật khẩu."),
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ["confirmPassword"],
    message: "Mật khẩu xác nhận không khớp.",
  });

export type SignUpFormValues = z.infer<typeof signUpSchema>;

export function zodFormResolver<TValues extends FieldValues>(
  schema: z.ZodType<TValues>,
): Resolver<TValues> {
  return async (values) => {
    const parsed = schema.safeParse(values);
    if (parsed.success) {
      return { values: parsed.data, errors: {} };
    }
    const fieldErrors: Record<string, { type: string; message: string }> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "root");
      if (!fieldErrors[key]) {
        fieldErrors[key] = {
          type: issue.code,
          message: issue.message,
        };
      }
    }
    return {
      values: {},
      errors: fieldErrors as FieldErrors<TValues>,
    };
  };
}
