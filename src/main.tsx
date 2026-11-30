import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { SharedLiveSessionProvider } from "./features/live/SharedLiveSession";
import { registerServiceWorker } from "./features/pwa/registerServiceWorker";
import { SharedYouTubeConnectionProvider } from "./features/live/SharedYouTubeConnection";
import "./styles/index.css";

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
