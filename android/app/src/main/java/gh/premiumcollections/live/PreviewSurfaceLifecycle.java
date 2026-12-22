package gh.premiumcollections.live;

import java.util.Objects;

final class PreviewSurfaceLifecycle<Stream, View, Surface> {

    interface Listener<View, Surface> {
        void onAvailable(View view, Surface surface, int width, int height);

        void onSizeChanged(View view, Surface surface, int width, int height);

        boolean onDestroyed(View view, Surface surface);
    }

    interface Port<Stream, View, Surface> {
        void setListener(View view, Listener<View, Surface> listener);

        boolean isSurfaceAvailable(View view);

        Surface getSurface(View view);

        int getWidth(View view);

        int getHeight(View view);

        boolean isCurrentSurface(View view, Surface surface);

        boolean isCurrentStream(Stream stream);

        boolean isPreviewStarted(Stream stream);

        void startPreview(Stream stream, Surface surface, int width, int height);

        void stopPreview(Stream stream);

        void updatePreviewSize(Stream stream, int width, int height);

        void onInvalidSurface(IllegalArgumentException error);
    }

    private final MainThreadDispatcher mainThreadDispatcher;
    private final Port<Stream, View, Surface> port;
    private Binding binding;
    private Stream activeStream;
    private Surface activeSurface;
    private boolean activityResumed = true;

    PreviewSurfaceLifecycle(
            MainThreadDispatcher mainThreadDispatcher,
            Port<Stream, View, Surface> port
    ) {
        this.mainThreadDispatcher = Objects.requireNonNull(mainThreadDispatcher);
        this.port = Objects.requireNonNull(port);
    }

    void setBinding(Stream stream, View view) {
        mainThreadDispatcher.assertMainThread();
        if (binding != null && binding.stream == stream && binding.view == view) {
            startIfSurfaceIsAlreadyAvailable(binding);
            return;
        }

        Binding previous = binding;
        binding = null;
        if (previous != null) {
            port.setListener(previous.view, null);
            stopPreview(previous.stream);
        }

        if (view == null) {
            return;
        }

        Binding next = new Binding(stream, view);
        binding = next;
        port.setListener(view, next.listener);
        startIfSurfaceIsAlreadyAvailable(next);
    }

    void clearStream(Stream stream) {
        mainThreadDispatcher.assertMainThread();
        if (binding != null && binding.stream == stream) {
            setBinding(null, binding.view);
        } else {
            stopPreview(stream);
        }
    }

    void setActivityResumed(boolean resumed) {
        mainThreadDispatcher.assertMainThread();
        if (activityResumed == resumed) {
            return;
        }
        activityResumed = resumed;
        if (!resumed) {
            if (binding != null) {
                stopPreview(binding.stream);
            }
            return;
        }
        if (binding != null) {
            startIfSurfaceIsAlreadyAvailable(binding);
        }
    }

    private void startIfSurfaceIsAlreadyAvailable(Binding expected) {
        if (!activityResumed || expected != binding || expected.stream == null
                || !port.isCurrentStream(expected.stream)
                || !port.isSurfaceAvailable(expected.view)) {
            return;
        }
        Surface surface = port.getSurface(expected.view);
        onSurfaceAvailable(
                expected,
                surface,
                port.getWidth(expected.view),
                port.getHeight(expected.view)
        );
    }

    private void onSurfaceAvailable(
            Binding expected,
            Surface surface,
            int width,
            int height
    ) {
        mainThreadDispatcher.assertMainThread();
        if (expected != binding || !activityResumed
                || expected.stream == null
                || !port.isCurrentStream(expected.stream)
                || width <= 0 || height <= 0
                || !port.isCurrentSurface(expected.view, surface)) {
            return;
        }
        if (activeStream == expected.stream && activeSurface == surface
                && port.isPreviewStarted(expected.stream)) {
            return;
        }

        stopPreview(expected.stream);
        try {
            port.startPreview(expected.stream, surface, width, height);
            activeStream = expected.stream;
            activeSurface = surface;
        } catch (IllegalArgumentException error) {
            port.onInvalidSurface(error);
        }
    }

    private void onSurfaceSizeChanged(
            Binding expected,
            View view,
            Surface surface,
            int width,
            int height
    ) {
        mainThreadDispatcher.assertMainThread();
        if (expected != binding || view != expected.view
                || !activityResumed || width <= 0 || height <= 0
                || !port.isCurrentSurface(view, surface)) {
            return;
        }
        if (activeStream != expected.stream || activeSurface != surface
                || !port.isPreviewStarted(expected.stream)) {
            onSurfaceAvailable(expected, surface, width, height);
            return;
        }
        port.updatePreviewSize(expected.stream, width, height);
    }

    private boolean onSurfaceDestroyed(Binding expected, View view, Surface surface) {
        mainThreadDispatcher.assertMainThread();
        if (expected == binding && view == expected.view
                && activeStream == expected.stream
                && activeSurface == surface) {
            stopPreview(expected.stream);
        }
        return true;
    }

    private void stopPreview(Stream stream) {
        if (stream != null && port.isPreviewStarted(stream)) {
            port.stopPreview(stream);
        }
        if (activeStream == stream) {
            activeStream = null;
            activeSurface = null;
        }
    }

    private final class Binding {
        private final Stream stream;
        private final View view;
        private final Listener<View, Surface> listener;

        private Binding(Stream stream, View view) {
            this.stream = stream;
            this.view = view;
            this.listener = new Listener<View, Surface>() {
                @Override
                public void onAvailable(
                        View callbackView,
                        Surface surface,
                        int width,
                        int height
                ) {
                    if (callbackView == Binding.this.view) {
                        onSurfaceAvailable(Binding.this, surface, width, height);
                    }
                }

                @Override
                public void onSizeChanged(
                        View callbackView,
                        Surface surface,
                        int width,
                        int height
                ) {
                    onSurfaceSizeChanged(
                            Binding.this,
                            callbackView,
                            surface,
                            width,
                            height
                    );
                }

                @Override
                public boolean onDestroyed(View callbackView, Surface surface) {
                    return onSurfaceDestroyed(Binding.this, callbackView, surface);
                }
            };
        }
    }
}
