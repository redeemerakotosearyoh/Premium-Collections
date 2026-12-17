export type CameraFacingMode = "environment" | "user";

export function orderCameraCandidates(
  devices: readonly MediaDeviceInfo[],
  currentDeviceId: string | undefined,
  facingMode: CameraFacingMode,
): MediaDeviceInfo[];

export function cameraMatchesTarget(
  settings: MediaTrackSettings | undefined,
  currentDeviceId: string | undefined,
  facingMode: CameraFacingMode,
): boolean;
