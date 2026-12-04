import { StrictMode } from "react";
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
        <App />
      </SharedLiveSessionProvider>
    </SharedYouTubeConnectionProvider>
  </StrictMode>,
);
