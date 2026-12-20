package gh.premiumcollections.live;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.graphics.SurfaceTexture;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.view.TextureView;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

import com.getcapacitor.JSObject;
import com.pedro.common.ConnectChecker;
import com.pedro.encoder.input.sources.audio.MicrophoneSource;
import com.pedro.encoder.input.gl.render.filters.ContrastFilterRender;
import com.pedro.encoder.input.gl.render.filters.SaturationFilterRender;
import com.pedro.encoder.input.sources.video.Camera2Source;
import com.pedro.encoder.input.sources.video.VideoSource;
import com.pedro.library.generic.GenericStream;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;

public class PublisherForegroundService extends Service implements ConnectChecker {

    public static final String ACTION_START = "gh.premiumcollections.live.action.START";
    public static final String ACTION_STOP = "gh.premiumcollections.live.action.STOP";
    public static final String ACTION_PREVIEW_START =
            "gh.premiumcollections.live.action.PREVIEW_START";
    public static final String ACTION_PREVIEW_STOP =
            "gh.premiumcollections.live.action.PREVIEW_STOP";
    public static final String EXTRA_BROADCAST_ID = "broadcastId";
    public static final String EXTRA_STOP_REQUEST_ID = "stopRequestId";
    public static final String EXTRA_AUTH_TOKEN = "authToken";
    public static final String EXTRA_APP_ORIGIN = "appOrigin";
    public static final String EXTRA_SATURATION = "saturation";
    public static final String EXTRA_CLARITY = "clarity";
    public static final String EXTRA_SKIN_SMOOTHING = "skinSmoothing";
    public static final String EXTRA_BLEMISH_REDUCTION = "blemishReduction";

    private static final String CHANNEL_ID = "premium-collections-publishing";
    private static final String TAG = "PublisherForegroundService";
    private static final int NOTIFICATION_ID = 4101;
    private static final Object LOCK = new Object();
    private static final Handler MAIN_THREAD_HANDLER =
            new Handler(Looper.getMainLooper());
    private static StatusListener statusListener;
    private static GenericStream stream;
    private static TextureView previewView;
    private static PreviewSurface previewSurface;
    private static volatile PublisherForegroundService serviceInstance;
    private static Camera2Source cameraSource;
    private static SaturationFilterRender saturationFilter;
    private static ContrastFilterRender contrastFilter;
    private static SkinBeautyFilterRender skinBeautyFilter;
    private static SkinBeautyProcessor skinBeautyProcessor;
    private static SurfaceTexture activePreviewSurface;
    private static Context serviceContext;
    private static int currentSaturation = 100;
    private static int currentClarity = 100;
    private static int currentSkinSmoothing;
    private static int currentBlemishReduction;
    private static volatile String currentBeautyStatus = "off";
    private static volatile String currentBeautyMessage = "Skin retouching is off.";
    private static volatile BeautyStatusListener beautyStatusListener;
    private static String currentStatus = "idle";
    private static String currentStatusMessage = "Publisher is idle.";

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    interface StatusListener {
        void onStatusChanged(JSObject status);
    }

    interface BeautyStatusListener {
        void onBeautyStatusChanged(JSObject status);
    }

    public static void setStatusListener(StatusListener listener) {
        statusListener = listener;
        if (listener != null) {
            listener.onStatusChanged(getStatusSnapshot());
        }
    }

    public static JSObject getStatusSnapshot() {
        JSObject data = new JSObject();
        data.put("status", currentStatus);
        data.put("message", currentStatusMessage);
        return data;
    }

    public static JSObject getBeautyStatusSnapshot() {
        JSObject data = new JSObject();
        data.put("status", currentBeautyStatus);
        data.put("message", currentBeautyMessage);
        return data;
    }

    public static void setBeautyStatusListener(BeautyStatusListener listener) {
        beautyStatusListener = listener;
        if (listener != null) {
            listener.onBeautyStatusChanged(getBeautyStatusSnapshot());
        }
    }

    private static void publishBeautyStatus(String status, String message) {
        currentBeautyStatus = status;
        currentBeautyMessage = message;
        BeautyStatusListener listener = beautyStatusListener;
        if (listener != null) {
            listener.onBeautyStatusChanged(getBeautyStatusSnapshot());
        }
    }

    public static void setPreviewView(TextureView view) {
        if (!MAIN_THREAD_HANDLER.post(() -> setPreviewViewOnMainThread(view))) {
            android.util.Log.w(
                    "PublisherForegroundService",
                    "Main thread is unavailable; ignoring a preview view update."
            );
        }
    }

    private static void setPreviewViewOnMainThread(TextureView view) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            throw new IllegalStateException("Preview views must be accessed on the main thread.");
        }
        TextureView oldView = previewView;
        if (oldView != null && oldView != view) {
            oldView.setSurfaceTextureListener(null);
        }
        previewView = view;
        if (view == null) {
            enqueuePreviewSurface(null);
            return;
        }
        view.setSurfaceTextureListener(new TextureView.SurfaceTextureListener() {
            @Override
            public void onSurfaceTextureAvailable(
                    SurfaceTexture surface,
                    int width,
                    int height
            ) {
                if (previewView == view) {
                    enqueuePreviewSurface(new PreviewSurface(surface, width, height));
                }
            }

            @Override
            public void onSurfaceTextureSizeChanged(
                    SurfaceTexture surface,
                    int width,
                    int height
            ) {
                if (previewView == view) {
                    enqueuePreviewSurface(new PreviewSurface(surface, width, height));
                }
            }

            @Override
            public boolean onSurfaceTextureDestroyed(SurfaceTexture surface) {
                if (previewView == view) {
                    enqueuePreviewSurface(null);
                }
                return true;
            }

            @Override
            public void onSurfaceTextureUpdated(SurfaceTexture surface) {
            }
        });
        if (view.isAvailable()) {
            SurfaceTexture surface = view.getSurfaceTexture();
            if (surface != null) {
                enqueuePreviewSurface(
                        new PreviewSurface(surface, view.getWidth(), view.getHeight())
                );
            }
        } else {
            enqueuePreviewSurface(null);
        }
    }

    private static void enqueuePreviewSurface(PreviewSurface surface) {
        synchronized (LOCK) {
            previewSurface = surface;
        }
        PublisherForegroundService service = serviceInstance;
        if (service != null && !service.executor.isShutdown()) {
            try {
                service.executor.execute(() -> service.applyPreviewSurface(surface));
            } catch (RejectedExecutionException error) {
                android.util.Log.w(
                        "PublisherForegroundService",
                        "Publisher stopped before the preview surface could be updated.",
                        error
                );
            }
        }
    }

    private void applyPreviewSurface(PreviewSurface surface) {
        synchronized (LOCK) {
            if (previewSurface != surface) {
                return;
            }
            if (stream == null) {
                return;
            }
            try {
                if (surface == null) {
                    if (stream.isOnPreview()) {
                        stream.stopPreview();
                    }
                    activePreviewSurface = null;
                } else {
                    if (stream.isOnPreview()) {
                        if (activePreviewSurface == surface.surfaceTexture) {
                            return;
                        }
                        stream.stopPreview();
                    }
                    startPreview(surface);
                }
            } catch (RuntimeException error) {
                android.util.Log.e(
                        "PublisherForegroundService",
                        "Failed to attach the native preview surface.",
                        error
                );
                publishStatus("failed", "The native camera preview could not be attached.");
                releaseStream();
            }
        }
    }

    private static void startPreview(PreviewSurface surface) {
        stream.startPreview(
                surface.surfaceTexture,
                surface.width,
                surface.height
        );
        activePreviewSurface = surface.surfaceTexture;
    }

    private static final class PreviewSurface {
        private final SurfaceTexture surfaceTexture;
        private final int width;
        private final int height;

        private PreviewSurface(SurfaceTexture surfaceTexture, int width, int height) {
            this.surfaceTexture = surfaceTexture;
            this.width = Math.max(1, width);
            this.height = Math.max(1, height);
        }
    }

    private static void publishStatus(String status, String message) {
        publishStatus(status, message, null);
    }

    private static void publishStatus(
            String status,
            String message,
            String stopRequestId
    ) {
        synchronized (LOCK) {
            currentStatus = status;
            currentStatusMessage = message;
        }
        StatusListener listener = statusListener;
        if (listener != null) {
            JSObject data = getStatusSnapshot();
            if (stopRequestId != null) {
                data.put("stopRequestId", stopRequestId);
            }
            listener.onStatusChanged(data);
        }
    }

    public static void switchCamera() {
        synchronized (LOCK) {
            if (cameraSource != null) {
                cameraSource.switchCamera();
                applyAppearance(currentSaturation, currentClarity);
                recreateSkinBeautyProcessor();
                if ("publishing".equals(currentStatus)) {
                    publishStatus("publishing", "Camera switched.");
                }
            }
        }
    }

    public static void updateAppearance(int saturation, int clarity) {
        int safeSaturation = Math.max(50, Math.min(200, saturation));
        int safeClarity = Math.max(50, Math.min(150, clarity));
        synchronized (LOCK) {
            applyAppearance(safeSaturation, safeClarity);
        }
    }

    public static void updateSkinBeauty(int smoothing, int blemishReduction) {
        int safeSmoothing = Math.max(0, Math.min(100, smoothing));
        int safeBlemishReduction = Math.max(0, Math.min(100, blemishReduction));
        synchronized (LOCK) {
            currentSkinSmoothing = safeSmoothing;
            currentBlemishReduction = safeBlemishReduction;
            if (safeSmoothing == 0 && safeBlemishReduction == 0) {
                if (skinBeautyProcessor != null) {
                    skinBeautyProcessor.close();
                    skinBeautyProcessor = null;
                }
                skinBeautyFilter = null;
                applyAppearance(currentSaturation, currentClarity);
                publishBeautyStatus("off", "Skin retouching is off.");
                return;
            }
            if (stream == null || cameraSource == null) {
                publishBeautyStatus(
                        "waiting",
                        "Skin retouching settings are saved for the next Android broadcast."
                );
                return;
            }
            if (skinBeautyFilter == null) {
                skinBeautyFilter = new SkinBeautyFilterRender();
                skinBeautyFilter.setStrengths(safeSmoothing, safeBlemishReduction);
                stream.getGlInterface().addFilter(skinBeautyFilter);
                skinBeautyProcessor = new SkinBeautyProcessor(
                        serviceContext,
                        cameraSource,
                        skinBeautyFilter,
                        safeSmoothing,
                        safeBlemishReduction,
                        PublisherForegroundService::publishBeautyStatus
                );
            } else if (skinBeautyProcessor != null) {
                skinBeautyProcessor.setSettings(safeSmoothing, safeBlemishReduction);
            } else {
                skinBeautyFilter.setStrengths(safeSmoothing, safeBlemishReduction);
            }
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        serviceContext = getApplicationContext();
        serviceInstance = this;
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            return START_NOT_STICKY;
        }
        if (ACTION_STOP.equals(intent.getAction())) {
            enqueueStop(intent.getStringExtra(EXTRA_STOP_REQUEST_ID));
            return START_NOT_STICKY;
        }
        if (ACTION_PREVIEW_STOP.equals(intent.getAction())) {
            executor.execute(this::stopCameraPreview);
            return START_NOT_STICKY;
        }
        if (ACTION_PREVIEW_START.equals(intent.getAction())) {
            int saturation = intent.getIntExtra(EXTRA_SATURATION, 100);
            int clarity = intent.getIntExtra(EXTRA_CLARITY, 100);
            int skinSmoothing = intent.getIntExtra(EXTRA_SKIN_SMOOTHING, 0);
            int blemishReduction =
                    intent.getIntExtra(EXTRA_BLEMISH_REDUCTION, 0);
            executor.execute(() -> startCameraPreview(
                    saturation,
                    clarity,
                    skinSmoothing,
                    blemishReduction
            ));
            return START_NOT_STICKY;
        }
        if (!ACTION_START.equals(intent.getAction())) {
            return START_NOT_STICKY;
        }

        startForeground(NOTIFICATION_ID, buildNotification("Connecting"));
        publishStatus("connecting", "Retrieving the secure YouTube publisher configuration.");

        String broadcastId = intent.getStringExtra(EXTRA_BROADCAST_ID);
        String authToken = intent.getStringExtra(EXTRA_AUTH_TOKEN);
        String appOrigin = intent.getStringExtra(EXTRA_APP_ORIGIN);
        int saturation = intent.getIntExtra(EXTRA_SATURATION, 100);
        int clarity = intent.getIntExtra(EXTRA_CLARITY, 100);
        int skinSmoothing = intent.getIntExtra(EXTRA_SKIN_SMOOTHING, 0);
        int blemishReduction = intent.getIntExtra(EXTRA_BLEMISH_REDUCTION, 0);

        executor.execute(() ->
                startPublishingFromBackend(
                        broadcastId,
                        authToken,
                        appOrigin,
                        saturation,
                        clarity,
                        skinSmoothing,
                        blemishReduction
                )
        );
        return START_NOT_STICKY;
    }

    private void startPublishingFromBackend(
            String broadcastId,
            String authToken,
            String appOrigin,
            int saturation,
            int clarity,
            int skinSmoothing,
            int blemishReduction
    ) {
        HttpURLConnection connection = null;
        try {
            appOrigin = PublisherAppOrigin.requireSecureOrigin(appOrigin);
            URL url = new URL(
                    appOrigin.replaceAll("/+$", "")
                            + "/api/youtube/live/publisher-config?broadcastId="
                            + java.net.URLEncoder.encode(broadcastId, "UTF-8")
            );
            connection = (HttpURLConnection) url.openConnection();
            connection.setRequestMethod("GET");
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(10_000);
            connection.setReadTimeout(10_000);
            connection.setRequestProperty("Authorization", "Bearer " + authToken);
            connection.setRequestProperty(
                    "X-Premium-Collections-Publisher",
                    "android-native"
            );
            connection.setRequestProperty("Cache-Control", "no-store");

            int code = connection.getResponseCode();
            if (code < 200 || code >= 300) {
                publishStatus("failed", "The secure publisher configuration was unavailable.");
                stopForeground(true);
                stopSelf();
                return;
            }
            BufferedReader reader = new BufferedReader(
                    new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8)
            );
            StringBuilder body = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) {
                body.append(line);
            }
            reader.close();

            JSONObject payload = new JSONObject(body.toString());
            String ingestionAddress = payload.getString("ingestionAddress");
            String streamName = payload.getString("streamName");
            if (!ingestionAddress.startsWith("rtmps://") || streamName.isEmpty()) {
                throw new IllegalArgumentException("Secure YouTube publishing configuration is invalid.");
            }
            String urlWithKey =
                    ingestionAddress.replaceAll("/+$", "")
                            + "/"
                            + streamName;
            startNativeStream(
                    urlWithKey,
                    saturation,
                    clarity,
                    skinSmoothing,
                    blemishReduction
            );
        } catch (Exception error) {
            publishStatus(
                    "failed",
                    "Publisher configuration failed: " + error.getClass().getSimpleName()
            );
            stopForeground(true);
            stopSelf();
        } finally {
            if (connection != null) {
                connection.disconnect();
            }
        }
    }

    private void startNativeStream(
            String urlWithKey,
            int saturation,
            int clarity,
            int skinSmoothing,
            int blemishReduction
    ) {
        synchronized (LOCK) {
            if (stream != null) {
                closeSkinBeautyProcessor();
                if (stream.isOnPreview()) {
                    stream.stopPreview();
                }
                stream.stopStream();
                stream.release();
                stream = null;
                cameraSource = null;
            }
            cameraSource = new Camera2Source(this);
            stream = new GenericStream(this, this);
            try {
                stream.changeVideoSource(cameraSource);
                stream.changeAudioSource(new MicrophoneSource());
                stream.prepareVideo(720, 1280, 2500 * 1000);
                stream.prepareAudio(32000, false, 128 * 1000);
                stream.getStreamClient().setReTries(10);
                stream.getStreamClient().setCheckServerAlive(true);
                int safeSmoothing = Math.max(0, Math.min(100, skinSmoothing));
                int safeBlemishReduction = Math.max(0, Math.min(100, blemishReduction));
                if (safeSmoothing > 0 || safeBlemishReduction > 0) {
                    skinBeautyFilter = new SkinBeautyFilterRender();
                    skinBeautyFilter.setStrengths(safeSmoothing, safeBlemishReduction);
                    skinBeautyProcessor = new SkinBeautyProcessor(
                            getApplicationContext(),
                            cameraSource,
                            skinBeautyFilter,
                            safeSmoothing,
                            safeBlemishReduction,
                            PublisherForegroundService::publishBeautyStatus
                    );
                } else {
                    skinBeautyFilter = null;
                    skinBeautyProcessor = null;
                    publishBeautyStatus("off", "Skin retouching is off.");
                }
                applyAppearance(saturation, clarity);
                PreviewSurface currentPreviewSurface = previewSurface;
                if (currentPreviewSurface != null
                        && previewSurface == currentPreviewSurface) {
                    startPreview(currentPreviewSurface);
                }
                publishStatus("connecting", "Starting native RTMP publishing.");
                stream.startStream(urlWithKey);
            } catch (Exception error) {
                publishStatus("failed", "Native encoder configuration failed.");
                releaseStream();
                stopForeground(true);
                stopSelf();
            }
        }
    }

    private void startCameraPreview(
            int saturation,
            int clarity,
            int skinSmoothing,
            int blemishReduction
    ) {
        synchronized (LOCK) {
            if (stream != null && cameraSource != null
                    && "preview".equals(currentStatus)) {
                applyAppearance(saturation, clarity);
                updateSkinBeauty(skinSmoothing, blemishReduction);
                return;
            }
            if (stream != null && cameraSource != null
                    && ("connecting".equals(currentStatus)
                    || "publishing".equals(currentStatus)
                    || "reconnecting".equals(currentStatus))) {
                return;
            }
            if (stream != null) {
                releaseStream();
            }
            try {
                currentSkinSmoothing = Math.max(0, Math.min(100, skinSmoothing));
                currentBlemishReduction =
                        Math.max(0, Math.min(100, blemishReduction));
                cameraSource = new Camera2Source(this);
                stream = new GenericStream(this, this);
                stream.changeVideoSource(cameraSource);
                stream.prepareVideo(720, 1280, 2500 * 1000);
                if (currentSkinSmoothing > 0 || currentBlemishReduction > 0) {
                    skinBeautyFilter = new SkinBeautyFilterRender();
                    skinBeautyFilter.setStrengths(
                            currentSkinSmoothing,
                            currentBlemishReduction
                    );
                    skinBeautyProcessor = new SkinBeautyProcessor(
                            getApplicationContext(),
                            cameraSource,
                            skinBeautyFilter,
                            currentSkinSmoothing,
                            currentBlemishReduction,
                            PublisherForegroundService::publishBeautyStatus
                    );
                } else {
                    skinBeautyFilter = null;
                    skinBeautyProcessor = null;
                    publishBeautyStatus("off", "Skin retouching is off.");
                }
                applyAppearance(saturation, clarity);
                PreviewSurface currentPreviewSurface = previewSurface;
                if (currentPreviewSurface != null
                        && previewSurface == currentPreviewSurface) {
                    startPreview(currentPreviewSurface);
                }
                publishStatus(
                        "preview",
                        "Camera preview is ready. YouTube is not receiving a broadcast."
                );
            } catch (Exception error) {
                publishStatus("failed", "The local camera preview could not start.");
                releaseStream();
                stopSelf();
            }
        }
    }

    private void stopCameraPreview() {
        synchronized (LOCK) {
            if (!"preview".equals(currentStatus)) {
                if (stream == null
                        && !"connecting".equals(currentStatus)
                        && !"publishing".equals(currentStatus)
                        && !"reconnecting".equals(currentStatus)) {
                    stopSelf();
                }
                return;
            }
            releaseStream();
            publishBeautyStatus("off", "Skin retouching is off.");
            publishStatus("idle", "Camera preview stopped.");
            stopSelf();
        }
    }

    private static void recreateSkinBeautyProcessor() {
        if (skinBeautyProcessor == null || skinBeautyFilter == null
                || cameraSource == null) {
            return;
        }
        closeSkinBeautyProcessor();
        skinBeautyFilter.setSkinMask(null);
        skinBeautyProcessor = new SkinBeautyProcessor(
                serviceContext,
                cameraSource,
                skinBeautyFilter,
                currentSkinSmoothing,
                currentBlemishReduction,
                PublisherForegroundService::publishBeautyStatus
        );
    }

    private static void applyAppearance(int saturation, int clarity) {
        if (stream == null) {
            return;
        }
        stream.getGlInterface().clearFilters();
        int safeSaturation = Math.max(50, Math.min(200, saturation));
        int safeClarity = Math.max(50, Math.min(150, clarity));
        currentSaturation = safeSaturation;
        currentClarity = safeClarity;
        if (safeSaturation != 100) {
            saturationFilter = new SaturationFilterRender();
            saturationFilter.setSaturation(safeSaturation / 100f);
            stream.getGlInterface().addFilter(saturationFilter);
        } else {
            saturationFilter = null;
        }
        if (safeClarity != 100) {
            contrastFilter = new ContrastFilterRender();
            contrastFilter.setContrast(safeClarity / 100f);
            stream.getGlInterface().addFilter(contrastFilter);
        } else {
            contrastFilter = null;
        }
        if (skinBeautyFilter != null) {
            stream.getGlInterface().addFilter(skinBeautyFilter);
        }
    }

    private void stopPublishing() {
        stopPublishing(null);
    }

    private void stopPublishing(String stopRequestId) {
        releaseStream();
        publishBeautyStatus("off", "Skin retouching is off.");
        publishStatus("idle", "Publisher stopped.", stopRequestId);
    }

    private void enqueueStop(String stopRequestId) {
        try {
            executor.execute(() -> {
                try {
                    stopPublishing(stopRequestId);
                } catch (RuntimeException error) {
                    android.util.Log.e(TAG, "Failed to stop the native publisher.", error);
                    publishStatus(
                            "failed",
                            "The native publisher could not be stopped.",
                            stopRequestId
                    );
                    return;
                }
                MAIN_THREAD_HANDLER.post(() -> {
                    stopForeground(true);
                    stopSelf();
                });
            });
        } catch (RejectedExecutionException error) {
            android.util.Log.e(TAG, "Could not schedule native publisher shutdown.", error);
            publishStatus(
                    "failed",
                    "The native publisher shutdown could not be scheduled.",
                    stopRequestId
            );
        }
    }

    private void releaseStream() {
        synchronized (LOCK) {
            closeSkinBeautyProcessor();
            if (stream != null) {
                if (stream.isOnPreview()) {
                    stream.stopPreview();
                }
                stream.stopStream();
                stream.release();
                stream = null;
                cameraSource = null;
                activePreviewSurface = null;
            }
            skinBeautyFilter = null;
        }
    }

    private static void closeSkinBeautyProcessor() {
        if (skinBeautyProcessor != null) {
            skinBeautyProcessor.close();
            skinBeautyProcessor = null;
        }
    }

    private Notification buildNotification(String detail) {
        Intent openIntent = new Intent(this, MainActivity.class);
        PendingIntent pendingIntent = PendingIntent.getActivity(
                this,
                0,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT
                        | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                        ? PendingIntent.FLAG_IMMUTABLE
                        : 0)
        );
        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_media_play)
                .setContentTitle("Premium Collections Live")
                .setContentText(detail)
                .setContentIntent(pendingIntent)
                .setOngoing(true)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .build();
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Live Publishing",
                    NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Keeps the Premium Collections publisher active.");
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    @Override
    public void onDestroy() {
        try {
            executor.execute(() -> {
                try {
                    if ("failed".equals(currentStatus)) {
                        releaseStream();
                    } else {
                        stopPublishing();
                    }
                } catch (RuntimeException error) {
                    android.util.Log.e(TAG, "Failed to release the native publisher.", error);
                    publishStatus("failed", "The native publisher could not be stopped.");
                } finally {
                    executor.shutdown();
                }
            });
        } catch (RejectedExecutionException error) {
            android.util.Log.e(TAG, "Could not schedule publisher release.", error);
            if (!"idle".equals(currentStatus)) {
                publishStatus("failed", "The native publisher could not be stopped.");
            }
            executor.shutdown();
        }
        if (serviceInstance == this) {
            serviceInstance = null;
        }
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onConnectionStarted(String url) {
        publishStatus("connecting", "Connecting to YouTube.");
    }

    @Override
    public void onConnectionSuccess() {
        publishStatus("publishing", "Native camera and microphone publishing.");
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) {
            manager.notify(NOTIFICATION_ID, buildNotification("Publishing"));
        }
    }

    @Override
    public void onConnectionFailed(String reason) {
        synchronized (LOCK) {
            if (stream != null
                    && stream.getStreamClient().reTry(5000, reason, null)) {
                publishStatus("reconnecting", "Connection interrupted. Retrying.");
                return;
            }
        }
        failAndStop("Publishing connection failed.");
    }

    @Override
    public void onDisconnect() {
        if (!"idle".equals(currentStatus) && !"failed".equals(currentStatus)) {
            publishStatus("reconnecting", "Publisher disconnected. Reconnecting if possible.");
        }
    }

    @Override
    public void onAuthError() {
        failAndStop("YouTube rejected the publishing credentials.");
    }

    @Override
    public void onAuthSuccess() {
        publishStatus("publishing", "YouTube accepted the native publisher.");
    }

    private void failAndStop(String message) {
        publishStatus("failed", message);
        releaseStream();
        stopForeground(true);
        stopSelf();
    }

}
