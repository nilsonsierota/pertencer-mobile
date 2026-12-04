const googleIosClientSuffix = ".apps.googleusercontent.com";

module.exports = ({ config }) => {
  const iosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
  if (!iosClientId?.endsWith(googleIosClientSuffix)) return config;

  const reversedIosClientId = `com.googleusercontent.apps.${iosClientId.slice(0, -googleIosClientSuffix.length)}`;
  return {
    ...config,
    plugins: [
      ...(config.plugins ?? []),
      ["@react-native-google-signin/google-signin", { iosUrlScheme: reversedIosClientId }],
    ],
  };
};
