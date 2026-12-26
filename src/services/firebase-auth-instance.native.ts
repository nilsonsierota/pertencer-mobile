import type { FirebaseApp } from "firebase/app";
import * as firebaseAuth from "firebase/auth";
import { firebaseAuthStorage } from "./firebase-auth-storage";

const { getReactNativePersistence } = firebaseAuth as typeof firebaseAuth & {
  getReactNativePersistence?: (
    storage: typeof firebaseAuthStorage
  ) => firebaseAuth.Persistence;
};

export function createAppAuth(app: FirebaseApp): firebaseAuth.Auth {
  if (!getReactNativePersistence) return firebaseAuth.getAuth(app);
  try {
    return firebaseAuth.initializeAuth(app, {
      persistence: getReactNativePersistence(firebaseAuthStorage),
    });
  } catch (error) {
    if ((error as { code?: string } | null)?.code !== "auth/already-initialized") throw error;
    return firebaseAuth.getAuth(app);
  }
}
