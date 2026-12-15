import type { CapacitorConfig } from '@capacitor/cli';

// Capacitor wraps the web game (the dist/ folder) into an Android app.
const config: CapacitorConfig = {
  appId: 'com.rlg55555.haven1',
  appName: 'Haven-1',
  webDir: 'dist',
  android: { backgroundColor: '#05070f' },
};

export default config;
