export type AuthMode = "dev" | "firebase";

export type AuthStatus = "loading" | "anonymous" | "authenticated";

export interface AuthUser {
  id: number;
  firebase_uid: string;
  email: string;
  display_name: string;
  auth_mode: "dev_bypass" | "firebase";
}
