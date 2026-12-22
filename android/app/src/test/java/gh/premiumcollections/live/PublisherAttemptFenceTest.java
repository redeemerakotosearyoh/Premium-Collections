package gh.premiumcollections.live;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class PublisherAttemptFenceTest {

    @Test
    public void stoppingInvalidatesAnEarlierPublisherStart() {
        PublisherAttemptFence fence = new PublisherAttemptFence();
        long oldGeneration = fence.begin();

        assertTrue(fence.isCurrent(oldGeneration));

        fence.cancel();

        assertFalse(fence.isCurrent(oldGeneration));
    }

    @Test
    public void aNewStartDoesNotRestoreThePreviousGeneration() {
        PublisherAttemptFence fence = new PublisherAttemptFence();
        long oldGeneration = fence.begin();
        fence.cancel();
        long currentGeneration = fence.begin();

        assertFalse(fence.isCurrent(oldGeneration));
        assertTrue(fence.isCurrent(currentGeneration));
    }

    @Test
    public void staleBroadcastCloseCannotStopANewerPublisher() {
        PublisherAttemptFence fence = new PublisherAttemptFence();

        assertFalse(fence.matchesBroadcast("old-broadcast", "new-broadcast"));
        assertTrue(fence.matchesBroadcast("new-broadcast", "new-broadcast"));
    }
}
