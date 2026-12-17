package gh.premiumcollections.live;

final class SkinBeautyMask {

    static final int SIZE = 256;
    static final int CLASSES = 6;
    private static final int FACE_SKIN_CLASS = 3;

    private SkinBeautyMask() {
    }

    static byte[] fromSegmentation(float[] probabilities, boolean faceDetected, int rotation) {
        int pixels = SIZE * SIZE;
        if (probabilities.length != pixels * CLASSES) {
            throw new IllegalArgumentException("The segmentation output has an unexpected shape.");
        }
        byte[] mask = new byte[pixels];
        if (!faceDetected) {
            return mask;
        }

        int normalizedRotation = normalizeRotation(rotation);
        for (int y = 0; y < SIZE; y++) {
            for (int x = 0; x < SIZE; x++) {
                float u = (x + 0.5f) / SIZE;
                float v = (y + 0.5f) / SIZE;
                float rotatedU;
                float rotatedV;
                if (normalizedRotation == 90) {
                    rotatedU = 1f - v;
                    rotatedV = u;
                } else if (normalizedRotation == 180) {
                    rotatedU = 1f - u;
                    rotatedV = 1f - v;
                } else if (normalizedRotation == 270) {
                    rotatedU = v;
                    rotatedV = 1f - u;
                } else {
                    rotatedU = u;
                    rotatedV = v;
                }

                int sourceX = Math.min(SIZE - 1, (int) (rotatedU * SIZE));
                int sourceY = Math.min(SIZE - 1, (int) (rotatedV * SIZE));
                float confidence =
                        probabilities[(sourceY * SIZE + sourceX) * CLASSES + FACE_SKIN_CLASS];
                if (Float.isFinite(confidence) && confidence > 0.22f) {
                    int alpha = Math.max(0, Math.min(255, Math.round(confidence * 255f)));
                    mask[y * SIZE + x] = (byte) alpha;
                }
            }
        }
        return mask;
    }

    static int normalizeRotation(int rotation) {
        int normalized = ((rotation % 360) + 360) % 360;
        return normalized == 90 || normalized == 180 || normalized == 270
                ? normalized
                : 0;
    }
}
