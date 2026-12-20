import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile,
  type Auth,
} from "firebase/auth";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import {
  setAuthTokenProvider,
  setUnauthorizedHandler,
  subscribeDevPersona,
} from "../../shared/api/http";
import { fetchCurrentUser, syncCurrentUser } from "./api";
import { mapAuthError, PopupCancelledError } from "./errors";
import { getFirebaseAuth, resolveAuthMode } from "./firebaseClient";
import type { AuthMode, AuthStatus, AuthUser } from "./types";
import { AuthContext, type AuthContextValue } from "./useAuth";

export interface AuthProviderProps {
  children: ReactNode;
  modeOverride?: AuthMode;
  firebaseAuthOverride?: Auth;
}

export function AuthProvider({
  children,
  modeOverride,
  firebaseAuthOverride,
}: AuthProviderProps) {
  const mode = useMemo<AuthMode>(() => modeOverride ?? resolveAuthMode(), [modeOverride]);
  const firebaseAuth = useMemo<Auth | null>(() => {
    if (mode !== "firebase") return null;
    return firebaseAuthOverride ?? getFirebaseAuth();
  }, [mode, firebaseAuthOverride]);

  const [firebaseStatus, setFirebaseStatus] = useState<AuthStatus>("loading");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pendingExplicitActionsRef = useRef(0);
  const status: AuthStatus = mode === "dev" ? "authenticated" : firebaseStatus;

  
  useEffect(() => {
    if (mode === "dev") {
      setAuthTokenProvider(null);
      setUnauthorizedHandler(null);
      let active = true;
      const loadProfile = () => {
        fetchCurrentUser()
          .then((profile) => {
            if (active) setUser(profile);
          })
          .catch(() => {
            // Keep dev shell accessible when running UI offline/tests without API.
          });
      };
      loadProfile();
      const unsubscribePersona = subscribeDevPersona(loadProfile);
      return () => {
        active = false;
        unsubscribePersona();
      };
    }

    if (!firebaseAuth) return undefined;

    let active = true;
    setAuthTokenProvider(async () => {
      const current = firebaseAuth.currentUser;
      return current ? current.getIdToken() : null;
    });
    setUnauthorizedHandler(() => {
      void firebaseSignOut(firebaseAuth).catch(() => {});
    });

    const unsubscribe = onAuthStateChanged(firebaseAuth, (fbUser) => {
      if (!active || pendingExplicitActionsRef.current > 0) return;
      if (!fbUser) {
        setUser(null);
        setFirebaseStatus("anonymous");
        return;
      }
      setFirebaseStatus("loading");
      void (async () => {
        try {
          const synced = await syncCurrentUser(fbUser.displayName ?? undefined);
          if (!active) return;
          setUser(synced);
          setError(null);
          setFirebaseStatus("authenticated");
        } catch (err) {
          if (!active) return;
          setError(mapAuthError(err));
          setUser(null);
          setFirebaseStatus("anonymous");
          await firebaseSignOut(firebaseAuth).catch(() => {});
        }
      })();
    });

    return () => {
      active = false;
      unsubscribe();
      setAuthTokenProvider(null);
      setUnauthorizedHandler(null);
    };
  }, [mode, firebaseAuth]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      if (mode !== "firebase" || !firebaseAuth) return;
      setError(null);
      pendingExplicitActionsRef.current += 1;
      try {
        await signInWithEmailAndPassword(firebaseAuth, email.trim(), password);
        const synced = await syncCurrentUser();
        setUser(synced);
        setFirebaseStatus("authenticated");
      } catch (err) {
        await firebaseSignOut(firebaseAuth).catch(() => {});
        setUser(null);
        setFirebaseStatus("anonymous");
        const message = mapAuthError(err);
        setError(message);
        throw new Error(message, { cause: err });
      } finally {
        pendingExplicitActionsRef.current = Math.max(0, pendingExplicitActionsRef.current - 1);
      }
    },
    [mode, firebaseAuth],
  );

  const signUp = useCallback(
    async (email: string, password: string, displayName: string) => {
      if (mode !== "firebase" || !firebaseAuth) return;
      setError(null);
      pendingExplicitActionsRef.current += 1;
      const cleanedName = displayName.trim();
      try {
        const credential = await createUserWithEmailAndPassword(
          firebaseAuth,
          email.trim(),
          password,
        );
        if (cleanedName) {
          await updateProfile(credential.user, { displayName: cleanedName });
          await credential.user.getIdToken(true);
        }
        const synced = await syncCurrentUser(cleanedName || undefined);
        setUser(synced);
        setFirebaseStatus("authenticated");
      } catch (err) {
        await firebaseSignOut(firebaseAuth).catch(() => {});
        setUser(null);
        setFirebaseStatus("anonymous");
        const message = mapAuthError(err);
        setError(message);
        throw new Error(message, { cause: err });
      } finally {
        pendingExplicitActionsRef.current = Math.max(0, pendingExplicitActionsRef.current - 1);
      }
    },
    [mode, firebaseAuth],
  );

  const signInWithGoogle = useCallback(async () => {
    if (mode !== "firebase" || !firebaseAuth) return;
    setError(null);
    pendingExplicitActionsRef.current += 1;
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      const credential = await signInWithPopup(firebaseAuth, provider);
      const synced = await syncCurrentUser(credential.user.displayName ?? undefined);
      setUser(synced);
      setFirebaseStatus("authenticated");
    } catch (err) {
      const code =
        typeof err === "object" && err !== null && "code" in err
          ? (err as { code?: unknown }).code
          : undefined;
      if (code === "auth/cancelled-popup-request") {
        throw new PopupCancelledError();
      }
      await firebaseSignOut(firebaseAuth).catch(() => {});
      setUser(null);
      setFirebaseStatus("anonymous");
      const message = mapAuthError(err);
      setError(message);
      throw new Error(message, { cause: err });
    } finally {
      pendingExplicitActionsRef.current = Math.max(0, pendingExplicitActionsRef.current - 1);
    }
  }, [mode, firebaseAuth]);

  const resetPassword = useCallback(
    async (email: string) => {
      if (mode !== "firebase" || !firebaseAuth) return;
      setError(null);
      try {
        await sendPasswordResetEmail(firebaseAuth, email.trim());
      } catch (err) {
        const message = mapAuthError(err);
        throw new Error(message, { cause: err });
      }
    },
    [mode, firebaseAuth],
  );

  const signOut = useCallback(async () => {
    setError(null);
    if (mode === "firebase" && firebaseAuth) {
      await firebaseSignOut(firebaseAuth);
      setUser(null);
      setFirebaseStatus("anonymous");
      return;
    }
    setUser(null);
  }, [mode, firebaseAuth]);

  const value = useMemo<AuthContextValue>(
    () => ({
      mode,
      status,
      user,
      error,
      signIn,
      signUp,
      signInWithGoogle,
      resetPassword,
      signOut,
    }),
    [mode, status, user, error, signIn, signUp, signInWithGoogle, resetPassword, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
