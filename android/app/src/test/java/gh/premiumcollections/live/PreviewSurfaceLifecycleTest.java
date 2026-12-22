package gh.premiumcollections.live;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.assertThrows;

import java.util.IdentityHashMap;
import java.util.Map;

import org.junit.Test;

public class PreviewSurfaceLifecycleTest {

    @Test
    public void bindingWaitsForSurfaceAvailabilityBeforeStartingRootEncoder() {
        Fixture fixture = new Fixture();
        FakeStream stream = new FakeStream();
        FakeView view = new FakeView();

        fixture.onMain(() -> fixture.lifecycle.setBinding(stream, view));

        assertEquals(0, stream.startCount);
        FakeSurface surface = new FakeSurface(true);
        fixture.onMain(() -> fixture.port.makeAvailable(view, surface, 720, 1280));

        assertEquals(1, stream.startCount);
        assertSame(surface, stream.lastSurface);
        assertEquals(720, stream.lastWidth);
        assertEquals(1280, stream.lastHeight);
    }

    @Test
    public void availableSurfaceIsUsedWhenStreamBindsAfterTheView() {
        Fixture fixture = new Fixture();
        FakeStream stream = new FakeStream();
        FakeView view = new FakeView();
        FakeSurface surface = new FakeSurface(true);

        fixture.onMain(() -> fixture.lifecycle.setBinding(null, view));
        fixture.onMain(() -> fixture.port.makeAvailable(view, surface, 720, 1280));
        assertEquals(0, stream.startCount);

        fixture.onMain(() -> fixture.lifecycle.setBinding(stream, view));

        assertEquals(1, stream.startCount);
        assertSame(surface, stream.lastSurface);
    }

    @Test
    public void detachedBindingIgnoresAQueuedAvailabilityCallback() {
        Fixture fixture = new Fixture();
        FakeStream stream = new FakeStream();
        FakeView view = new FakeView();
        FakeSurface surface = new FakeSurface(true);

        fixture.onMain(() -> fixture.lifecycle.setBinding(stream, view));
        PreviewSurfaceLifecycle.Listener<FakeView, FakeSurface> stale =
                fixture.port.listenerFor(view);
        fixture.onMain(() -> fixture.lifecycle.setBinding(null, null));
        fixture.onMain(() -> {
            view.surface = surface;
            view.available = true;
            stale.onAvailable(view, surface, 720, 1280);
        });

        assertEquals(0, stream.startCount);
        boolean[] destroyedAccepted = { false };
        fixture.onMain(() ->
                destroyedAccepted[0] = stale.onDestroyed(view, surface)
        );
        assertTrue(destroyedAccepted[0]);
    }

    @Test
    public void replacingViewIgnoresCallbacksFromThePreviousView() {
        Fixture fixture = new Fixture();
        FakeStream stream = new FakeStream();
        FakeView previous = new FakeView();
        FakeView current = new FakeView();
        FakeSurface staleSurface = new FakeSurface(true);
        FakeSurface currentSurface = new FakeSurface(true);

        fixture.onMain(() -> fixture.lifecycle.setBinding(stream, previous));
        PreviewSurfaceLifecycle.Listener<FakeView, FakeSurface> stale =
                fixture.port.listenerFor(previous);
        fixture.onMain(() -> fixture.lifecycle.setBinding(stream, current));
        fixture.onMain(() -> {
            previous.surface = staleSurface;
            previous.available = true;
            stale.onAvailable(previous, staleSurface, 720, 1280);
        });
        assertEquals(0, stream.startCount);

        fixture.onMain(() ->
                fixture.port.makeAvailable(current, currentSurface, 720, 1280)
        );

        assertEquals(1, stream.startCount);
        assertSame(currentSurface, stream.lastSurface);
    }

    @Test
    public void pauseAndSurfaceRecreationRestartOnlyThePreview() {
        Fixture fixture = new Fixture();
        FakeStream stream = new FakeStream();
        stream.publishing = true;
        FakeView view = new FakeView();
        FakeSurface firstSurface = new FakeSurface(true);

        fixture.onMain(() -> fixture.lifecycle.setBinding(stream, view));
        fixture.onMain(() -> fixture.port.makeAvailable(view, firstSurface, 720, 1280));
        fixture.onMain(() -> fixture.lifecycle.setActivityResumed(false));
        assertEquals(1, stream.stopCount);
        assertTrue(stream.publishing);

        fixture.onMain(() -> {
            view.available = false;
            view.surface = null;
            fixture.lifecycle.setActivityResumed(true);
        });
        assertEquals(1, stream.startCount);

        FakeSurface recreatedSurface = new FakeSurface(true);
        fixture.onMain(() ->
                fixture.port.makeAvailable(view, recreatedSurface, 720, 1280)
        );

        assertEquals(2, stream.startCount);
        assertSame(recreatedSurface, stream.lastSurface);
        assertTrue(stream.publishing);
    }

    @Test
    public void repeatedAvailabilityAndLayoutChangesDoNotRestartPreview() {
        Fixture fixture = new Fixture();
        FakeStream stream = new FakeStream();
        FakeView view = new FakeView();
        FakeSurface surface = new FakeSurface(true);

        fixture.onMain(() -> fixture.lifecycle.setBinding(stream, view));
        fixture.onMain(() -> fixture.port.makeAvailable(view, surface, 720, 1280));
        fixture.onMain(() -> {
            fixture.port.listenerFor(view).onAvailable(view, surface, 720, 1280);
            fixture.port.listenerFor(view).onSizeChanged(view, surface, 720, 1280);
            fixture.port.listenerFor(view).onSizeChanged(view, surface, 1080, 1920);
        });

        assertEquals(1, stream.startCount);
        assertEquals(2, stream.resizeCount);
        assertEquals(1080, stream.lastWidth);
        assertEquals(1920, stream.lastHeight);
    }

    @Test
    public void destroyingPreviewDoesNotStopAnActivePublishingStream() {
        Fixture fixture = new Fixture();
        FakeStream stream = new FakeStream();
        stream.publishing = true;
        FakeView view = new FakeView();
        FakeSurface surface = new FakeSurface(true);

        fixture.onMain(() -> fixture.lifecycle.setBinding(stream, view));
        fixture.onMain(() -> fixture.port.makeAvailable(view, surface, 720, 1280));
        fixture.onMain(() -> assertTrue(
                fixture.port.listenerFor(view).onDestroyed(view, surface)
        ));

        assertEquals(1, stream.stopCount);
        assertFalse(stream.previewStarted);
        assertTrue(stream.publishing);
    }

    @Test
    public void nullOrInvalidTexturesNeverReachRootEncoder() {
        Fixture fixture = new Fixture();
        FakeStream stream = new FakeStream();
        FakeView view = new FakeView();

        fixture.onMain(() -> fixture.lifecycle.setBinding(stream, view));
        fixture.onMain(() -> fixture.port.makeAvailable(view, null, 720, 1280));
        fixture.onMain(() ->
                fixture.port.makeAvailable(view, new FakeSurface(false), 720, 1280)
        );
        assertEquals(0, stream.startCount);

        FakeSurface validSurface = new FakeSurface(true);
        fixture.onMain(() ->
                fixture.port.makeAvailable(view, validSurface, 720, 1280)
        );
        assertEquals(1, stream.startCount);
        assertSame(validSurface, stream.lastSurface);
    }

    @Test
    public void lifecycleOperationsRequireMainThreadOwnership() {
        Fixture fixture = new Fixture();

        assertThrows(
                IllegalStateException.class,
                () -> fixture.lifecycle.setBinding(new FakeStream(), new FakeView())
        );
    }

    @Test
    public void releasingAnUnboundStreamStillDetachesItsPreview() {
        Fixture fixture = new Fixture();
        FakeStream stream = new FakeStream();
        stream.previewStarted = true;

        fixture.onMain(() -> fixture.lifecycle.clearStream(stream));

        assertEquals(1, stream.stopCount);
        assertFalse(stream.previewStarted);
    }

    private static final class Fixture {
        private final FakeScheduler scheduler = new FakeScheduler();
        private final FakePort port = new FakePort(scheduler);
        private final PreviewSurfaceLifecycle<FakeStream, FakeView, FakeSurface>
                lifecycle = new PreviewSurfaceLifecycle<>(
                        new MainThreadDispatcher(scheduler),
                        port
                );

        private void onMain(Runnable task) {
            scheduler.mainThread = true;
            try {
                task.run();
            } finally {
                scheduler.mainThread = false;
            }
        }
    }

    private static final class FakeScheduler implements MainThreadDispatcher.Scheduler {
        private boolean mainThread;

        @Override
        public boolean isMainThread() {
            return mainThread;
        }

        @Override
        public boolean post(Runnable task) {
            return false;
        }
    }

    private static final class FakeStream {
        private boolean current = true;
        private boolean previewStarted;
        private boolean publishing;
        private int startCount;
        private int stopCount;
        private int resizeCount;
        private int lastWidth;
        private int lastHeight;
        private FakeSurface lastSurface;
    }

    private static final class FakeView {
        private boolean available;
        private FakeSurface surface;
        private int width;
        private int height;
    }

    private static final class FakeSurface {
        private final boolean valid;

        private FakeSurface(boolean valid) {
            this.valid = valid;
        }
    }

    private static final class FakePort implements
            PreviewSurfaceLifecycle.Port<FakeStream, FakeView, FakeSurface> {
        private final FakeScheduler scheduler;
        private final Map<FakeView, PreviewSurfaceLifecycle.Listener<FakeView, FakeSurface>>
                listeners = new IdentityHashMap<>();

        private FakePort(FakeScheduler scheduler) {
            this.scheduler = scheduler;
        }

        private void assertMainThread() {
            assertTrue(scheduler.isMainThread());
        }

        private PreviewSurfaceLifecycle.Listener<FakeView, FakeSurface> listenerFor(
                FakeView view
        ) {
            return listeners.get(view);
        }

        private void makeAvailable(
                FakeView view,
                FakeSurface surface,
                int width,
                int height
        ) {
            assertMainThread();
            view.available = true;
            view.surface = surface;
            view.width = width;
            view.height = height;
            PreviewSurfaceLifecycle.Listener<FakeView, FakeSurface> listener =
                    listeners.get(view);
            if (listener != null) {
                listener.onAvailable(view, surface, width, height);
            }
        }

        @Override
        public void setListener(
                FakeView view,
                PreviewSurfaceLifecycle.Listener<FakeView, FakeSurface> listener
        ) {
            assertMainThread();
            if (listener == null) {
                listeners.remove(view);
            } else {
                listeners.put(view, listener);
            }
        }

        @Override
        public boolean isSurfaceAvailable(FakeView view) {
            assertMainThread();
            return view.available;
        }

        @Override
        public FakeSurface getSurface(FakeView view) {
            assertMainThread();
            return view.surface;
        }

        @Override
        public int getWidth(FakeView view) {
            assertMainThread();
            return view.width;
        }

        @Override
        public int getHeight(FakeView view) {
            assertMainThread();
            return view.height;
        }

        @Override
        public boolean isCurrentSurface(FakeView view, FakeSurface surface) {
            assertMainThread();
            return surface != null && surface.valid
                    && view.available && view.surface == surface;
        }

        @Override
        public boolean isCurrentStream(FakeStream stream) {
            assertMainThread();
            return stream.current;
        }

        @Override
        public boolean isPreviewStarted(FakeStream stream) {
            assertMainThread();
            return stream.previewStarted;
        }

        @Override
        public void startPreview(
                FakeStream stream,
                FakeSurface surface,
                int width,
                int height
        ) {
            assertMainThread();
            assertTrue(surface != null && surface.valid);
            stream.startCount++;
            stream.previewStarted = true;
            stream.lastSurface = surface;
            stream.lastWidth = width;
            stream.lastHeight = height;
        }

        @Override
        public void stopPreview(FakeStream stream) {
            assertMainThread();
            stream.stopCount++;
            stream.previewStarted = false;
        }

        @Override
        public void updatePreviewSize(
                FakeStream stream,
                int width,
                int height
        ) {
            assertMainThread();
            stream.resizeCount++;
            stream.lastWidth = width;
            stream.lastHeight = height;
        }

        @Override
        public void onInvalidSurface(IllegalArgumentException error) {
            assertMainThread();
        }
    }
}
