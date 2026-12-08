import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.courtlegends.tennis3d',
  appName: 'Court Legends 3D',
  webDir: 'dist',
  backgroundColor: '#050505',
  server: {
    androidScheme: 'https',
  },
  ios: {
    contentInset: 'always',
    preferredContentMode: 'mobile',
    scrollEnabled: false,
    backgroundColor: '#050505',
  },
  android: {
    allowMixedContent: true,
    backgroundColor: '#050505',
  },
};

export default config;
