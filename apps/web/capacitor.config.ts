import type { CapacitorConfig } from '@capacitor/cli';
const config: CapacitorConfig = {
  appId: 'com.seensu.route', appName: 'سين المسار', webDir: 'dist', backgroundColor: '#0f1c20',
  ios: { contentInset: 'never', limitsNavigationsToAppBoundDomains: false },
  android: { allowMixedContent: false },
  plugins: { SplashScreen: { launchAutoHide: true, launchShowDuration: 600, backgroundColor: '#0a3f3e', showSpinner: false }, StatusBar: { overlaysWebView: true }, LocalNotifications: { iconColor: '#0b6f6b' } },
};
export default config;
