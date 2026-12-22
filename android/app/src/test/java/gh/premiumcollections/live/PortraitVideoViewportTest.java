package gh.premiumcollections.live;

import static org.junit.Assert.assertEquals;

import com.pedro.encoder.utils.ViewPort;
import com.pedro.encoder.utils.gl.AspectRatioMode;
import com.pedro.encoder.utils.gl.SizeCalculator;

import org.junit.Test;

public class PortraitVideoViewportTest {

    @Test
    public void portraitEncodingUsesTheEntire720By1280OutputFrame() {
        ViewPort viewport = SizeCalculator.calculateViewPortEncoder(
                720,
                1280,
                true
        );

        assertEquals(0, viewport.getX());
        assertEquals(0, viewport.getY());
        assertEquals(720, viewport.getWidth());
        assertEquals(1280, viewport.getHeight());
    }

    @Test
    public void aspectFillCropsTheSidesInsteadOfLetterboxingThePortraitPreview() {
        ViewPort viewport = SizeCalculator.calculateViewPort(
                AspectRatioMode.Fill,
                720,
                1600,
                720,
                1280
        );

        assertEquals(-90, viewport.getX());
        assertEquals(0, viewport.getY());
        assertEquals(900, viewport.getWidth());
        assertEquals(1600, viewport.getHeight());
    }
}
