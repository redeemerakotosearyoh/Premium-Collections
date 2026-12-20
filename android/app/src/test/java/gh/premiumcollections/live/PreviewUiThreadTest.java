package gh.premiumcollections.live;

import static org.junit.Assert.assertEquals;

import java.util.ArrayDeque;
import java.util.Queue;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.Test;

public class PreviewUiThreadTest {

    @Test
    public void repeatedPreviewUpdatesRunOnlyWhenDispatched() {
        Queue<Runnable> mainQueue = new ArrayDeque<>();
        AtomicInteger updates = new AtomicInteger();
        AtomicBoolean activityAvailable = new AtomicBoolean(true);

        for (int index = 0; index < 3; index++) {
            PreviewUiThread.post(
                    mainQueue::add,
                    activityAvailable::get,
                    updates::incrementAndGet,
                    () -> {
                        throw new AssertionError("An active Activity was rejected.");
                    }
            );
        }

        assertEquals(0, updates.get());
        while (!mainQueue.isEmpty()) {
            mainQueue.remove().run();
        }
        assertEquals(3, updates.get());
    }

    @Test
    public void queuedPreviewUpdateIsIgnoredAfterTeardown() {
        Queue<Runnable> mainQueue = new ArrayDeque<>();
        AtomicBoolean activityAvailable = new AtomicBoolean(true);
        AtomicInteger updates = new AtomicInteger();
        AtomicInteger rejected = new AtomicInteger();

        PreviewUiThread.post(
                mainQueue::add,
                activityAvailable::get,
                updates::incrementAndGet,
                rejected::incrementAndGet
        );
        activityAvailable.set(false);
        mainQueue.remove().run();

        assertEquals(0, updates.get());
        assertEquals(1, rejected.get());
    }

    @Test
    public void webViewSnapshotIsReadOnDispatchAndPassedToContinuation() {
        Queue<Runnable> mainQueue = new ArrayDeque<>();
        AtomicInteger reads = new AtomicInteger();
        AtomicReference<String> capturedValue = new AtomicReference<>();
        AtomicBoolean activityAvailable = new AtomicBoolean(true);

        PreviewUiThread.capture(
                mainQueue::add,
                activityAvailable::get,
                () -> {
                    reads.incrementAndGet();
                    return "https://premium-collections.onrender.com/";
                },
                capturedValue::set,
                error -> {
                    throw new AssertionError("The snapshot should have succeeded.", error);
                },
                () -> {
                    throw new AssertionError("An active Activity was rejected.");
                }
        );

        assertEquals(0, reads.get());
        mainQueue.remove().run();
        assertEquals(1, reads.get());
        assertEquals("https://premium-collections.onrender.com/", capturedValue.get());
    }

    @Test
    public void queuedWebViewSnapshotIsNotReadAfterTeardown() {
        Queue<Runnable> mainQueue = new ArrayDeque<>();
        AtomicInteger reads = new AtomicInteger();
        AtomicInteger rejected = new AtomicInteger();
        AtomicBoolean activityAvailable = new AtomicBoolean(true);

        PreviewUiThread.capture(
                mainQueue::add,
                activityAvailable::get,
                () -> {
                    reads.incrementAndGet();
                    return "https://premium-collections.onrender.com/";
                },
                value -> {
                    throw new AssertionError("A stale snapshot must not be used.");
                },
                error -> {
                    throw new AssertionError("The snapshot should not be read.", error);
                },
                rejected::incrementAndGet
        );
        activityAvailable.set(false);
        mainQueue.remove().run();

        assertEquals(0, reads.get());
        assertEquals(1, rejected.get());
    }

    @Test
    public void snapshotIsDiscardedWhenTeardownOccursDuringCapture() {
        Queue<Runnable> mainQueue = new ArrayDeque<>();
        AtomicBoolean activityAvailable = new AtomicBoolean(true);
        AtomicInteger continued = new AtomicInteger();
        AtomicInteger rejected = new AtomicInteger();

        PreviewUiThread.capture(
                mainQueue::add,
                activityAvailable::get,
                () -> {
                    activityAvailable.set(false);
                    return "https://premium-collections.onrender.com/";
                },
                value -> continued.incrementAndGet(),
                error -> {
                    throw new AssertionError("The snapshot should have succeeded.", error);
                },
                rejected::incrementAndGet
        );
        mainQueue.remove().run();

        assertEquals(0, continued.get());
        assertEquals(1, rejected.get());
    }
}
