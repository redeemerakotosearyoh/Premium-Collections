import { StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { SharedLiveSessionProvider } from "./features/live/SharedLiveSession";
import { SharedYouTubeConnectionProvider } from "./features/live/SharedYouTubeConnection";
import { registerServiceWorker } from "./features/pwa/registerServiceWorker";
import { configureApiTransport } from "./apiConfig";
import "./styles/index.css";

configureApiTransport();

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error('Root element "#root" was not found.');
}

registerServiceWorker();

createRoot(rootElement).render(
  <StrictMode>
    <SharedYouTubeConnectionProvider>
      <SharedLiveSessionProvider>
        <Suspense
          fallback={
            <main
              aria-live="polite"
              className="grid min-h-[100svh] place-items-center bg-canvas text-secondary"
              role="status"
            >
              Loading Premium Collections...
            </main>
          }
        >
          <App />
        </Suspense>
      </SharedLiveSessionProvider>
    </SharedYouTubeConnectionProvider>
  </StrictMode>,
);
