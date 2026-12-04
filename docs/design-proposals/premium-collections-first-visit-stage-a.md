# Premium Collections installation-first experience

## Status

**Design approval:** Approved by the user.

**Implementation:** Stage B is integrated in the local working tree and has passed the production build and lint checks. The proposal and implementation are included in the local GitHub publication staging. No commit, push, or deployment has been performed.

## Approved design

## Existing artwork

The requested yellow lady-in-a-basket artwork is the existing [512 × 512 PWA icon](../../public/icons/daavis-live-512.png). Both the proposal and integrated page use that asset directly; no replacement logo or photograph was added.

The square artwork is displayed with `object-fit: contain`, preserving its proportions and keeping the full lady and basket visible. The full-screen background uses a complementary yellow sampled from the original icon.

## Revised visual direction

The [standalone browser preview](./premium-collections-first-visit-preview.html) records the approved full-screen, image-led composition. The integrated page keeps its visible content to:

- **Premium Collections**
- **Install App**
- **Continue in browser**

On phones, the full artwork is centered and the installation controls sit beneath it without covering the important illustration. On wide desktop screens, the same full-height artwork is aligned left and the app name and controls use the open area on the right. The installation control remains visually distinct at each viewport size.

The page's **Continue in browser** link reveals the existing customer-entry route at `/`. It does not duplicate the entry screen.

## Integrated installation and navigation

The standalone HTML file remains a **visual prototype**; its button is not connected to installation. The application page is connected to the existing PWA installation hook:

- The root page is shown to browser visitors who have not already continued in the browser. Continuing stores that choice locally and shows the existing TikTok-name interface.
- An installed app opened in standalone display mode skips the install page and opens the existing customer experience.
- Browsers that emit `beforeinstallprompt` use that genuine prompt. Acceptance and dismissal are handled, and successful installation is detected via `appinstalled`.
- iPhone and iPad show the Safari **Share → Add to Home Screen → Add** steps. Other iOS browsers are directed to Safari.
- Other browsers receive browser-specific manual instructions when a native prompt is unavailable. The UI does not claim installation succeeded before it is detected.
- Installation prompts require an eligible browser and secure HTTPS hosting (apart from localhost development). A website cannot force installation on every device or browser.

The existing customer identity, session routing, animated welcome, TikTok-name entry, and customer workflow are preserved. Customer back controls remain visible in browser mode and are hidden only when the app is running in standalone display mode. Business-owner and developer navigation are not affected by this customer-only rule.

The app title, PWA manifest name, and application artwork already use **Premium Collections** and the requested icon; they did not need changes for this integration.

## Responsive behavior and checks

The standalone design preview was checked in browser emulation at these sizes:

| Viewport | No horizontal overflow | Artwork loaded and contained | Controls visible | Install button avoids artwork |
| --- | --- | --- | --- | --- |
| 320 × 740 | Yes | Yes | Yes | Yes |
| 360 × 800 | Yes | Yes | Yes | Yes |
| 390 × 844 | Yes | Yes | Yes | Yes |
| 430 × 932 | Yes | Yes | Yes | Yes |
| 768 × 1024 | Yes | Yes | Yes | Yes |
| 1024 × 768 | Yes | Yes | Yes | Yes |
| 1440 × 900 | Yes | Yes | Yes | Yes |
| 1920 × 1080 | Yes | Yes | Yes | Yes |
| 844 × 390 | Yes | Yes | Yes | Yes |
| 568 × 320 | Yes | Yes | Yes | Yes |

The application also retains the existing responsive layouts across customer, business-owner, and developer surfaces. The customer welcome artwork is smaller on narrow screens so the entry content is easier to reach. Responsive grids, stacked small-screen layouts, and mobile live-room rules were reviewed in the owner and developer components; no broad dashboard redesign was made.

The integrated app was observed in a desktop Chrome view (1920 × 878 content area) and a narrow embedded-browser view (approximately 438 px wide). These are local browser observations, not a complete device matrix. Physical iPhone, iPad, Android, and desktop installation tests, and interactive authenticated dashboard testing at every target size, remain outstanding.

## Changed files

- `src/App.tsx` — first-visit gating, browser continuation, standalone bypass, and customer-only back-button visibility.
- `src/features/customer/CustomerInstallLandingPage.tsx` — integrated landing page and platform-specific installation guidance.
- `src/features/pwa/installLandingStorage.ts` — local browser continuation preference.
- `src/features/pwa/usePwaInstall.ts` — standalone detection and returned native-prompt outcome.
- `src/features/customer/CustomerWelcomeScreen.tsx`, `CustomerSessionHome.tsx`, and `CustomerLiveRoom.tsx` — customer back-button visibility and narrow-screen entry layout.
- `src/styles/index.css` — landing page, installation guide, and responsive presentation styles.
- This report — updated to record Stage B implementation and verification.

## Validation and remaining work

- `npm run build` — passed. Vite reports a large-chunk advisory for the 525 kB main JavaScript chunk; the build completes successfully.
- `npm run lint` — passed.
- Real OS installation prompts were not activated during validation because doing so would install the app on the current machine. Native installation still needs testing on eligible HTTPS deployments and physical target devices.
- Full interactive viewport testing of authenticated business-owner and developer dashboards remains to be done.

No staging, commit, push, deployment, or remote database operation was performed for this implementation.
