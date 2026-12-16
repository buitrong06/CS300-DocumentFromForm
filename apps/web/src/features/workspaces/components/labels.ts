/** Vietnamese labels, chips and formatters shared by every workspace view. */
import type { WorkspaceRole } from "../../../shared/api/contracts";

export const ROLE_LABEL: Record<WorkspaceRole, string> = {
  admin: "Quản trị viên",
  member: "Thành viên",
};

export const ROLE_CHIP: Record<WorkspaceRole, string> = {
  admin: "fapp-chip fapp-chip-violet",
  member: "fapp-chip fapp-chip-gray",
};

/** Membership role from any payload (unknown values read as the plain member role). */
export function toRole(value: unknown): WorkspaceRole {
  return value === "admin" ? "admin" : "member";
}

export function roleLabel(role: WorkspaceRole): string {
  return ROLE_LABEL[role];
}

export function roleChip(role: WorkspaceRole): string {
  return ROLE_CHIP[role];
}

/** Admins always hold the assign capability through their role (DEC-011). */
export function hasAssignPermission(role: WorkspaceRole, canAssign: boolean): boolean {
  return role === "admin" || canAssign;
}

export function assignPermissionLabel(role: WorkspaceRole, canAssign: boolean): string {
  if (role === "admin") return "Có quyền giao việc theo vai trò quản trị viên";
  return canAssign ? "Có quyền giao việc" : "Không có quyền giao việc";
}

export interface MemberStatus {
  label: string;
  chip: string;
}

/** Demo member status labels ("Đang hoạt động" / "Đã khóa" in the member table). */
export function memberStatus(isActive: boolean, lockedLabel = "Đã khóa"): MemberStatus {
  return isActive
    ? { label: "Đang hoạt động", chip: "fapp-chip fapp-chip-green" }
    : { label: lockedLabel, chip: "fapp-chip fapp-chip-gray" };
}

export function memberCountText(count: number): string {
  return `${count} thành viên`;
}

const dateText = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

/** "Tạo ngày 06/12/2026"; unparseable timestamps yield an empty string. */
export function createdText(createdAt: unknown): string {
  if (typeof createdAt !== "string" || createdAt.trim() === "") return "";
  const date = new Date(createdAt);
  return Number.isNaN(date.getTime()) ? "" : `Tạo ngày ${dateText.format(date)}`;
}

const dateTimeText = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

/** "06/12/2026 09:15"; unparseable timestamps fall back to the raw text. */
export function dateTimeLabel(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateTimeText.format(date);
}
