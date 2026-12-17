package gh.premiumcollections.live;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class Yuv420ToNv21ConverterTest {

    @Test
    public void convertsPaddedYuvPlanesToContiguousNv21WithoutLosingChroma() {
        byte[] y = new byte[24];
        for (int row = 0; row < 4; row++) {
            for (int column = 0; column < 4; column++) {
                y[row * 6 + column] = (byte) (10 + row * 4 + column);
            }
        }
        byte[] u = { 1, 99, 2, 99, 99, 3, 99, 4 };
        byte[] v = { 11, 99, 12, 99, 99, 13, 99, 14 };

        byte[] result = Yuv420ToNv21Converter.convert(
                4,
                4,
                new byte[][] { y, u, v },
                new int[] { 6, 5, 5 },
                new int[] { 1, 2, 2 }
        );

        assertEquals(24, result.length);
        assertEquals(10, result[0] & 0xff);
        assertEquals(25, result[15] & 0xff);
        assertEquals(11, result[16] & 0xff);
        assertEquals(1, result[17] & 0xff);
        assertEquals(12, result[18] & 0xff);
        assertEquals(2, result[19] & 0xff);
        assertEquals(13, result[20] & 0xff);
        assertEquals(3, result[21] & 0xff);
        assertEquals(14, result[22] & 0xff);
        assertEquals(4, result[23] & 0xff);
    }

    @Test
    public void convertsLimitedRangeYuvToRgbWithDistinctColourChannels() {
        float[] red = new float[3];
        float[] blue = new float[3];

        Yuv420ToNv21Converter.convertLimitedRangeToRgb(100, 90, 240, red, 0);
        Yuv420ToNv21Converter.convertLimitedRangeToRgb(100, 240, 110, blue, 0);

        assertTrue(red[0] > red[1]);
        assertTrue(red[0] > red[2]);
        assertTrue(blue[2] > blue[0]);
        assertTrue(blue[2] > blue[1]);
    }
}
