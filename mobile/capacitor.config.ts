import type { CapacitorConfig } from '@capacitor/cli';

/* 1102 Prep iOS app. The web files come from the website in the repository root:
   `npm run sync` rebuilds www/ from them (scripts/sync-web.mjs) and copies it into the iOS project. */
const config: CapacitorConfig = {
  appId: 'com.prep1102.app',
  appName: '1102 Prep',
  webDir: 'www',
  ios: {
    /* Keep the page below the status bar and above the home indicator. The site's pages don't use
       viewport-fit=cover, so without this the header would sit under the clock. */
    contentInset: 'always',
    /* No long-press link previews: they would load outside sites inside the app. */
    allowsLinkPreview: false
  }
};

export default config;
