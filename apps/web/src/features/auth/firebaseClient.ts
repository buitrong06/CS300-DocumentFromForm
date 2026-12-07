import { getApps, initializeApp, type FirebaseApp } from "firebase/app";
import { connectAuthEmulator, getAuth, type Auth } from "firebase/auth";

import type { AuthMode } from "./types";

export interface FirebaseEnvSource {
  VITE_AUTH_MODE?: string;
  VITE_FIREBASE_API_KEY?: string;
  VITE_FIREBASE_AUTH_DOMAIN?: string;
  VITE_FIREBASE_PROJECT_ID?: string;
  VITE_FIREBASE_APP_ID?: string;
  VITE_FIREBASE_AUTH_EMULATOR_URL?: string;
}

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
}

const FIREBASE_APP_NAME = "docfill-web";
const connectedEmulatorAuths = new WeakSet<Auth>();

export function resolveAuthMode(env: FirebaseEnvSource = import.meta.env): AuthMode {
  const raw = (env.VITE_AUTH_MODE ?? "dev").trim().toLowerCase();
  if (raw === "" || raw === "dev") {
    return "dev";
  }
  if (raw === "firebase") {
    return "firebase";
  }
  throw new Error(`Invalid VITE_AUTH_MODE "${env.VITE_AUTH_MODE}". Expected "dev" or "firebase".`);
}

export function readFirebaseWebConfig(env: FirebaseEnvSource = import.meta.env): FirebaseWebConfig {
  const apiKey = (env.VITE_FIREBASE_API_KEY ?? "").trim();
  const authDomain = (env.VITE_FIREBASE_AUTH_DOMAIN ?? "").trim();
  const projectId = (env.VITE_FIREBASE_PROJECT_ID ?? "").trim();
  const appId = (env.VITE_FIREBASE_APP_ID ?? "").trim();

  const missing: string[] = [];
  if (!apiKey) missing.push("VITE_FIREBASE_API_KEY");
  if (!authDomain) missing.push("VITE_FIREBASE_AUTH_DOMAIN");
  if (!projectId) missing.push("VITE_FIREBASE_PROJECT_ID");
  if (!appId) missing.push("VITE_FIREBASE_APP_ID");

  if (missing.length > 0) {
    throw new Error(
      `Missing Firebase configuration for VITE_AUTH_MODE=firebase: ${missing.join(", ")}`,
    );
  }

  return { apiKey, authDomain, projectId, appId };
}

export function getFirebaseAuth(env: FirebaseEnvSource = import.meta.env): Auth {
  const config = readFirebaseWebConfig(env);
  const existing: FirebaseApp | undefined = getApps().find((item) => item.name === FIREBASE_APP_NAME);
  const app = existing ?? initializeApp(config, FIREBASE_APP_NAME);
  const auth = getAuth(app);
  const emulatorUrl = (env.VITE_FIREBASE_AUTH_EMULATOR_URL ?? "").trim();
  if (emulatorUrl && !connectedEmulatorAuths.has(auth)) {
    connectAuthEmulator(auth, emulatorUrl, { disableWarnings: true });
    connectedEmulatorAuths.add(auth);
  }
  return auth;
}
