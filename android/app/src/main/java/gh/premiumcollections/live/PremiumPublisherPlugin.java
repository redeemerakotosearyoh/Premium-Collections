package gh.premiumcollections.live;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.drawable.Drawable;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.TextureView;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Bridge;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.PermissionCallback;
import com.getcapacitor.annotation.Permission;

import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;

@CapacitorPlugin(
        name = "PremiumPublisher",
        permissions = {
                @Permission(
                        strings = { Manifest.permission.CAMERA },
                        alias = "camera"
                ),
                @Permission(
                        strings = { Manifest.permission.RECORD_AUDIO },
                        alias = "microphone"
                ),
                @Permission(
                        strings = { Manifest.permission.POST_NOTIFICATIONS },
                        alias = "notifications"
                )
        }
)
public class PremiumPublisherPlugin extends Plugin
        implements PublisherForegroundService.StatusListener,
        PublisherForegroundService.BeautyStatusListener {

    private static final String TAG = "PremiumPublisherPlugin";
    private static final long PUBLISHER_STOP_TIMEOUT_MS = 15_000;
    private static final float PORTRAIT_PREVIEW_ASPECT_RATIO = 9f / 16f;
    private final Handler mainThreadHandler = new Handler(Looper.getMainLooper());
    private final PublisherStopCoordinator publisherStopCoordinator =
            new PublisherStopCoordinator();
    private final ExecutorService publisherStartExecutor =
            Executors.newSingleThreadExecutor();
    private final ExecutorService previewViewExecutor =
            Executors.newSingleThreadExecutor();
    private final Object previewLifecycleLock = new Object();
    private volatile boolean pluginDestroyed;
    private boolean publisherStartRequested;
    private long publisherStartGeneration;

    @Override
    public void load() {
        PublisherForegroundService.setStatusListener(this);
        PublisherForegroundService.setBeautyStatusListener(this);
    }

    private TextureView previewView;
    private ViewGroup previewParent;
    private View previewWebView;
    private Drawable originalWebViewBackground;
    private Drawable originalParentBackground;
    private boolean previewBackgroundsCaptured;

    @Override
    protected void handleOnDestroy() {
        synchronized (previewLifecycleLock) {
            pluginDestroyed = true;
        }
        publisherStopCoordinator.shutdown(
                "The Android Activity was destroyed before publisher shutdown was confirmed."
        );
        Activity activity = getActivity();
        if (activity == null) {
            clearPreviewReferences();
            enqueueServicePreviewView(null);
            previewViewExecutor.shutdown();
        } else {
            activity.runOnUiThread(() -> {
                if (!activity.isFinishing()
                        && !activity.isDestroyed()
                        && getActivity() == activity) {
                    removePreview();
                } else {
                    clearPreviewReferences();
                    enqueueServicePreviewView(null);
                }
                previewViewExecutor.shutdown();
            });
        }
        publisherStartExecutor.shutdownNow();
        PublisherForegroundService.setStatusListener(null);
        PublisherForegroundService.setBeautyStatusListener(null);
    }

    @PluginMethod
    public void updatePreviewBounds(PluginCall call) {
        boolean visible = call.getBoolean("visible", false);
        double x = 0;
        double y = 0;
        double width = 0;
        double height = 0;
        if (visible) {
            x = call.getDouble("x", Double.NaN);
            y = call.getDouble("y", Double.NaN);
            width = call.getDouble("width", Double.NaN);
            height = call.getDouble("height", Double.NaN);
            if (!Double.isFinite(x) || !Double.isFinite(y)
                    || !Double.isFinite(width) || !Double.isFinite(height)
                    || width <= 0 || height <= 0) {
                call.reject("Native preview bounds are invalid.");
                return;
            }
        }

        Activity activity = getActivity();
        if (activity == null || pluginDestroyed) {
            call.reject("The Android preview Activity is unavailable.");
            return;
        }

        final double previewX = x;
        final double previewY = y;
        final double previewWidth = width;
        final double previewHeight = height;
        PreviewUiThread.post(
                activity::runOnUiThread,
                () -> isPreviewActivityAvailable(activity),
                () -> {
                    synchronized (previewLifecycleLock) {
                        if (!isPreviewActivityAvailable(activity)) {
                            call.reject("The Android preview Activity is unavailable.");
                            return;
                        }
                        if (!visible) {
                            removePreview();
                            call.resolve();
                            return;
                        }
                        try {
                            updatePreviewBoundsOnUiThread(
                                    activity,
                                    previewX,
                                    previewY,
                                    previewWidth,
                                    previewHeight
                            );
                            call.resolve();
                        } catch (RuntimeException error) {
                            call.reject(
                                    "The native preview could not be updated.",
                                    error
                            );
                        }
                    }
                },
                () -> call.reject("The Android preview Activity is unavailable.")
        );
    }

    private void updatePreviewBoundsOnUiThread(
            Activity activity,
            double x,
            double y,
            double width,
            double height
    ) {
        if (!isPreviewActivityAvailable(activity)) {
            throw new IllegalStateException(
                    "The Android preview Activity is unavailable."
            );
        }
        View webView = getBridge().getWebView();
        if (webView == null || !webView.isAttachedToWindow()
                || !(webView.getParent() instanceof ViewGroup)) {
            throw new IllegalStateException(
                    "The Android web preview container is unavailable."
            );
        }
        ViewGroup parent = (ViewGroup) webView.getParent();
        if (!parent.isAttachedToWindow()) {
            throw new IllegalStateException(
                    "The Android web preview container is detached."
            );
        }
        if (previewView == null || previewParent != parent) {
            removePreview();
            previewParent = parent;
            previewWebView = webView;
            originalWebViewBackground = webView.getBackground();
            originalParentBackground = parent.getBackground();
            previewBackgroundsCaptured = true;
            webView.setBackgroundColor(Color.TRANSPARENT);
            parent.setBackgroundColor(Color.rgb(23, 23, 23));
            previewView = new TextureView(activity);
            previewView.setFocusable(false);
            previewView.setClickable(false);
            int webViewIndex = parent.indexOfChild(webView);
            parent.addView(
                    previewView,
                    Math.max(0, webViewIndex),
                    new ViewGroup.LayoutParams(1, 1)
            );
            enqueueServicePreviewView(previewView);
        }

        int[] webViewLocation = new int[2];
        int[] parentLocation = new int[2];
        webView.getLocationOnScreen(webViewLocation);
        parent.getLocationOnScreen(parentLocation);
        float density = getContext().getResources().getDisplayMetrics().density;
        int left = webViewLocation[0] - parentLocation[0]
                + Math.round((float) x * density);
        int top = webViewLocation[1] - parentLocation[1]
                + Math.round((float) y * density);
        int pixelWidth = Math.max(1, Math.round((float) width * density));
        int pixelHeight = Math.max(1, Math.round((float) height * density));
        ViewGroup.LayoutParams layoutParams = previewView.getLayoutParams();
        layoutParams.width = pixelWidth;
        layoutParams.height = pixelHeight;
        previewView.setLayoutParams(layoutParams);
        applyPortraitPreviewTransform(previewView, pixelWidth, pixelHeight);
        previewView.setX(left);
        previewView.setY(top);
        previewView.setVisibility(View.VISIBLE);
    }

    private boolean isPreviewActivityAvailable(Activity activity) {
        return !pluginDestroyed
                && getActivity() == activity
                && !activity.isFinishing()
                && !activity.isDestroyed();
    }

    private void enqueueServicePreviewView(TextureView view) {
        if (previewViewExecutor.isShutdown()) {
            return;
        }
        previewViewExecutor.execute(() -> {
            if (view == null || !pluginDestroyed) {
                try {
                    PublisherForegroundService.setPreviewView(view);
                } catch (RuntimeException error) {
                    Log.e(TAG, "Failed to update the native preview surface.", error);
                    if (view != null && !pluginDestroyed) {
                        JSObject status = new JSObject();
                        status.put("status", "failed");
                        status.put(
                                "message",
                                "The native camera preview could not be attached."
                        );
                        notifyListeners("publishingStatus", status);
                    }
                }
            }
        });
    }

    private static void applyPortraitPreviewTransform(
            TextureView view,
            int width,
            int height
    ) {
        float viewAspectRatio = (float) width / height;
        float scaleX = 1f;
        float scaleY = 1f;
        if (viewAspectRatio < PORTRAIT_PREVIEW_ASPECT_RATIO) {
            scaleX = PORTRAIT_PREVIEW_ASPECT_RATIO / viewAspectRatio;
        } else {
            scaleY = viewAspectRatio / PORTRAIT_PREVIEW_ASPECT_RATIO;
        }
        Matrix transform = new Matrix();
        transform.setScale(scaleX, scaleY, width / 2f, height / 2f);
        view.setTransform(transform);
    }

    private void removePreview() {
        TextureView oldPreview = previewView;
        ViewGroup oldParent = previewParent;
        View oldWebView = previewWebView;
        if (oldPreview != null) {
            enqueueServicePreviewView(null);
            if (oldParent != null && oldParent.isAttachedToWindow()
                    && oldPreview.getParent() == oldParent) {
                oldParent.removeView(oldPreview);
            }
        }
        if (oldParent != null && oldParent.isAttachedToWindow()
                && oldWebView != null
                && oldWebView.isAttachedToWindow()
                && oldWebView.getParent() == oldParent
                && previewBackgroundsCaptured) {
            oldWebView.setBackground(originalWebViewBackground);
            oldParent.setBackground(originalParentBackground);
        }
        clearPreviewReferences();
    }

    private void clearPreviewReferences() {
        previewView = null;
        previewParent = null;
        previewWebView = null;
        originalWebViewBackground = null;
        originalParentBackground = null;
        previewBackgroundsCaptured = false;
    }

    private boolean hasPermissions() {
        Activity activity = getActivity();
        if (activity == null) {
            return false;
        }
        return ContextCompat.checkSelfPermission(activity, Manifest.permission.CAMERA)
                        == PackageManager.PERMISSION_GRANTED
                && ContextCompat.checkSelfPermission(activity, Manifest.permission.RECORD_AUDIO)
                        == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasCameraPermission() {
        Activity activity = getActivity();
        return activity != null
                && ContextCompat.checkSelfPermission(
                        activity,
                        Manifest.permission.CAMERA
                ) == PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void requestCameraPreviewPermission(PluginCall call) {
        if (hasCameraPermission()) {
            call.resolve();
            return;
        }
        requestPermissionForAliases(
                new String[] { "camera" },
                call,
                "cameraPreviewPermissionResult"
        );
    }

    @PermissionCallback
    private void cameraPreviewPermissionResult(PluginCall call) {
        if (hasCameraPermission()) {
            call.resolve();
        } else {
            call.reject("Camera permission is required for the local preview.");
        }
    }

    @PluginMethod
    public void startPreview(PluginCall call) {
        if (!hasCameraPermission()) {
            call.reject("Camera permission is required for the local preview.");
            return;
        }
        Intent intent = new Intent(getContext(), PublisherForegroundService.class);
        intent.setAction(PublisherForegroundService.ACTION_PREVIEW_START);
        intent.putExtra(
                PublisherForegroundService.EXTRA_SATURATION,
                call.getInt("saturation", 100)
        );
        intent.putExtra(
                PublisherForegroundService.EXTRA_CLARITY,
                call.getInt("clarity", 100)
        );
        intent.putExtra(
                PublisherForegroundService.EXTRA_SKIN_SMOOTHING,
                call.getInt("skinSmoothing", 0)
        );
        intent.putExtra(
                PublisherForegroundService.EXTRA_BLEMISH_REDUCTION,
                call.getInt("blemishReduction", 0)
        );
        getContext().startService(intent);
        JSObject data = new JSObject();
        data.put("status", "preview");
        call.resolve(data);
    }

    @PluginMethod
    public void stopPreview(PluginCall call) {
        Intent intent = new Intent(getContext(), PublisherForegroundService.class);
        intent.setAction(PublisherForegroundService.ACTION_PREVIEW_STOP);
        getContext().startService(intent);
        call.resolve();
    }

    @PluginMethod
    public void requestPublishingPermissions(PluginCall call) {
        if (hasPermissions()) {
            call.resolve();
            return;
        }
        requestPermissionForAliases(
                new String[] { "camera", "microphone" },
                call,
                "publishingPermissionsResult"
        );
    }

    @PermissionCallback
    private void publishingPermissionsResult(PluginCall call) {
        if (hasPermissions()) {
            call.resolve();
        } else {
            call.reject("Camera and microphone permissions are required to go live.");
        }
    }

    @PluginMethod
    public void startPublishing(PluginCall call) {
        String broadcastId = call.getString("broadcastId");
        String authToken = call.getString("authToken");
        if (broadcastId == null || broadcastId.isEmpty()
                || authToken == null || authToken.isEmpty()) {
            call.reject("A broadcast ID and dashboard session are required.");
            return;
        }
        if (!hasPermissions()) {
            call.reject("Camera and microphone permissions are required.");
            return;
        }

        Activity activity = getActivity();
        if (activity == null || pluginDestroyed) {
            call.reject("The Android publishing Activity is unavailable.");
            return;
        }
        final android.content.Context applicationContext =
                getContext().getApplicationContext();
        final int saturation = call.getInt("saturation", 100);
        final int clarity = call.getInt("clarity", 100);
        final int skinSmoothing = call.getInt("skinSmoothing", 0);
        final int blemishReduction = call.getInt("blemishReduction", 0);

        PreviewUiThread.capture(
                activity::runOnUiThread,
                () -> isPreviewActivityAvailable(activity),
                () -> {
                    Bridge bridge = getBridge();
                    if (bridge == null) {
                        throw new IllegalStateException(
                                "The Android publishing bridge is unavailable."
                        );
                    }
                    android.webkit.WebView webView = bridge.getWebView();
                    if (webView == null) {
                        throw new IllegalStateException(
                                "The Premium Collections web view is unavailable."
                        );
                    }
                    return new PublishingOriginSnapshot(
                            bridge.getServerUrl(),
                            webView.getUrl()
                    );
                },
                snapshot -> enqueuePublishingStart(
                        applicationContext,
                        call,
                        broadcastId,
                        authToken,
                        saturation,
                        clarity,
                        skinSmoothing,
                        blemishReduction,
                        snapshot
                ),
                error -> call.reject(
                        "The Premium Collections publishing origin is unavailable.",
                        error
                ),
                () -> call.reject("The Android publishing Activity is unavailable.")
        );
    }

    private void enqueuePublishingStart(
            android.content.Context applicationContext,
            PluginCall call,
            String broadcastId,
            String authToken,
            int saturation,
            int clarity,
            int skinSmoothing,
            int blemishReduction,
            PublishingOriginSnapshot snapshot
    ) {
        try {
            publisherStartExecutor.execute(() -> {
                synchronized (previewLifecycleLock) {
                    if (pluginDestroyed) {
                        call.reject("The Android publishing Activity is unavailable.");
                        return;
                    }
                    final String appOrigin;
                    try {
                        appOrigin = PublisherAppOrigin.resolveConfiguredOrigin(
                                snapshot.configuredServerUrl,
                                snapshot.currentWebViewUrl
                        );
                    } catch (IllegalArgumentException error) {
                        call.reject(error.getMessage(), error);
                        return;
                    }

                    try {
                        Intent intent = new Intent(
                                applicationContext,
                                PublisherForegroundService.class
                        );
                        intent.setAction(PublisherForegroundService.ACTION_START);
                        intent.putExtra(
                                PublisherForegroundService.EXTRA_BROADCAST_ID,
                                broadcastId
                        );
                        intent.putExtra(
                                PublisherForegroundService.EXTRA_AUTH_TOKEN,
                                authToken
                        );
                        intent.putExtra(
                                PublisherForegroundService.EXTRA_APP_ORIGIN,
                                appOrigin
                        );
                        intent.putExtra(
                                PublisherForegroundService.EXTRA_SATURATION,
                                saturation
                        );
                        intent.putExtra(
                                PublisherForegroundService.EXTRA_CLARITY,
                                clarity
                        );
                        intent.putExtra(
                                PublisherForegroundService.EXTRA_SKIN_SMOOTHING,
                                skinSmoothing
                        );
                        intent.putExtra(
                                PublisherForegroundService.EXTRA_BLEMISH_REDUCTION,
                                blemishReduction
                        );
                        publisherStartGeneration++;
                        publisherStartRequested = true;
                        ContextCompat.startForegroundService(applicationContext, intent);
                        JSObject data = new JSObject();
                        data.put("status", "connecting");
                        call.resolve(data);
                    } catch (RuntimeException error) {
                        call.reject("The Android publisher could not be started.", error);
                    }
                }
            });
        } catch (RejectedExecutionException error) {
            call.reject("The Android publishing Activity is unavailable.", error);
        }
    }

    private static final class PublishingOriginSnapshot {
        private final String configuredServerUrl;
        private final String currentWebViewUrl;

        private PublishingOriginSnapshot(
                String configuredServerUrl,
                String currentWebViewUrl
        ) {
            this.configuredServerUrl = configuredServerUrl;
            this.currentWebViewUrl = currentWebViewUrl;
        }
    }

    @PluginMethod
    public void stopPublishing(PluginCall call) {
        synchronized (previewLifecycleLock) {
            if (pluginDestroyed) {
                call.reject("The Android Activity is unavailable.");
                return;
            }
            JSObject currentStatus = PublisherForegroundService.getStatusSnapshot();
            if ("idle".equals(currentStatus.optString("status"))
                    && !publisherStartRequested) {
                call.resolve();
                return;
            }

            String requestId = UUID.randomUUID().toString();
            long startGeneration = publisherStartGeneration;
            PendingPublisherStop pendingStop =
                    new PendingPublisherStop(call, requestId, startGeneration);
            if (!publisherStopCoordinator.add(requestId, pendingStop)) {
                call.reject("The Android publisher is shutting down.");
                return;
            }
            if (!mainThreadHandler.postDelayed(
                    pendingStop.timeout,
                    PUBLISHER_STOP_TIMEOUT_MS
            )) {
                publisherStopCoordinator.complete(
                        requestId,
                        "The native publisher shutdown timeout could not be scheduled."
                );
                return;
            }

            try {
                Intent intent = new Intent(getContext(), PublisherForegroundService.class);
                intent.setAction(PublisherForegroundService.ACTION_STOP);
                intent.putExtra(
                        PublisherForegroundService.EXTRA_STOP_REQUEST_ID,
                        requestId
                );
                getContext().startService(intent);
            } catch (RuntimeException error) {
                publisherStopCoordinator.complete(
                        requestId,
                        "The native publisher stop request could not be delivered."
                );
            }
        }
    }

    private final class PendingPublisherStop
            implements PublisherStopCoordinator.Completion {
        private final PluginCall call;
        private final String requestId;
        private final long startGeneration;
        private final Runnable timeout;

        private PendingPublisherStop(
                PluginCall call,
                String requestId,
                long startGeneration
        ) {
            this.call = call;
            this.requestId = requestId;
            this.startGeneration = startGeneration;
            this.timeout = () -> publisherStopCoordinator.complete(
                    this.requestId,
                    "Timed out waiting for the native publisher to stop."
            );
        }

        @Override
        public void onComplete(String errorMessage) {
            mainThreadHandler.removeCallbacks(timeout);
            if (errorMessage == null) {
                synchronized (previewLifecycleLock) {
                    if (publisherStartGeneration == startGeneration) {
                        publisherStartRequested = false;
                    }
                }
                call.resolve();
            } else {
                call.reject(errorMessage);
            }
        }
    }

    @PluginMethod
    public void switchCamera(PluginCall call) {
        PublisherForegroundService.switchCamera();
        call.resolve();
    }

    @PluginMethod
    public void updateAppearance(PluginCall call) {
        PublisherForegroundService.updateAppearance(
                call.getInt("saturation", 100),
                call.getInt("clarity", 100)
        );
        call.resolve();
    }

    @PluginMethod
    public void updateSkinBeauty(PluginCall call) {
        PublisherForegroundService.updateSkinBeauty(
                call.getInt("skinSmoothing", 0),
                call.getInt("blemishReduction", 0)
        );
        call.resolve();
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        JSObject data = PublisherForegroundService.getStatusSnapshot();
        call.resolve(data);
    }

    @PluginMethod
    public void getBeautyStatus(PluginCall call) {
        JSObject data = PublisherForegroundService.getBeautyStatusSnapshot();
        call.resolve(data);
    }

    @Override
    public void onStatusChanged(JSObject status) {
        publisherStopCoordinator.onStatusChanged(
                status.optString("status"),
                status.optString("message"),
                status.optString("stopRequestId")
        );
        notifyListeners("publishingStatus", status);
    }

    @Override
    public void onBeautyStatusChanged(JSObject status) {
        notifyListeners("beautyStatus", status);
    }
}
