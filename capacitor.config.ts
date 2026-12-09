import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.quire.reader',
  appName: 'Quire',
  webDir: 'dist',
  plugins: {
    // Route fetch() through the native HTTP stack: no CORS, so the app can
    // talk to Gutenberg, the Internet Archive and others without a proxy.
    CapacitorHttp: { enabled: true },
  },
  android: {
    // Books open from the device (Downloads, Files, other apps).
    allowMixedContent: false,
  },
};

export default config;
