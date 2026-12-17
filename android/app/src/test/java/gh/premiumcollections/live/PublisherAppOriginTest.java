package gh.premiumcollections.live;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import org.junit.Test;

public class PublisherAppOriginTest {
    @Test
    public void acceptsTheConfiguredHttpsOriginAndNormalizesPaths() {
        assertEquals(
                "https://premium-collections.onrender.com",
                PublisherAppOrigin.resolveConfiguredOrigin(
                        "https://premium-collections.onrender.com/",
                        "https://premium-collections.onrender.com/business/live"
                )
        );
    }

    @Test
    public void rejectsHttpLocalAndCredentialBearingOrigins() {
        assertThrows(
                IllegalArgumentException.class,
                () -> PublisherAppOrigin.requireSecureOrigin("http://premium-collections.onrender.com")
        );
        assertThrows(
                IllegalArgumentException.class,
                () -> PublisherAppOrigin.requireSecureOrigin("https://localhost:4173")
        );
        assertThrows(
                IllegalArgumentException.class,
                () -> PublisherAppOrigin.requireSecureOrigin("https://[::1]:4173")
        );
        assertThrows(
                IllegalArgumentException.class,
                () -> PublisherAppOrigin.requireSecureOrigin(
                        "https://owner:token@premium-collections.onrender.com"
                )
        );
    }

    @Test
    public void rejectsAnOriginDifferentFromTheConfiguredApplication() {
        assertThrows(
                IllegalArgumentException.class,
                () -> PublisherAppOrigin.resolveConfiguredOrigin(
                        "https://premium-collections.onrender.com",
                        "https://attacker.example"
                )
        );
    }
}
