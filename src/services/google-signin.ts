type GoogleSignInModule = typeof import("@react-native-google-signin/google-signin");

let configured = false;
export let statusCodes: GoogleSignInModule["statusCodes"] | undefined;

export function isGoogleSignInConfigured(platform: string): boolean {
  const webClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
  if (!webClientId?.endsWith(".apps.googleusercontent.com")) return false;
  if (platform === "android") return true;

  return platform === "ios" &&
    process.env.EXPO_PUBLIC_ENABLE_GOOGLE_IOS === "true" &&
    process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.endsWith(".apps.googleusercontent.com") === true;
}

export async function signInWithGoogle(platform: string) {
  if (!isGoogleSignInConfigured(platform)) throw new Error("GOOGLE_SIGNIN_NOT_AVAILABLE");
  const { GoogleSignin, statusCodes: nativeStatusCodes } = await import("@react-native-google-signin/google-signin");
  statusCodes = nativeStatusCodes;

  if (!configured) {
    GoogleSignin.configure({
      webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
      iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
    });
    configured = true;
  }
  if (platform === "android") {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  }
  return GoogleSignin.signIn();
}
