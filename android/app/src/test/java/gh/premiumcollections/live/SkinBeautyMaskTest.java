package gh.premiumcollections.live;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import org.junit.Test;

public class SkinBeautyMaskTest {

    @Test
    public void disabledFaceDetectionReturnsAnEmptyMask() {
        float[] probabilities = filledProbabilities(0.9f);

        byte[] mask = SkinBeautyMask.fromSegmentation(probabilities, false, 0);

        assertEquals(0, unsigned(mask[0]));
        assertEquals(0, unsigned(mask[mask.length - 1]));
    }

    @Test
    public void mapsFaceSkinConfidenceAndRejectsOtherClasses() {
        float[] probabilities = new float[SkinBeautyMask.SIZE * SkinBeautyMask.SIZE
                * SkinBeautyMask.CLASSES];
        setClassProbability(probabilities, 0, 0, 3, 0.8f);
        setClassProbability(probabilities, SkinBeautyMask.SIZE - 1, 0, 3, 0.1f);
        setClassProbability(probabilities, 0, 0, 2, 1f);

        byte[] mask = SkinBeautyMask.fromSegmentation(probabilities, true, 0);

        assertEquals(204, unsigned(mask[0]));
        assertEquals(0, unsigned(mask[SkinBeautyMask.SIZE - 1]));
    }

    @Test
    public void rotatesTheMaskToMatchTheCameraFrame() {
        float[] probabilities = new float[SkinBeautyMask.SIZE * SkinBeautyMask.SIZE
                * SkinBeautyMask.CLASSES];
        setClassProbability(probabilities, SkinBeautyMask.SIZE - 1, 0, 3, 1f);

        byte[] mask = SkinBeautyMask.fromSegmentation(probabilities, true, 90);

        assertEquals(255, unsigned(mask[0]));
    }

    @Test
    public void rejectsUnexpectedSegmentationShape() {
        assertThrows(
                IllegalArgumentException.class,
                () -> SkinBeautyMask.fromSegmentation(new float[1], true, 0)
        );
    }

    private static float[] filledProbabilities(float value) {
        float[] probabilities = new float[SkinBeautyMask.SIZE * SkinBeautyMask.SIZE
                * SkinBeautyMask.CLASSES];
        for (int pixel = 0; pixel < SkinBeautyMask.SIZE * SkinBeautyMask.SIZE; pixel++) {
            probabilities[pixel * SkinBeautyMask.CLASSES + 3] = value;
        }
        return probabilities;
    }

    private static void setClassProbability(
            float[] probabilities,
            int x,
            int y,
            int classIndex,
            float value
    ) {
        int offset = (y * SkinBeautyMask.SIZE + x) * SkinBeautyMask.CLASSES + classIndex;
        probabilities[offset] = value;
    }

    private static int unsigned(byte value) {
        return value & 0xff;
    }
}
