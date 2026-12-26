import { isGoogleSignInConfigured } from "../../services/google-signin";

describe("native Google sign-in configuration", () => {
  const keys = [
    "EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID",
    "EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID",
    "EXPO_PUBLIC_ENABLE_GOOGLE_IOS",
  ] as const;
  const originalValues = keys.map(key => process.env[key]);

  afterEach(() => {
    keys.forEach((key, index) => {
      const value = originalValues[index];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  });

  it("requires a valid Web client for Android and only exposes native platforms", () => {
    process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID = "invalid";
    expect(isGoogleSignInConfigured("android")).toBe(false);
    process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID = "123-demo.apps.googleusercontent.com";
    expect(isGoogleSignInConfigured("android")).toBe(true);
    expect(isGoogleSignInConfigured("web")).toBe(false);
  });

  it("requires the iOS client and the explicit iOS rollout flag", () => {
    process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID = "123-demo.apps.googleusercontent.com";
    process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID = "123-ios-demo.apps.googleusercontent.com";
    delete process.env.EXPO_PUBLIC_ENABLE_GOOGLE_IOS;
    expect(isGoogleSignInConfigured("ios")).toBe(false);
    process.env.EXPO_PUBLIC_ENABLE_GOOGLE_IOS = "true";
    expect(isGoogleSignInConfigured("ios")).toBe(true);
    delete process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
    expect(isGoogleSignInConfigured("ios")).toBe(false);
  });
});
