import { loadFont } from '@remotion/fonts';
import { staticFile } from 'remotion';

// Geist is the app's own typeface. Both files are variable fonts (weights 100–900), SIL OFL.
// loadFont() holds the render until the font has loaded, so no frame is drawn in a fallback face.
export const fontsLoaded = Promise.all([
  loadFont({ family: 'Geist', url: staticFile('fonts/Geist-Variable.woff2'), weight: '100 900', format: 'woff2' }),
  loadFont({ family: 'Geist Mono', url: staticFile('fonts/GeistMono-Variable.woff2'), weight: '100 900', format: 'woff2' }),
]);
