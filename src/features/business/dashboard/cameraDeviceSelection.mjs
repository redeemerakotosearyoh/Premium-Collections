const FRONT_CAMERA_LABEL = /(front|user|selfie|inward|facetime)/i;
const REAR_CAMERA_LABEL = /(back|rear|environment|outward)/i;

export function orderCameraCandidates(devices, currentDeviceId, facingMode) {
  const targetLabel =
    facingMode === "environment" ? REAR_CAMERA_LABEL : FRONT_CAMERA_LABEL;
  const oppositeLabel =
    facingMode === "environment" ? FRONT_CAMERA_LABEL : REAR_CAMERA_LABEL;

  return devices
    .filter(
      (device) =>
        device.kind === "videoinput" &&
        device.deviceId &&
        device.deviceId !== currentDeviceId,
    )
    .map((device, index) => {
      const label = device.label.trim();
      const priority = targetLabel.test(label)
        ? 0
        : oppositeLabel.test(label)
          ? 2
          : 1;
      return { device, index, priority };
    })
    .filter(({ priority }) => priority !== 2)
    .sort(
      (left, right) =>
        left.priority - right.priority || left.index - right.index,
    )
    .map(({ device }) => device);
}

export function cameraMatchesTarget(settings, currentDeviceId, facingMode) {
  if (currentDeviceId && settings?.deviceId === currentDeviceId) {
    return false;
  }
  return !settings?.facingMode || settings.facingMode === facingMode;
}
