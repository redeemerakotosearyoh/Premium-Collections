import { Capacitor, registerPlugin } from "@capacitor/core";

export type PublishingStatus =
  | "idle"
  | "connecting"
  | "publishing"
  | "reconnecting"
  | "failed";

export type NativePublishingStatus = {
  status: PublishingStatus;
  message: string;
};

type NativePublisherPlugin = {
  requestPublishingPermissions(): Promise<void>;
  startPublishing(options: {
    broadcastId: string;
    authToken: string;
    saturation: number;
    clarity: number;
  }): Promise<NativePublishingStatus>;
  stopPublishing(): Promise<void>;
  switchCamera(): Promise<void>;
  updateAppearance(options: {
    saturation: number;
    clarity: number;
  }): Promise<void>;
  updatePreviewBounds(options: {
    x: number;
    y: number;
    width: number;
    height: number;
    visible: boolean;
  }): Promise<void>;
  getStatus(): Promise<NativePublishingStatus>;
  addListener(
    eventName: "publishingStatus",
    listener: (status: NativePublishingStatus) => void,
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
