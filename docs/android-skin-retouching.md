# Android live skin retouching

The Android Owner studio can apply adjustable skin smoothing and blemish
reduction to the native camera preview and RootEncoder output. Processing stays
on the Android device: Camera2 frames are sampled off the camera callback,
Google Play Services ML Kit detects faces and landmarks, and a pinned
Selfie Multiclass segmentation model supplies the face-skin mask used by the
RootEncoder GL filter. If face or model processing is unavailable, the mask is
cleared and the video continues without skin effects.

The two settings are stored in that device's local browser storage. They are
not sent to Supabase and are not shared across Owner devices. Values are passed
to the native publisher when GO LIVE starts and can be adjusted while
publishing. The separate saturation and clarity controls retain their existing
shared-session behavior.

Android builds download the model from the pinned Google Cloud Storage URL and
verify its SHA-256 digest before packaging it. A checksum mismatch fails the
build rather than packaging an unverified model. The model notice is in
`android/app/src/main/assets/model-licenses/`.

The Android minimum SDK remains 26. Face detection uses the Play Services
model, which can require a network connection to download on first use. Status
text in the Owner appearance panel reports initialization, face detection,
fallback, or processing errors; it does not claim that effects are active
before the native pipeline reports them.

The project has no connected Android device in the current development
environment. Portrait framing, alignment between the segmentation mask and
the camera texture, skin-tone quality, GPU/CPU load, heat, dropped frames, and
actual YouTube ingest must be checked on physical devices before relying on
these effects for a broadcast. Model latency and output quality are not
performance guarantees.
