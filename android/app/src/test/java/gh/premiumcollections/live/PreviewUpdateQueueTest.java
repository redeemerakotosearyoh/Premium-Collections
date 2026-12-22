package gh.premiumcollections.live;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.assertThrows;

import java.util.ArrayDeque;
import java.util.Queue;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.Test;

public class PreviewUpdateQueueTest {

    @Test
    public void backgroundPluginUpdatesRunOnlyWhenDispatchedOnMainThread() {
        FakeScheduler scheduler = new FakeScheduler();
        MainThreadDispatcher dispatcher = new MainThreadDispatcher(scheduler);
        PreviewUpdateQueue updates = new PreviewUpdateQueue(dispatcher);
        AtomicInteger appliedUpdates = new AtomicInteger();
        long generation = updates.nextGeneration();

        assertTrue(updates.postLatest(
                generation,
                () -> {
                    dispatcher.assertMainThread();
                    appliedUpdates.incrementAndGet();
                },
                () -> {
                }
        ));
        assertEquals(0, appliedUpdates.get());
        scheduler.runAll(true);
        assertEquals(1, appliedUpdates.get());
    }

    @Test
    public void dispatcherRejectsViewWorkExecutedOffMainThread() {
        FakeScheduler scheduler = new FakeScheduler();
        MainThreadDispatcher dispatcher = new MainThreadDispatcher(scheduler);
        AtomicInteger appliedUpdates = new AtomicInteger();

        dispatcher.post(appliedUpdates::incrementAndGet);

        assertThrows(IllegalStateException.class, () -> scheduler.runAll(false));
        assertEquals(0, appliedUpdates.get());
    }

    @Test
    public void rapidBoundsUpdatesDiscardStaleCallbacks() {
        FakeScheduler scheduler = new FakeScheduler();
        PreviewUpdateQueue updates = new PreviewUpdateQueue(
                new MainThreadDispatcher(scheduler)
        );
        AtomicInteger appliedGeneration = new AtomicInteger();
        AtomicInteger discardedUpdates = new AtomicInteger();

        for (int generation = 1; generation <= 100; generation++) {
            long current = updates.nextGeneration();
            int value = generation;
            assertTrue(updates.postLatest(
                    current,
                    () -> appliedGeneration.set(value),
                    discardedUpdates::incrementAndGet
            ));
        }

        scheduler.runAll(true);

        assertEquals(100, appliedGeneration.get());
        assertEquals(99, discardedUpdates.get());
    }

    @Test
    public void destructionDiscardsPendingUpdatesAndRunsCleanupOnMainThread() {
        FakeScheduler scheduler = new FakeScheduler();
        MainThreadDispatcher dispatcher = new MainThreadDispatcher(scheduler);
        PreviewUpdateQueue updates = new PreviewUpdateQueue(dispatcher);
        AtomicInteger appliedUpdates = new AtomicInteger();
        AtomicInteger discardedUpdates = new AtomicInteger();
        AtomicInteger cleanups = new AtomicInteger();
        long generation = updates.nextGeneration();

        updates.postLatest(
                generation,
                appliedUpdates::incrementAndGet,
                discardedUpdates::incrementAndGet
        );
        assertTrue(updates.destroy(() -> {
            dispatcher.assertMainThread();
            cleanups.incrementAndGet();
        }));

        scheduler.runAll(true);

        assertEquals(0, appliedUpdates.get());
        assertEquals(1, discardedUpdates.get());
        assertEquals(1, cleanups.get());
        assertTrue(updates.nextGeneration() < 0);
        assertFalse(updates.isCurrent(generation));
    }

    private static final class FakeScheduler implements MainThreadDispatcher.Scheduler {

        private final Queue<Runnable> tasks = new ArrayDeque<>();
        private boolean mainThread;

        @Override
        public boolean isMainThread() {
            return mainThread;
        }

        @Override
        public boolean post(Runnable task) {
            tasks.add(task);
            return true;
        }

        private void runAll(boolean onMainThread) {
            mainThread = onMainThread;
            while (!tasks.isEmpty()) {
                tasks.remove().run();
            }
        }
    }
}
