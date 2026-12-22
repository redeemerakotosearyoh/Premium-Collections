package gh.premiumcollections.live;

import java.util.concurrent.atomic.AtomicLong;

final class PublisherAttemptFence {
    private final AtomicLong generation = new AtomicLong();

    long begin() {
        return generation.incrementAndGet();
    }

    long cancel() {
        return generation.incrementAndGet();
    }

    boolean isCurrent(long expectedGeneration) {
        return expectedGeneration > 0
                && generation.get() == expectedGeneration;
    }

    boolean matchesBroadcast(String expectedBroadcastId, String activeBroadcastId) {
        return expectedBroadcastId == null
                || activeBroadcastId == null
                || expectedBroadcastId.equals(activeBroadcastId);
    }
}
