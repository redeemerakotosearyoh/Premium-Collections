package gh.premiumcollections.live;

final class Yuv420ToNv21Converter {

    private Yuv420ToNv21Converter() {
    }

    static byte[] convert(
            int width,
            int height,
            byte[][] planes,
            int[] rowStrides,
            int[] pixelStrides
    ) {
        if (width <= 0 || height <= 0 || (width & 1) != 0 || (height & 1) != 0
                || planes == null || planes.length != 3
                || rowStrides == null || rowStrides.length != 3
                || pixelStrides == null || pixelStrides.length != 3) {
            throw new IllegalArgumentException("The YUV 4:2:0 frame layout is invalid.");
        }
        long frameSize = (long) width * height;
        if (frameSize > Integer.MAX_VALUE / 3 * 2) {
            throw new IllegalArgumentException("The YUV 4:2:0 frame is too large.");
        }
        byte[] result = new byte[(int) (frameSize * 3 / 2)];
        copyPlane(
                planes[0], rowStrides[0], pixelStrides[0],
                width, height, result, 0, 1, width
        );
        copyPlane(
                planes[2], rowStrides[2], pixelStrides[2],
                width / 2, height / 2, result, (int) frameSize, 2, width
        );
        copyPlane(
                planes[1], rowStrides[1], pixelStrides[1],
                width / 2, height / 2, result, (int) frameSize + 1, 2, width
        );
        return result;
    }

    static void convertLimitedRangeToRgb(
            int yValue,
            int uValue,
            int vValue,
            float[] rgb,
            int offset
    ) {
        if (rgb == null || offset < 0 || offset + 2 >= rgb.length
                || yValue < 0 || yValue > 255
                || uValue < 0 || uValue > 255
                || vValue < 0 || vValue > 255) {
            throw new IllegalArgumentException("The YUV pixel or RGB output is invalid.");
        }
        int c = Math.max(0, yValue - 16);
        int u = uValue - 128;
        int v = vValue - 128;
        rgb[offset] = clampColor((298 * c + 409 * v + 128) >> 8) / 255f;
        rgb[offset + 1] = clampColor((298 * c - 100 * u - 208 * v + 128) >> 8) / 255f;
        rgb[offset + 2] = clampColor((298 * c + 516 * u + 128) >> 8) / 255f;
    }

    private static void copyPlane(
            byte[] source,
            int rowStride,
            int pixelStride,
            int width,
            int height,
            byte[] output,
            int outputOffset,
            int outputPixelStride,
            int outputRowStride
    ) {
        if (source == null || rowStride <= 0 || pixelStride <= 0) {
            throw new IllegalArgumentException("A YUV plane layout is invalid.");
        }
        for (int row = 0; row < height; row++) {
            long inputRow = (long) row * rowStride;
            long outputRow = (long) outputOffset + (long) row * outputRowStride;
            for (int column = 0; column < width; column++) {
                long inputIndex = inputRow + (long) column * pixelStride;
                long outputIndex = outputRow + (long) column * outputPixelStride;
                if (inputIndex >= source.length || outputIndex >= output.length) {
                    throw new IllegalArgumentException("A YUV plane is shorter than its declared strides.");
                }
                output[(int) outputIndex] = source[(int) inputIndex];
            }
        }
    }

    private static int clampColor(int value) {
        return Math.max(0, Math.min(255, value));
    }
}
