package gh.premiumcollections.live;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.drawable.Drawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ResultReceiver;
import android.view.View;
import android.view.ViewGroup;
import android.view.TextureView;
import android.webkit.WebView;

import androidx.core.content.ContextCompat;
import java.util.concurrent.atomic.AtomicBoolean;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.PermissionCallback;
import com.getcapacitor.annotation.Permission;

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

    private final MainThreadDispatcher mainThreadDispatcher =
            MainThreadDispatcher.forAndroidMainThread();
    private final PreviewUpdateQueue previewUpdateQueue =
            new PreviewUpdateQueue(mainThreadDispatcher);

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
    protected void handleOnPause() {
        super.handleOnPause();
        PublisherForegroundService.setPreviewActivityResumed(false);
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        PublisherForegroundService.setPreviewActivityResumed(true);
    }

    @Override
    protected void handleOnDestroy() {
        if (!previewUpdateQueue.destroy(this::removePreviewOnUiThread)) {
            android.util.Log.e(
                    "PremiumPublisherPlugin",
                    "Unable to schedule native preview cleanup on the main thread."
            );
        }
        PublisherForegroundService.setStatusListener(null);
        PublisherForegroundService.setBeautyStatusListener(null);
    }

    @PluginMethod
    public void updatePreviewBounds(PluginCall call) {
        boolean visible = call.getBoolean("visible", false);
        double x = visible ? call.getDouble("x", Double.NaN) : 0;
        double y = visible ? call.getDouble("y", Double.NaN) : 0;
        double width = visible ? call.getDouble("width", Double.NaN) : 0;
        double height = visible ? call.getDouble("height", Double.NaN) : 0;
        if (visible && (!Double.isFinite(x) || !Double.isFinite(y)
                || !Double.isFinite(width) || !Double.isFinite(height)
                || width <= 0 || height <= 0)) {
            call.reject("Native preview bounds are invalid.");
            return;
        }

        long generation = previewUpdateQueue.nextGeneration();
        if (generation < 0) {
            call.reject("The native preview is no longer available.");
            return;
        }
        boolean posted = previewUpdateQueue.postLatest(
                generation,
                () -> {
                    if (visible) {
                        updatePreviewBoundsOnMainThread(
                                call,
                                generation,
                                x,
                                y,
                                width,
                                height
                        );
                    } else {
                        removePreviewOnUiThread();
                        call.resolve();
                    }
                },
                call::resolve
        );
        if (!posted) {
            call.reject("Unable to schedule the native preview update.");
        }
    }

    private void updatePreviewBoundsOnMainThread(
            PluginCall call,
            long generation,
            double x,
            double y,
            double width,
            double height
    ) {
        mainThreadDispatcher.assertMainThread();
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            call.reject("The Android preview activity is no longer available.");
            return;
        }
        if (!previewUpdateQueue.isCurrent(generation)) {
            call.resolve();
            return;
        }

        if (getBridge() == null || getBridge().getWebView() == null) {
            call.reject("The Android web preview container is unavailable.");
            return;
        }
        WebView webView = getBridge().getWebView();
        if (!webView.isAttachedToWindow()) {
            call.resolve();
            return;
        }
        if (!(webView.getParent() instanceof ViewGroup)) {
            call.reject("The Android web preview container is unavailable.");
            return;
        }
        ViewGroup parent = (ViewGroup) webView.getParent();
        if (!parent.isAttachedToWindow()) {
            call.resolve();
            return;
        }

        if (previewView == null || previewParent != parent) {
            removePreviewOnUiThread();
            if (!previewUpdateQueue.isCurrent(generation)) {
                call.resolve();
                return;
            }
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
        }

        if (!previewUpdateQueue.isCurrent(generation)) {
            call.resolve();
            return;
        }
        if (previewView == null || !previewView.isAttachedToWindow()) {
            call.resolve();
            return;
        }

        int[] webViewLocation = new int[2];
        int[] parentLocation = new int[2];
        webView.getLocationOnScreen(webViewLocation);
        parent.getLocationOnScreen(parentLocation);
        float density = activity.getResources().getDisplayMetrics().density;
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
        previewView.setX(left);
        previewView.setY(top);
        previewView.setVisibility(View.VISIBLE);
        PublisherForegroundService.setPreviewView(previewView);
        call.resolve();
    }

    private void removePreviewOnUiThread() {
        mainThreadDispatcher.assertMainThread();
        TextureView oldPreviewView = previewView;
        ViewGroup oldPreviewParent = previewParent;
        View oldWebView = previewWebView;

        PublisherForegroundService.setPreviewView(null);
        if (oldPreviewView != null && oldPreviewParent != null
                && oldPreviewParent.isAttachedToWindow()
                && oldPreviewView.getParent() == oldPreviewParent) {
            oldPreviewParent.removeView(oldPreviewView);
        }
        if (previewBackgroundsCaptured) {
            if (oldWebView != null && oldWebView.isAttachedToWindow()) {
                oldWebView.setBackground(originalWebViewBackground);
            }
            if (oldPreviewParent != null && oldPreviewParent.isAttachedToWindow()) {
                oldPreviewParent.setBackground(originalParentBackground);
            }
        }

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
        String attemptId = call.getString("attemptId");
        if (broadcastId == null || broadcastId.isEmpty()
                || authToken == null || authToken.isEmpty()) {
            call.reject("A broadcast ID and dashboard session are required.");
            return;
        }
        if (!hasPermissions()) {
            call.reject("Camera and microphone permissions are required.");
            return;
        }

        int saturation = call.getInt("saturation", 100);
        int clarity = call.getInt("clarity", 100);
        int skinSmoothing = call.getInt("skinSmoothing", 0);
        int blemishReduction = call.getInt("blemishReduction", 0);
        if (!mainThreadDispatcher.post(() -> startPublishingOnMainThread(
                call,
                broadcastId,
                authToken,
                attemptId,
                saturation,
                clarity,
                skinSmoothing,
                blemishReduction
        ))) {
            call.reject("Unable to access the Android application view.");
        }
    }

    private void startPublishingOnMainThread(
            PluginCall call,
            String broadcastId,
            String authToken,
            String attemptId,
            int saturation,
            int clarity,
            int skinSmoothing,
            int blemishReduction
    ) {
        mainThreadDispatcher.assertMainThread();
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            call.reject("The Android publishing activity is no longer available.");
            return;
        }
        if (!hasPermissions()) {
            call.reject("Camera and microphone permissions are required.");
            return;
        }
        if (getBridge() == null || getBridge().getWebView() == null) {
            call.reject("The Android application view is unavailable.");
            return;
        }

        WebView webView = getBridge().getWebView();
        if (!webView.isAttachedToWindow()) {
            call.reject("The Android application view is no longer attached.");
            return;
        }
        String appOrigin;
        try {
            appOrigin = PublisherAppOrigin.resolveConfiguredOrigin(
                    getBridge().getServerUrl(),
                    webView.getUrl()
            );
        } catch (IllegalArgumentException error) {
            call.reject(error.getMessage());
            return;
        }

        Intent intent = new Intent(activity, PublisherForegroundService.class);
        intent.setAction(PublisherForegroundService.ACTION_START);
        intent.putExtra(PublisherForegroundService.EXTRA_BROADCAST_ID, broadcastId);
        intent.putExtra(PublisherForegroundService.EXTRA_AUTH_TOKEN, authToken);
        intent.putExtra(PublisherForegroundService.EXTRA_ATTEMPT_ID, attemptId);
        intent.putExtra(PublisherForegroundService.EXTRA_APP_ORIGIN, appOrigin);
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
        ContextCompat.startForegroundService(activity, intent);
        JSObject data = new JSObject();
        data.put("status", "connecting");
        call.resolve(data);
    }

    @PluginMethod
    public void stopPublishing(PluginCall call) {
        String expectedBroadcastId = call.getString("broadcastId");
        Intent intent = new Intent(getContext(), PublisherForegroundService.class);
        intent.setAction(PublisherForegroundService.ACTION_STOP);
        if (expectedBroadcastId != null && !expectedBroadcastId.isEmpty()) {
            intent.putExtra(
                    PublisherForegroundService.EXTRA_BROADCAST_ID,
                    expectedBroadcastId
            );
        }
        Handler handler = new Handler(Looper.getMainLooper());
        AtomicBoolean completed = new AtomicBoolean(false);
        Runnable timeout = () -> {
            if (completed.compareAndSet(false, true)) {
                call.reject("Native publishing shutdown could not be confirmed.");
            }
        };
        ResultReceiver receiver = new ResultReceiver(handler) {
            @Override
            protected void onReceiveResult(int resultCode, Bundle resultData) {
                handler.removeCallbacks(timeout);
                if (!completed.compareAndSet(false, true)) {
                    return;
                }
                if (resultCode == 0) {
                    call.resolve();
                } else if (resultCode == 2) {
                    call.reject(
                            "The active publisher belongs to a newer broadcast; it was not stopped."
                    );
                } else {
                    call.reject("Native camera and microphone shutdown failed.");
                }
            }
        };
        intent.putExtra(
                PublisherForegroundService.EXTRA_STOP_RESULT_RECEIVER,
                receiver
        );
        try {
            getContext().startService(intent);
            handler.postDelayed(timeout, 15_000);
        } catch (RuntimeException error) {
            handler.removeCallbacks(timeout);
            if (completed.compareAndSet(false, true)) {
                call.reject("Native publishing could not be stopped.", error);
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
        notifyListeners("publishingStatus", status);
    }

    @Override
    public void onBeautyStatusChanged(JSObject status) {
        notifyListeners("beautyStatus", status);
    }
}
