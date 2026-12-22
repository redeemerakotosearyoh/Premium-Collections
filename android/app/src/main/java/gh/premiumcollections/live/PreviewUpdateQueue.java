package gh.premiumcollections.live;

import java.util.Objects;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

final class PreviewUpdateQueue {

    private final MainThreadDispatcher dispatcher;
    private final AtomicLong latestGeneration = new AtomicLong();
    private final AtomicBoolean destroyed = new AtomicBoolean();

    PreviewUpdateQueue(MainThreadDispatcher dispatcher) {
        this.dispatcher = Objects.requireNonNull(dispatcher);
    }

    long nextGeneration() {
        if (destroyed.get()) {
            return -1;
        }
        return latestGeneration.incrementAndGet();
    }

    boolean isCurrent(long generation) {
        return !destroyed.get() && latestGeneration.get() == generation;
    }

    boolean postLatest(long generation, Runnable action, Runnable onDiscarded) {
        Objects.requireNonNull(action);
        Objects.requireNonNull(onDiscarded);
        return dispatcher.post(() -> {
            if (isCurrent(generation)) {
                action.run();
            } else {
                onDiscarded.run();
            }
        });
    }

    boolean destroy(Runnable cleanup) {
        Objects.requireNonNull(cleanup);
        destroyed.set(true);
        latestGeneration.incrementAndGet();
        return dispatcher.post(cleanup);
    }
}
