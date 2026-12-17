import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  Camera,
  RotateCw,
  SlidersHorizontal,
} from "lucide-react";
import type { StreamAppearanceSettings } from "../../live/sharedLiveSessionContext";
import {
  cameraMatchesTarget,
  orderCameraCandidates,
  type CameraFacingMode,
} from "./cameraDeviceSelection.mjs";

type CameraPreviewState =
  | { status: "requesting" }
  | { status: "ready" }
  | { status: "unavailable"; message: string };

type LocalCameraPreviewProps = {
  appearance: StreamAppearanceSettings;
  appearancePanelId: string;
  isAppearanceOpen: boolean;
  onOpenAppearance: () => void;
  showDevelopmentPlaceholder?: boolean;
  showSetupControls?: boolean;
};

const NO_SECOND_CAMERA = "no-second-camera-available";
const CAMERA_SWITCH_ANIMATION_DURATION = 850;
const CAMERA_FRAME_TIMEOUT = 5000;
const CAMERA_SWITCH_ERROR_DURATION = 2000;

export function LocalCameraPreview({
  appearance,
  appearancePanelId,
  isAppearanceOpen,
  onOpenAppearance,
  showDevelopmentPlaceholder = false,
  showSetupControls = true,
}: LocalCameraPreviewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const pendingStreamRef = useRef<MediaStream | null>(null);
  const mountedRef = useRef(false);
  const switchingRef = useRef(false);
  const facingModeRef = useRef<CameraFacingMode>("user");
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<CameraPreviewState>({
    status: "requesting",
  });
  const [facingMode, setFacingMode] =
    useState<CameraFacingMode>("user");
  const [isSwitching, setIsSwitching] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    mountedRef.current = true;
    const video = videoRef.current;

    const showUnavailable = (error?: unknown) => {
      if (!active) return;
      setState({
        status: "unavailable",
        message: getCameraUnavailableMessage(error),
      });
    };

    const openCamera = async () => {
      await Promise.resolve();
      if (!active) return;
      if (!window.isSecureContext) {
        showUnavailable(new Error("secure-context-required"));
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia || !video) {
        showUnavailable(new Error("camera-api-unavailable"));
        return;
      }

      try {
        const cameraStream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "user" } },
        });
        if (!active) {
          stopStream(cameraStream);
          return;
        }

        streamRef.current = cameraStream;
        video.srcObject = cameraStream;
        await video.play();
        await waitForVideoFrame(video, cameraStream);
        if (active) setState({ status: "ready" });
      } catch (error) {
        if (streamRef.current) {
          stopStream(streamRef.current);
          if (video?.srcObject === streamRef.current) video.srcObject = null;
          streamRef.current = null;
        }
        showUnavailable(error);
      }
    };

    void openCamera();

    return () => {
      active = false;
      mountedRef.current = false;
      switchingRef.current = false;
      stopStream(streamRef.current);
      stopStream(pendingStreamRef.current);
      streamRef.current = null;
      pendingStreamRef.current = null;
      if (video) video.srcObject = null;
    };
  }, [attempt]);

  useEffect(() => {
    if (!cameraError) return undefined;
    const timeout = window.setTimeout(
      () => setCameraError(null),
      CAMERA_SWITCH_ERROR_DURATION,
    );
    return () => window.clearTimeout(timeout);
  }, [cameraError]);

  const switchCamera = useCallback(async () => {
    const currentStream = streamRef.current;
    const video = videoRef.current;
    if (!currentStream || !video || switchingRef.current) return;

    switchingRef.current = true;
    const switchStartedAt = performance.now();
    setIsSwitching(true);
    setCameraError(null);
    const nextFacingMode =
      facingModeRef.current === "user" ? "environment" : "user";
    let nextStream: MediaStream | null = null;

    try {
      const currentDeviceId =
        currentStream.getVideoTracks()[0]?.getSettings().deviceId;
      nextStream = await getCameraStream(nextFacingMode, currentDeviceId);
      if (
        !mountedRef.current ||
        streamRef.current !== currentStream ||
        videoRef.current !== video
      ) {
        stopStream(nextStream);
        return;
      }

      pendingStreamRef.current = nextStream;
      attachCameraStream(video, nextStream);
      await video.play();
      await waitForVideoFrame(video, nextStream);
      if (
        !mountedRef.current ||
        streamRef.current !== currentStream ||
        videoRef.current !== video
      ) {
        stopStream(nextStream);
        pendingStreamRef.current = null;
        return;
      }

      streamRef.current = nextStream;
      pendingStreamRef.current = null;
      facingModeRef.current = nextFacingMode;
      setFacingMode(nextFacingMode);
      stopStream(currentStream);
    } catch (error) {
      if (nextStream) {
        stopStream(nextStream);
        pendingStreamRef.current = null;
      }
      if (
        mountedRef.current &&
        streamRef.current === currentStream &&
        videoRef.current === video
      ) {
        try {
          const restoredStream = await restoreCameraStream(
            currentStream,
            facingModeRef.current,
          );
          attachCameraStream(video, restoredStream);
          await video.play();
          await waitForVideoFrame(video, restoredStream);
          streamRef.current = restoredStream;
          if (restoredStream !== currentStream) stopStream(currentStream);
          setState({ status: "ready" });
        } catch (restoreError) {
          setState({
            status: "unavailable",
            message: getCameraUnavailableMessage(restoreError),
          });
        }
        setCameraError(getCameraSwitchErrorMessage(error));
      }
    } finally {
      if (mountedRef.current) {
        const prefersReducedMotion = window.matchMedia(
          "(prefers-reduced-motion: reduce)",
        ).matches;
        const elapsedSwitchTime = performance.now() - switchStartedAt;
        const timeInCurrentRotation =
          elapsedSwitchTime % CAMERA_SWITCH_ANIMATION_DURATION;
        const remainingAnimationTime =
          timeInCurrentRotation === 0
            ? 0
            : CAMERA_SWITCH_ANIMATION_DURATION - timeInCurrentRotation;
        if (!prefersReducedMotion && remainingAnimationTime > 0) {
          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, remainingAnimationTime);
          });
        }
      }
      if (mountedRef.current) {
        switchingRef.current = false;
        setIsSwitching(false);
      }
    }
  }, []);

  const previewFilter =
    appearance.saturation === 100 && appearance.clarity === 100
      ? "none"
      : `saturate(${appearance.saturation / 100}) contrast(${appearance.clarity / 100})`;

  return (
    <div className="owner-local-camera-preview">
      <video
        aria-label="Local camera preview"
        autoPlay
        className="owner-local-camera-preview__video"
        muted
        playsInline
        ref={videoRef}
        style={{ filter: previewFilter }}
      />
      {state.status !== "ready" && showDevelopmentPlaceholder && (
        <div
          aria-live="polite"
          className="owner-local-camera-preview__development-placeholder"
          role="status"
        >
          <span>PREMIUM COLLECTIONS</span>
          <h2>Live interface preview</h2>
          <p>
            {state.status === "requesting"
              ? "Waiting for a local camera feed. This preview does not start a broadcast."
              : "The camera is unavailable. The interface preview remains local and does not start a broadcast."}
          </p>
        </div>
      )}
      {state.status !== "ready" && !showDevelopmentPlaceholder && (
        <div
          aria-live="polite"
          className="owner-local-camera-preview__state"
          role="status"
        >
          <span aria-hidden="true" className="owner-local-camera-preview__icon">
            <Camera size={25} strokeWidth={1.6} />
          </span>
          <p>
            {state.status === "requesting"
              ? "Opening camera preview…"
              : "Camera preview unavailable"}
          </p>
          {state.status === "unavailable" && (
            <>
              <span>{state.message}</span>
              <button
                className="owner-local-camera-preview__retry"
                onClick={() => {
                  setState({ status: "requesting" });
                  setAttempt((current) => current + 1);
                }}
                type="button"
              >
                <RotateCw aria-hidden="true" size={14} />
                Try camera again
              </button>
            </>
          )}
        </div>
      )}
      {showSetupControls && (
        <div
          aria-label="Camera and appearance controls"
          className="owner-local-camera-preview__controls"
          role="group"
        >
          <div className="owner-local-camera-preview__control-slot owner-local-camera-preview__control-slot--switch">
            <button
              aria-busy={isSwitching}
              aria-label={
                facingMode === "user"
                  ? "Switch to rear camera"
                  : "Switch to front camera"
              }
              className={`owner-local-camera-preview__control owner-local-camera-preview__control--switch${
                isSwitching ? " is-switching" : ""
              }`}
              disabled={state.status !== "ready" || isSwitching}
              onClick={() => void switchCamera()}
              title={
                facingMode === "user"
                  ? "Switch to rear camera"
                  : "Switch to front camera"
              }
              type="button"
            >
              <CameraSwitchGlyph
                className={`owner-camera-switch-glyph${
                  isSwitching ? " is-switching" : ""
                }`}
              />
            </button>
          </div>
          <div className="owner-local-camera-preview__control-slot owner-local-camera-preview__control-slot--appearance">
            <button
              aria-controls={appearancePanelId}
              aria-expanded={isAppearanceOpen}
              aria-label="Stream Appearance"
              className={`owner-local-camera-preview__control owner-local-camera-preview__control--appearance${
                isAppearanceOpen ? " is-active" : ""
              }`}
              onClick={onOpenAppearance}
              title="Stream Appearance"
              type="button"
            >
              <SlidersHorizontal
                aria-hidden="true"
                size={20}
                strokeWidth={1.8}
              />
            </button>
          </div>
        </div>
      )}
      {showSetupControls && cameraError && (
        <p
          className="owner-local-camera-preview__switch-error"
          role="alert"
        >
          {cameraError}
        </p>
      )}
    </div>
  );
}

function CameraSwitchGlyph({
  className,
}: {
  className: string;
}) {
  const gradientId = `owner-camera-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      focusable="false"
      viewBox="0 0 64 64"
    >
      <defs>
        <linearGradient
          id={`${gradientId}-body`}
          x1="14"
          x2="53"
          y1="12"
          y2="49"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#E9F0E1" />
          <stop offset=".2" stopColor="#778273" />
          <stop offset=".52" stopColor="#373E36" />
          <stop offset="1" stopColor="#181C19" />
        </linearGradient>
        <linearGradient
          id={`${gradientId}-lens-ring`}
          x1="21"
          x2="43"
          y1="22"
          y2="46"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#F5F7F1" />
          <stop offset=".24" stopColor="#9AA394" />
          <stop offset=".55" stopColor="#303630" />
          <stop offset="1" stopColor="#121513" />
        </linearGradient>
        <radialGradient
          id={`${gradientId}-lens`}
          cx="0"
          cy="0"
          r="1"
          gradientTransform="matrix(12 13 -13 12 27 26)"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#68796E" />
          <stop offset=".42" stopColor="#17221D" />
          <stop offset="1" stopColor="#050807" />
        </radialGradient>
      </defs>
      <path
        className="owner-camera-switch-glyph__body"
        d="M11.5 16.5h11l2.8-8h14.2l2.8 8h10.2a6.5 6.5 0 0 1 6.5 6.5v21a6.5 6.5 0 0 1-6.5 6.5h-41a6.5 6.5 0 0 1-6.5-6.5V23a6.5 6.5 0 0 1 6.5-6.5Z"
        fill={`url(#${gradientId}-body)`}
      />
      <path
        className="owner-camera-switch-glyph__body-glint"
        d="M12.5 18.5h9.2l3-8h13.4l2.8 8h11.3a4.5 4.5 0 0 1 4.5 4.5"
      />
      <circle
        className="owner-camera-switch-glyph__lens-frame"
        cx="32"
        cy="33"
        r="14.8"
        fill={`url(#${gradientId}-lens-ring)`}
      />
      <circle
        className="owner-camera-switch-glyph__lens-glass"
        cx="32"
        cy="33"
        r="11.6"
        fill={`url(#${gradientId}-lens)`}
      />
      <circle
        className="owner-camera-switch-glyph__lens-inner"
        cx="32"
        cy="33"
        r="7.7"
      />
      <path
        className="owner-camera-switch-glyph__lens-reflection"
        d="M26.4 28.1a7.8 7.8 0 0 1 10.3 1.1"
      />
      <circle
        className="owner-camera-switch-glyph__lens-glint"
        cx="36.5"
        cy="29.1"
        r="3.1"
      />
      <circle
        className="owner-camera-switch-glyph__lens-glint owner-camera-switch-glyph__lens-glint--small"
        cx="29"
        cy="36.3"
        r="1.15"
      />
      <circle
        className="owner-camera-switch-glyph__detail"
        cx="14.7"
        cy="23"
        r="1.65"
      />
      <rect
        className="owner-camera-switch-glyph__detail"
        x="46"
        y="21.4"
        width="6.8"
        height="3.4"
        rx="1.2"
      />
      <rect
        className="owner-camera-switch-glyph__detail"
        x="46.4"
        y="12"
        width="4.3"
        height="2.1"
        rx=".7"
      />
      <rect
        className="owner-camera-switch-glyph__detail owner-camera-switch-glyph__detail--top"
        x="29"
        y="11.1"
        width="6"
        height="3.2"
        rx="1"
      />
    </svg>
  );
}

async function getCameraStream(
  facingMode: CameraFacingMode,
  currentDeviceId?: string,
) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("camera-api-unavailable");
  }

  let selectionError: unknown;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { exact: facingMode } },
    });
    const track = stream.getVideoTracks()[0];
    if (
      !track ||
      !cameraMatchesTarget(track.getSettings(), currentDeviceId, facingMode)
    ) {
      stopStream(stream);
      throw new Error(NO_SECOND_CAMERA);
    }
    return stream;
  } catch (error) {
    if (!isCameraSelectionError(error)) throw error;
    selectionError = error;
  }

  const devices = await navigator.mediaDevices.enumerateDevices();
  const candidates = orderCameraCandidates(
    devices,
    currentDeviceId,
    facingMode,
  );
  if (candidates.length === 0) {
    throw new Error(NO_SECOND_CAMERA, { cause: selectionError });
  }

  let lastError = selectionError;
  for (const candidate of candidates) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          deviceId: { exact: candidate.deviceId },
          facingMode: { ideal: facingMode },
        },
      });
      const track = stream.getVideoTracks()[0];
      if (
        !track ||
        !cameraMatchesTarget(track.getSettings(), currentDeviceId, facingMode)
      ) {
        stopStream(stream);
        lastError = new Error(NO_SECOND_CAMERA);
        continue;
      }
      return stream;
    } catch (error) {
      lastError = error;
      if (!isCameraSelectionError(error)) throw error;
    }
  }

  throw new Error(NO_SECOND_CAMERA, { cause: lastError });
}

async function restoreCameraStream(
  currentStream: MediaStream,
  facingMode: CameraFacingMode,
) {
  const currentTrack = currentStream.getVideoTracks()[0];
  if (currentTrack?.readyState === "live") return currentStream;

  const currentDeviceId = currentTrack?.getSettings().deviceId;
  if (currentDeviceId) {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { deviceId: { exact: currentDeviceId } },
      });
    } catch (error) {
      if (!isCameraSelectionError(error)) throw error;
    }
  }
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: facingMode } },
  });
}

function waitForVideoFrame(video: HTMLVideoElement, stream: MediaStream) {
  const videoTrack = stream.getVideoTracks()[0];
  if (!videoTrack || videoTrack.readyState !== "live") {
    return Promise.reject(new Error("camera-track-ended"));
  }
  if (
    video.srcObject === stream &&
    video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
  ) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve, reject) => {
    let timeout = 0;
    const cleanup = () => {
      window.clearTimeout(timeout);
      video.removeEventListener("loadeddata", checkFrame);
      video.removeEventListener("playing", checkFrame);
      videoTrack.removeEventListener("ended", handleTrackEnded);
    };
    const checkFrame = () => {
      if (
        video.srcObject === stream &&
        video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        videoTrack.readyState === "live"
      ) {
        cleanup();
        resolve();
      }
    };
    const handleTrackEnded = () => {
      cleanup();
      reject(new Error("camera-track-ended"));
    };

    video.addEventListener("loadeddata", checkFrame);
    video.addEventListener("playing", checkFrame);
    videoTrack.addEventListener("ended", handleTrackEnded, { once: true });
    timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error("camera-frame-timeout"));
    }, CAMERA_FRAME_TIMEOUT);
    checkFrame();
  });
}

function attachCameraStream(video: HTMLVideoElement, stream: MediaStream) {
  video.pause();
  video.srcObject = null;
  video.srcObject = stream;
}

function isCameraSelectionError(error: unknown) {
  return (
    error instanceof TypeError ||
    (error instanceof DOMException &&
      [
        "AbortError",
        "NotFoundError",
        "NotReadableError",
        "OverconstrainedError",
      ].includes(error.name)) ||
    (error instanceof Error &&
      (error.message === NO_SECOND_CAMERA ||
        error.message === "camera-api-unavailable"))
  );
}

function stopStream(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop());
}

function getCameraSwitchErrorMessage(error: unknown) {
  if (error instanceof Error && error.message === NO_SECOND_CAMERA) {
    return "A second camera is not available on this device. Your current preview is still active.";
  }
  if (error instanceof DOMException && error.name === "NotAllowedError") {
    return "Camera permission is needed to switch cameras.";
  }
  if (error instanceof DOMException && error.name === "NotReadableError") {
    return "The other camera could not be opened. Your current preview is still active.";
  }
  return "The camera could not be switched. Your current preview is still active.";
}

function getCameraUnavailableMessage(error?: unknown) {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError" || error.name === "SecurityError") {
      return "Allow camera access for this site in your browser settings, then try again.";
    }
    if (error.name === "NotFoundError" || error.name === "OverconstrainedError") {
      return "No compatible camera was found on this device.";
    }
    if (error.name === "NotReadableError") {
      return "The camera is busy in another app. Close it and try again.";
    }
  }
  if (error instanceof Error && error.message === "secure-context-required") {
    return "Camera access requires a secure HTTPS connection.";
  }
  return "Check this site's camera permission and try again.";
}
