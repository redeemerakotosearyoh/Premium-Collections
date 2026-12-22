import { Capacitor, registerPlugin } from "@capacitor/core";

export type PublishingStatus =
  | "idle"
  | "preview"
  | "connecting"
  | "publishing"
  | "reconnecting"
  | "failed";

export type NativePublishingStatus = {
  status: PublishingStatus;
  message: string;
};

export type NativeSkinBeautySettings = {
  smoothing: number;
  blemishReduction: number;
};

export type NativeBeautyStatus = {
  status: string;
  message: string;
};

type NativePublisherPlugin = {
  requestCameraPreviewPermission(): Promise<void>;
  startPreview(options: {
    saturation: number;
    clarity: number;
    skinSmoothing: number;
    blemishReduction: number;
  }): Promise<NativePublishingStatus>;
  stopPreview(): Promise<void>;
  requestPublishingPermissions(): Promise<void>;
  startPublishing(options: {
    broadcastId: string;
    authToken: string;
    attemptId: string;
    saturation: number;
    clarity: number;
    skinSmoothing: number;
    blemishReduction: number;
  }): Promise<NativePublishingStatus>;
  stopPublishing(options?: { broadcastId?: string }): Promise<void>;
  switchCamera(): Promise<void>;
  updateAppearance(options: {
    saturation: number;
    clarity: number;
  }): Promise<void>;
  updateSkinBeauty(options: {
    skinSmoothing: number;
    blemishReduction: number;
  }): Promise<void>;
  updatePreviewBounds(options: {
    x: number;
    y: number;
    width: number;
    height: number;
    visible: boolean;
  }): Promise<void>;
  getStatus(): Promise<NativePublishingStatus>;
  getBeautyStatus(): Promise<NativeBeautyStatus>;
  addListener(
    eventName: "publishingStatus",
    listener: (status: NativePublishingStatus) => void,
  ): Promise<{ remove(): Promise<void> }>;
  addListener(
    eventName: "beautyStatus",
    listener: (status: NativeBeautyStatus) => void,
  ): Promise<{ remove(): Promise<void> }>;
};

const NativePublisher =
  registerPlugin<NativePublisherPlugin>("PremiumPublisher");

export function isNativePublisherAvailable(): boolean {
  return typeof window !== "undefined"
    && Capacitor.getPlatform() === "android"
    && Capacitor.isPluginAvailable("PremiumPublisher");
}

export const nativePublisher = NativePublisher;
