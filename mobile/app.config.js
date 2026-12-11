const variant = process.env.VINHUNIGPT_VARIANT || 'development';
if (!['development', 'preview', 'production'].includes(variant)) throw new Error('Invalid iOS build variant.');
const apiUrl = process.env.EXPO_PUBLIC_VINHUNIGPT_API_URL || '';
const microphone = 'Cho phép VinhUniGPT ghi giọng nói để nhập câu hỏi.';
if (variant !== 'development' && !apiUrl) throw new Error('Set the trusted HTTPS API origin for this build.');
if (apiUrl) {
  const url = new URL(apiUrl);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('EXPO_PUBLIC_VINHUNIGPT_API_URL must be an HTTPS origin.');
  }
}

module.exports = {
  name: 'VinhUniGPT',
  slug: 'vinhunigpt-ios',
  owner: 'kientruowng',
  scheme: variant === 'development' ? 'vinhunigpt-dev' : 'vinhunigpt',
  version: '2.0.0',
  platforms: ['ios'],
  orientation: 'default',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: process.env.VINHUNIGPT_BUNDLE_ID ||
      (variant === 'development' ? 'vn.vinhuni.vinhunigpt.dev' : 'vn.vinhuni.vinhunigpt'),
    supportsTablet: false,
    infoPlist: {
      NSLocalNetworkUsageDescription: 'VinhUniGPT kết nối máy chủ được phép trên mạng của trường.',
      NSAppTransportSecurity: { NSAllowsArbitraryLoads: false },
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  plugins: [
    'expo-router',
    ['expo-splash-screen', { image: './assets/splash.png', imageWidth: 116, backgroundColor: '#F0F4FC',
      dark: { backgroundColor: '#101A2D' } }],
    'expo-secure-store',
    'expo-asset',
    ['expo-audio', { microphonePermission: microphone }],
    ['expo-image-picker', {
      photosPermission: 'Cho phép VinhUniGPT chọn ảnh tài liệu để xử lý nội bộ.',
      cameraPermission: 'Cho phép VinhUniGPT chụp ảnh tài liệu để xử lý nội bộ.',
      microphonePermission: microphone,
    }],
    ['expo-speech-recognition', {
      microphonePermission: microphone,
      speechRecognitionPermission: 'Cho phép VinhUniGPT chuyển lời nói thành văn bản trên thiết bị.',
    }],
  ],
  extra: { apiUrl, revision: process.env.VINHUNIGPT_MOBILE_REVISION || null,
    eas: { projectId: 'f2d02d0b-cc7a-4cd3-a2be-97e93f307f43' } },
};
