import Svg, { Path } from 'react-native-svg';
import type { ColorValue } from 'react-native';

const paths = {
  home: 'M3 10l9-7 9 7M5 9v12h5v-6h4v6h5V9',
  chat: 'M4 5h16v12H9l-5 4V5zM8 9h8M8 13h5',
  library: 'M3 5h5v15H3zM8 5h5v15H8zM14 6l4-1 3 14-4 1z',
  history: 'M4 12a8 8 0 1 1 2 5M4 12V6m0 6h6m2-5v5l4 2',
  account: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM5 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2',
  menu: 'M4 6h16M4 12h12M4 18h16',
  add: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M6 18 18 6',
  compose: 'M12 5H5v14h14v-7m-9 1 1-4 7-7 3 3-7 7z',
  search: 'M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0zm-2 5 6 6',
  chevron: 'm9 6 6 6-6 6',
  file: 'M6 3h8l4 4v14H6V3zm8 0v5h4M9 12h6m-6 4h6',
  camera: 'M3 7h4l2-3h6l2 3h4v13H3V7zm13 6a4 4 0 1 1-8 0 4 4 0 0 1 8 0z',
  image: 'M3 4h18v16H3V4zm0 13 6-6 4 4 3-3 5 5M16 8h.01',
  mic: 'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0V5zm-4 6a7 7 0 0 0 14 0m-7 7v4m-3 0h6',
  waveform: 'M3 10v4m4-7v10m5-14v18m5-14v10m4-7v4',
  send: 'M12 20V4m-6 6 6-6 6 6',
  stop: 'M7 7h10v10H7z',
  pause: 'M8 5v14m8-14v14',
  play: 'm8 5 11 7-11 7V5z',
  more: 'M5 12h.01m7 0h.01m7 0h.01',
  bell: 'M5 17h14l-2-3V9a5 5 0 0 0-10 0v5l-2 3zm5 4h4',
  shield: 'm12 2 8 4v6c0 5-4 8-8 10-4-2-8-5-8-10V6l8-4zm-3 10 2 2 4-4',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3',
  appearance: 'M3 4h18v13H3zm5 17h8m-4-4v4',
  sun: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19m0-14-1.5 1.5m-11 11L5 19',
  moon: 'M20.9 13.1A9 9 0 0 1 10.9 3.1a9 9 0 1 0 10 10z',
  turtle: 'M3 16h15m-12 0a5 5 0 0 1 10 0m2 0 1-3a2 2 0 1 1 2 3h-3M7 17l-2 3m9-3 2 3M3 16l-1-2',
  rabbit: 'M12 20H7a4 4 0 0 1 1-8 5 5 0 0 1 4 2m0 6h5m-5 0v-4a4 4 0 0 1 3-4l-2-6a2 2 0 0 1 3-2l2 6 1-5a2 2 0 0 1 3 1l-2 8a3 3 0 0 1-3 3v3m-1-5h.01',
  sparkles: 'M12 2l2.5 6.5L21 11l-6.5 2.5L12 20l-2.5-6.5L3 11l6.5-2.5zM20 2v4m-2-2h4',
  info: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 9v6m0-10h.01',
  check: 'm5 12 4 4L19 6',
  wifi: 'M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0m-11 4a6 6 0 0 1 8 0m-4 4h.01',
  trash: 'M4 6h16m-14 0 1 14h10l1-14M9 6V3h6v3m-5 4v6m4-6v6',
  copy: 'M8 6V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-2m-14 6h10a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2z',
  volume: 'M11 5 6 9H3a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h3l5 4V5zm4 4a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12',
  thumbsUp: 'M7 10v12m0-12 4-7a2 2 0 0 1 2 2v5h6a2 2 0 0 1 2 2.4l-1.5 8a2 2 0 0 1-2 1.6H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z',
  thumbsDown: 'M7 14V2m0 12 4 7a2 2 0 0 0 2-2v-5h6a2 2 0 0 0 2-2.4l-1.5-8a2 2 0 0 0-2-1.6H4a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2z',
  signout: 'M12 4H4v16h8m-2-8h11m-4-4 4 4-4 4',
};
export type IconName = keyof typeof paths;

export function TabIcon({ name, color, size = 23 }: { name: IconName; color: ColorValue; size?: number }) {
  return <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false}>
    <Path d={paths[name]} fill="none" stroke={color ?? '#194FBB'} strokeWidth={name === 'more' ? 3 : 1.7} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>;
}
