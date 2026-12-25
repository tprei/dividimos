import type { CapacitorConfig } from "@capacitor/cli";
import { KeyboardResize } from "@capacitor/keyboard";

const devMode = process.env.CAPACITOR_DEV === "true";
const isIosSimulator = process.env.CAPACITOR_IOS_SIMULATOR === "true";

function getDevServerUrl(): string {
  if (!devMode) return "https://www.dividimos.ai";
  // An https tunnel: native sign-in hashes its nonce with crypto.subtle, which
  // the WebView only exposes on secure origins, so http://<LAN_IP> can't sign in.
  if (process.env.DEV_SERVER_URL) return process.env.DEV_SERVER_URL;
  if (isIosSimulator) return "http://localhost:3000";
  return `http://${process.env.LAN_IP ?? "10.0.2.2"}:3000`;
}

const config: CapacitorConfig = {
  appId: "ai.dividimos.app",
  appName: "Dividimos",
  webDir: "native-shell",

  server: {
    url: getDevServerUrl(),
    appStartPath: "/app",
    cleartext: devMode,
    allowNavigation: ["www.dividimos.ai"],
    ...(devMode ? {} : { errorPath: "offline.html" }),
  },

  android: {
    allowMixedContent: false,
    backgroundColor: "#FEA101",
    buildOptions: {
      releaseType: "AAB",
    },
  },

  ios: {
    backgroundColor: "#FEA101",
    contentInset: "never",
    preferredContentMode: "mobile",
    scheme: "Dividimos",
    includePlugins: [
      "@capacitor/app",
      "@capacitor/browser",
      "@capacitor/camera",
      "@capacitor/haptics",
      "@capacitor/keyboard",
      "@capacitor/push-notifications",
      "@capacitor/splash-screen",
      "@capacitor/status-bar",
      "@capgo/capacitor-social-login",
      "@capgo/capacitor-speech-recognition",
    ],
  },

  plugins: {
    SplashScreen: {
      launchAutoHide: true,
      launchShowDuration: 8_000,
      backgroundColor: "#FEA101",
      androidSplashResourceName: "splash",
      showSpinner: false,
      launchFadeOutDuration: 200,
    },
    StatusBar: {
      style: "LIGHT",
      backgroundColor: "#F9F9FB",
    },
    SystemBars: {
      initialViewportFitValueHint: "cover",
    },
    Keyboard: {
      // iOS resizes the WKWebView. Android ignores `resize`: SystemBars pads
      // the window by the IME inset under adjustResize. `resizeOnFullScreen`
      // stays unset; it subtracted the keyboard a second time.
      resize: KeyboardResize.Native,
    },
    PushNotifications: {
      presentationOptions: ["badge", "sound", "alert"],
    },
    SocialLogin: {
      providers: {
        google: true,
        apple: true,
        facebook: false,
        twitter: false,
      },
    },
  },
};

export default config;
