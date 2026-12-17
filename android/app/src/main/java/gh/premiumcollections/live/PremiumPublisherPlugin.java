package gh.premiumcollections.live;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.view.View;
import android.view.ViewGroup;
import android.view.TextureView;

import androidx.core.content.ContextCompat;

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

    private static final float PORTRAIT_PREVIEW_ASPECT_RATIO = 9f / 16f;

    @Override
    public void load() {
        PublisherForegroundService.setStatusListener(this);
        PublisherForegroundService.setBeautyStatusListener(this);
    }

    private TextureView previewView;
    private ViewGroup previewParent;
    private Drawable originalWebViewBackground;
    private Drawable originalParentBackground;
    private boolean previewBackgroundsCaptured;

    @Override
    protected void handleOnDestroy() {
        removePreview();
        PublisherForegroundService.setStatusListener(null);
        PublisherForegroundService.setBeautyStatusListener(null);
    }

    @PluginMethod
    public void updatePreviewBounds(PluginCall call) {
        boolean visible = call.getBoolean("visible", false);
        if (!visible) {
            removePreview();
            call.resolve();
            return;
        }

        double x = call.getDouble("x", Double.NaN);
        double y = call.getDouble("y", Double.NaN);
        double width = call.getDouble("width", Double.NaN);
        double height = call.getDouble("height", Double.NaN);
        if (!Double.isFinite(x) || !Double.isFinite(y)
                || !Double.isFinite(width) || !Double.isFinite(height)
                || width <= 0 || height <= 0) {
            call.reject("Native preview bounds are invalid.");
            return;
        }

        View webView = getBridge().getWebView();
        if (!(webView.getParent() instanceof ViewGroup)) {
            call.reject("The Android web preview container is unavailable.");
            return;
        }
        ViewGroup parent = (ViewGroup) webView.getParent();
        if (previewView == null || previewParent != parent) {
            removePreview();
            previewParent = parent;
            originalWebViewBackground = webView.getBackground();
            originalParentBackground = parent.getBackground();
            previewBackgroundsCaptured = true;
            webView.setBackgroundColor(Color.TRANSPARENT);
            parent.setBackgroundColor(Color.rgb(23, 23, 23));
            previewView = new TextureView(getContext());
            previewView.setFocusable(false);
            previewView.setClickable(false);
            int webViewIndex = parent.indexOfChild(webView);
            parent.addView(
                    previewView,
                    Math.max(0, webViewIndex),
                    new ViewGroup.LayoutParams(1, 1)
            );
            PublisherForegroundService.setPreviewView(previewView);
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
        call.resolve();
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
        if (previewView != null) {
            PublisherForegroundService.setPreviewView(null);
            if (previewParent != null) {
                previewParent.removeView(previewView);
            }
            previewView = null;
        }
        if (previewParent != null && previewBackgroundsCaptured) {
            View webView = getBridge().getWebView();
            webView.setBackground(originalWebViewBackground);
            previewParent.setBackground(originalParentBackground);
        }
        previewParent = null;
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
        String appOrigin;
        try {
            appOrigin = PublisherAppOrigin.resolveConfiguredOrigin(
                    getBridge().getServerUrl(),
                    getBridge().getWebView().getUrl()
            );
        } catch (IllegalArgumentException error) {
            call.reject(error.getMessage());
            return;
        }
        if (broadcastId == null || broadcastId.isEmpty()
                || authToken == null || authToken.isEmpty()) {
            call.reject("A broadcast ID and dashboard session are required.");
            return;
        }
        if (!hasPermissions()) {
            call.reject("Camera and microphone permissions are required.");
            return;
        }

        Intent intent = new Intent(getContext(), PublisherForegroundService.class);
        intent.setAction(PublisherForegroundService.ACTION_START);
        intent.putExtra(PublisherForegroundService.EXTRA_BROADCAST_ID, broadcastId);
        intent.putExtra(PublisherForegroundService.EXTRA_AUTH_TOKEN, authToken);
        intent.putExtra(PublisherForegroundService.EXTRA_APP_ORIGIN, appOrigin);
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
        ContextCompat.startForegroundService(getContext(), intent);
        JSObject data = new JSObject();
        data.put("status", "connecting");
        call.resolve(data);
    }

    @PluginMethod
    public void stopPublishing(PluginCall call) {
        Intent intent = new Intent(getContext(), PublisherForegroundService.class);
        intent.setAction(PublisherForegroundService.ACTION_STOP);
        getContext().startService(intent);
        call.resolve();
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
