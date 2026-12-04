export async function loginWithEmail(email: string, password: string) {
  const { signInWithEmailAndPassword } = await import("firebase/auth");
  const { auth } = await import("./firebase");
  if (!auth) throw new Error("Firebase App not initialized");
  return signInWithEmailAndPassword(auth, email, password);
}

export async function registerWithEmail(email: string, password: string) {
  const { createUserWithEmailAndPassword } = await import("firebase/auth");
  const { auth } = await import("./firebase");
  if (!auth) throw new Error("Firebase App not initialized");
  return createUserWithEmailAndPassword(auth, email, password);
}

export async function signInWithCredential(credential: any) {
  const { signInWithCredential } = await import("firebase/auth");
  const { auth } = await import("./firebase");
  if (!auth) throw new Error("Firebase App not initialized");
  return signInWithCredential(auth, credential);
}

export async function GoogleAuthProviderCredential(accessToken: string) {
  const { GoogleAuthProvider } = await import("firebase/auth");
  return GoogleAuthProvider.credential(accessToken);
}

export async function signInWithGoogleIdToken(idToken: string) {
  const { GoogleAuthProvider, signInWithCredential } = await import("firebase/auth");
  const { auth } = await import("./firebase");
  if (!auth) throw new Error("Firebase App not initialized");
  const credential = GoogleAuthProvider.credential(idToken);
  return signInWithCredential(auth, credential);
}