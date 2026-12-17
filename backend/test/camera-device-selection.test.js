import assert from "node:assert/strict";
import test from "node:test";
import {
  cameraMatchesTarget,
  orderCameraCandidates,
} from "../../src/features/business/dashboard/cameraDeviceSelection.mjs";

const camera = (deviceId, label) => ({
  deviceId,
  kind: "videoinput",
  label,
});

test("camera candidates prioritize requested-facing labels without fixed IDs", () => {
  const cameras = [
    camera("camera-x", "Front camera"),
    camera("camera-y", "Wide rear camera"),
    camera("camera-z", "External camera"),
  ];

  assert.deepEqual(
    orderCameraCandidates(cameras, "camera-x", "environment").map(
      ({ deviceId }) => deviceId,
    ),
    ["camera-y", "camera-z"],
  );
});

test("camera candidates exclude the current and labeled opposite-facing camera", () => {
  const cameras = [
    camera("camera-front", "Selfie"),
    camera("camera-back", "Rear camera"),
  ];

  assert.deepEqual(
    orderCameraCandidates(cameras, "camera-front", "environment").map(
      ({ deviceId }) => deviceId,
    ),
    ["camera-back"],
  );
});

test("camera validation rejects a reused device or a mismatched reported facing", () => {
  assert.equal(
    cameraMatchesTarget(
      { deviceId: "camera-front", facingMode: "environment" },
      "camera-front",
      "environment",
    ),
    false,
  );
  assert.equal(
    cameraMatchesTarget(
      { deviceId: "camera-back", facingMode: "user" },
      "camera-front",
      "environment",
    ),
    false,
  );
  assert.equal(
    cameraMatchesTarget(
      { deviceId: "camera-back", facingMode: "environment" },
      "camera-front",
      "environment",
    ),
    true,
  );
});
