package gh.premiumcollections.live;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.os.ResultReceiver;
import android.util.Log;
import android.graphics.SurfaceTexture;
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
import com.pedro.encoder.utils.gl.AspectRatioMode;
import com.pedro.library.generic.GenericStream;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;

public class PublisherForegroundService extends Service implements ConnectChecker {

    public static final String ACTION_START = "gh.premiumcollections.live.action.START";
    public static final String ACTION_STOP = "gh.premiumcollections.live.action.STOP";
    public static final String ACTION_PREVIEW_START =
            "gh.premiumcollections.live.action.PREVIEW_START";
    public static final String ACTION_PREVIEW_STOP =
            "gh.premiumcollections.live.action.PREVIEW_STOP";
    public static final String EXTRA_BROADCAST_ID = "broadcastId";
    public static final String EXTRA_STOP_RESULT_RECEIVER = "stopResultReceiver";
    public static final String EXTRA_AUTH_TOKEN = "authToken";
    public static final String EXTRA_ATTEMPT_ID = "attemptId";
    public static final String EXTRA_APP_ORIGIN = "appOrigin";
    public static final String EXTRA_SATURATION = "saturation";
    public static final String EXTRA_CLARITY = "clarity";
    public static final String EXTRA_SKIN_SMOOTHING = "skinSmoothing";
    public static final String EXTRA_BLEMISH_REDUCTION = "blemishReduction";

    private static final String CHANNEL_ID = "premium-collections-publishing";
    private static final int NOTIFICATION_ID = 4101;
    private static final Object LOCK = new Object();
    private static final MainThreadDispatcher MAIN_THREAD =
            MainThreadDispatcher.forAndroidMainThread();
    private static volatile StatusListener statusListener;
    private static volatile GenericStream stream;
    private static volatile GenericStream pendingReleaseStream;
    private static volatile TextureView previewView;
    private static final AtomicLong previewViewGeneration = new AtomicLong();
    private static final PublisherAttemptFence PUBLISHING_FENCE =
            new PublisherAttemptFence();
    private static final PreviewSurfaceLifecycle<GenericStream, TextureView, SurfaceTexture>
            PREVIEW_LIFECYCLE = createPreviewSurfaceLifecycle();
    private static Camera2Source cameraSource;
    private static SaturationFilterRender saturationFilter;
    private static ContrastFilterRender contrastFilter;
    private static SkinBeautyFilterRender skinBeautyFilter;
    private static SkinBeautyProcessor skinBeautyProcessor;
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
    private static volatile String activePublishingBroadcastId;
    private static volatile long currentPublishingGeneration;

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
        previewView = view;
        long generation = previewViewGeneration.incrementAndGet();
        GenericStream currentStream = stream;
        dispatchPreviewBinding(currentStream, view, generation);
    }

    private static void dispatchPreviewBinding(
            GenericStream expectedStream,
            TextureView expectedView,
            long generation
    ) {
        Runnable update = () -> applyPreviewBinding(
                expectedStream,
                expectedView,
                generation
        );
        if (MAIN_THREAD.isMainThread()) {
            update.run();
        } else if (!MAIN_THREAD.post(update)) {
            Log.e(
                    "PublisherForegroundService",
                    "Unable to schedule the camera preview on the main thread."
            );
        }
    }

    private static void applyPreviewBinding(
            GenericStream expectedStream,
            TextureView expectedView,
            long generation
    ) {
        MAIN_THREAD.assertMainThread();
        if (generation != previewViewGeneration.get()
                || stream != expectedStream
                || previewView != expectedView) {
            return;
        }
        PREVIEW_LIFECYCLE.setBinding(expectedStream, expectedView);
    }

    private static void attachPreviewToStream(GenericStream expectedStream) {
        if (stream != expectedStream) {
            return;
        }
        TextureView currentView = previewView;
        long generation = previewViewGeneration.get();
        dispatchPreviewBinding(expectedStream, currentView, generation);
    }

    private static PreviewSurfaceLifecycle<GenericStream, TextureView, SurfaceTexture>
    createPreviewSurfaceLifecycle() {
        return new PreviewSurfaceLifecycle<>(
                MAIN_THREAD,
                new PreviewSurfaceLifecycle.Port<GenericStream, TextureView, SurfaceTexture>() {
                    @Override
                    public void setListener(
                            TextureView view,
                            PreviewSurfaceLifecycle.Listener<TextureView, SurfaceTexture> listener
                    ) {
                        if (listener == null) {
                            view.setSurfaceTextureListener(null);
                            return;
                        }
                        view.setSurfaceTextureListener(new TextureView.SurfaceTextureListener() {
                            @Override
                            public void onSurfaceTextureAvailable(
                                    SurfaceTexture surface,
                                    int width,
                                    int height
                            ) {
                                listener.onAvailable(view, surface, width, height);
                            }

                            @Override
                            public void onSurfaceTextureSizeChanged(
                                    SurfaceTexture surface,
                                    int width,
                                    int height
                            ) {
                                listener.onSizeChanged(view, surface, width, height);
                            }

                            @Override
                            public boolean onSurfaceTextureDestroyed(SurfaceTexture surface) {
                                return listener.onDestroyed(view, surface);
                            }

                            @Override
                            public void onSurfaceTextureUpdated(SurfaceTexture surface) {
                            }
                        });
                    }

                    @Override
                    public boolean isSurfaceAvailable(TextureView view) {
                        return view.isAvailable() && view.getSurfaceTexture() != null;
                    }

                    @Override
                    public SurfaceTexture getSurface(TextureView view) {
                        return view.getSurfaceTexture();
                    }

                    @Override
                    public int getWidth(TextureView view) {
                        return view.getWidth();
                    }

                    @Override
                    public int getHeight(TextureView view) {
                        return view.getHeight();
                    }

                    @Override
                    public boolean isCurrentSurface(
                            TextureView view,
                            SurfaceTexture surface
                    ) {
                        return surface != null
                                && view.isAvailable()
                                && view.getSurfaceTexture() == surface;
                    }

                    @Override
                    public boolean isCurrentStream(GenericStream expectedStream) {
                        return stream == expectedStream;
                    }

                    @Override
                    public boolean isPreviewStarted(GenericStream expectedStream) {
                        return expectedStream.isOnPreview();
                    }

                    @Override
                    public void startPreview(
                            GenericStream expectedStream,
                            SurfaceTexture surface,
                            int width,
                            int height
                    ) {
                        expectedStream.startPreview(surface, width, height);
                    }

                    @Override
                    public void stopPreview(GenericStream expectedStream) {
                        expectedStream.stopPreview(true);
                    }

                    @Override
                    public void updatePreviewSize(
                            GenericStream expectedStream,
                            int width,
                            int height
                    ) {
                        expectedStream.getGlInterface().setPreviewResolution(width, height);
                    }

                    @Override
                    public void onInvalidSurface(IllegalArgumentException error) {
                        Log.w(
                                "PublisherForegroundService",
                                "RootEncoder rejected a preview surface that became unavailable.",
                                error
                        );
                    }
                }
        );
    }

    private static void detachPreviewFromStream(GenericStream releasedStream) {
        MAIN_THREAD.assertMainThread();
        PREVIEW_LIFECYCLE.clearStream(releasedStream);
    }

    public static void setPreviewActivityResumed(boolean resumed) {
        Runnable update = () -> PREVIEW_LIFECYCLE.setActivityResumed(resumed);
        if (MAIN_THREAD.isMainThread()) {
            update.run();
        } else if (!MAIN_THREAD.post(update)) {
            Log.e(
                    "PublisherForegroundService",
                    "Unable to schedule preview activity lifecycle update."
            );
        }
    }

    private static void publishStatus(String status, String message) {
        synchronized (LOCK) {
            currentStatus = status;
            currentStatusMessage = message;
        }
        StatusListener listener = statusListener;
        if (listener != null) {
            listener.onStatusChanged(getStatusSnapshot());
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
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            return START_NOT_STICKY;
        }
        if (ACTION_STOP.equals(intent.getAction())) {
            ResultReceiver resultReceiver = getStopResultReceiver(intent);
            String expectedBroadcastId =
                    intent.getStringExtra(EXTRA_BROADCAST_ID);
            synchronized (LOCK) {
                if (!PUBLISHING_FENCE.matchesBroadcast(
                        expectedBroadcastId,
                        activePublishingBroadcastId
                )) {
                    if (resultReceiver != null) {
                        Bundle result = new Bundle();
                        result.putString("error", "stale_broadcast");
                        resultReceiver.send(2, result);
                    }
                    return START_NOT_STICKY;
                }
            }
            try {
                stopPublishing();
                if (resultReceiver != null) {
                    resultReceiver.send(0, Bundle.EMPTY);
                }
                stopForeground(true);
                stopSelf();
            } catch (RuntimeException error) {
                Log.e("PublisherForegroundService", "Native publisher shutdown failed.", error);
                publishStatus(
                        "failed",
                        "Native publisher shutdown is incomplete; retry before leaving."
                );
                if (resultReceiver != null) {
                    Bundle result = new Bundle();
                    result.putString("error", error.getClass().getSimpleName());
                    resultReceiver.send(1, result);
                }
            }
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

        String broadcastId = intent.getStringExtra(EXTRA_BROADCAST_ID);
        String authToken = intent.getStringExtra(EXTRA_AUTH_TOKEN);
        String appOrigin = intent.getStringExtra(EXTRA_APP_ORIGIN);
        String attemptId = intent.getStringExtra(EXTRA_ATTEMPT_ID);
        if (broadcastId == null || broadcastId.isEmpty()) {
            publishStatus("failed", "A YouTube broadcast ID is required.");
            return START_NOT_STICKY;
        }
        long publishingGeneration;
        synchronized (LOCK) {
            if (activePublishingBroadcastId != null) {
                if (activePublishingBroadcastId.equals(broadcastId)) {
                    publishStatus(currentStatus, currentStatusMessage);
                    return START_NOT_STICKY;
                }
                publishStatus(
                        "failed",
                        "Another YouTube broadcast is already owned by this publisher."
                );
                return START_NOT_STICKY;
            }
            publishingGeneration = PUBLISHING_FENCE.begin();
            currentPublishingGeneration = publishingGeneration;
            activePublishingBroadcastId = broadcastId;
        }

        startForeground(NOTIFICATION_ID, buildNotification("Connecting"));
        publishStatus("connecting", "Retrieving the secure YouTube publisher configuration.");

        int saturation = intent.getIntExtra(EXTRA_SATURATION, 100);
        int clarity = intent.getIntExtra(EXTRA_CLARITY, 100);
        int skinSmoothing = intent.getIntExtra(EXTRA_SKIN_SMOOTHING, 0);
        int blemishReduction = intent.getIntExtra(EXTRA_BLEMISH_REDUCTION, 0);

        executor.execute(() ->
                startPublishingFromBackend(
                        broadcastId,
                        authToken,
                        appOrigin,
                        attemptId,
                        publishingGeneration,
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
            String attemptId,
            long publishingGeneration,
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
            if (attemptId != null && !attemptId.isEmpty()) {
                connection.setRequestProperty(
                        "X-Premium-Collections-Attempt-ID",
                        attemptId
                );
            }
            connection.setRequestProperty("Cache-Control", "no-store");

            int code = connection.getResponseCode();
            if (code < 200 || code >= 300) {
                if (isCurrentPublishingGeneration(broadcastId, publishingGeneration)) {
                    publishStatus("failed", "The secure publisher configuration was unavailable.");
                    clearActivePublishingBroadcastId(broadcastId, publishingGeneration);
                    stopForeground(true);
                    stopSelf();
                }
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
            if (!isCurrentPublishingGeneration(broadcastId, publishingGeneration)) {
                return;
            }
            String urlWithKey =
                    ingestionAddress.replaceAll("/+$", "")
                            + "/"
                            + streamName;
            startNativeStream(
                    urlWithKey,
                    broadcastId,
                    publishingGeneration,
                    saturation,
                    clarity,
                    skinSmoothing,
                    blemishReduction
            );
        } catch (Exception error) {
            if (isCurrentPublishingGeneration(broadcastId, publishingGeneration)) {
                publishStatus(
                        "failed",
                        "Publisher configuration failed: " + error.getClass().getSimpleName()
                );
                clearActivePublishingBroadcastId(broadcastId, publishingGeneration);
                stopForeground(true);
                stopSelf();
            }
        } finally {
            if (connection != null) {
                connection.disconnect();
            }
        }
    }

    private void startNativeStream(
            String urlWithKey,
            String broadcastId,
            long publishingGeneration,
            int saturation,
            int clarity,
            int skinSmoothing,
            int blemishReduction
    ) {
        GenericStream previousStream;
        synchronized (LOCK) {
            previousStream = stream != null ? stream : pendingReleaseStream;
        }
        if (previousStream != null) {
            releaseStream(previousStream);
        }

        GenericStream activeStream = null;
        try {
            synchronized (LOCK) {
                if (!isCurrentPublishingGenerationLocked(
                        broadcastId,
                        publishingGeneration
                )) {
                    return;
                }
                if (stream != null) {
                    return;
                }
                cameraSource = new Camera2Source(this);
                activeStream = new GenericStream(
                        this,
                        new PublisherConnectChecker(this, publishingGeneration)
                );
                stream = activeStream;
                activeStream.changeVideoSource(cameraSource);
                activeStream.changeAudioSource(new MicrophoneSource());
                activeStream.prepareVideo(720, 1280, 2500 * 1000);
                configurePortraitRendering(activeStream);
                activeStream.prepareAudio(32000, false, 128 * 1000);
                activeStream.getStreamClient().setReTries(10);
                activeStream.getStreamClient().setCheckServerAlive(true);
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
            }

            attachPreviewToStream(activeStream);
            synchronized (LOCK) {
                if (stream != activeStream ||
                        !isCurrentPublishingGenerationLocked(
                                broadcastId,
                                publishingGeneration
                        )) {
                    return;
                }
                publishStatus("connecting", "Starting native RTMP publishing.");
                activeStream.startStream(urlWithKey);
            }
        } catch (Exception error) {
            if (isCurrentPublishingGeneration(broadcastId, publishingGeneration)) {
                publishStatus("failed", "Native encoder configuration failed.");
            }
            if (activeStream != null) {
                releaseStream(activeStream);
            }
            if (isCurrentPublishingGeneration(broadcastId, publishingGeneration)) {
                clearActivePublishingBroadcastId(
                        broadcastId,
                        publishingGeneration
                );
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
        GenericStream previousStream;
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
            previousStream = stream != null ? stream : pendingReleaseStream;
        }
        if (previousStream != null) {
            releaseStream(previousStream);
        }

        GenericStream activeStream = null;
        try {
            synchronized (LOCK) {
                if (stream != null) {
                    return;
                }
                currentSkinSmoothing = Math.max(0, Math.min(100, skinSmoothing));
                currentBlemishReduction =
                        Math.max(0, Math.min(100, blemishReduction));
                cameraSource = new Camera2Source(this);
                activeStream = new GenericStream(this, this);
                stream = activeStream;
                activeStream.changeVideoSource(cameraSource);
                activeStream.prepareVideo(720, 1280, 2500 * 1000);
                configurePortraitRendering(activeStream);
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
            }

            attachPreviewToStream(activeStream);
            synchronized (LOCK) {
                if (stream != activeStream) {
                    return;
                }
            }
            publishStatus(
                    "preview",
                    "Camera preview is ready. YouTube is not receiving a broadcast."
            );
        } catch (Exception error) {
            publishStatus("failed", "The local camera preview could not start.");
            releaseStream(activeStream);
            stopSelf();
        }
    }

    private static void configurePortraitRendering(GenericStream activeStream) {
        activeStream.getGlInterface().setIsPortrait(true);
        activeStream.getGlInterface().setAspectRatioMode(AspectRatioMode.Fill);
    }

    private void stopCameraPreview() {
        boolean stopPreview;
        boolean stopService;
        synchronized (LOCK) {
            stopPreview = "preview".equals(currentStatus);
            stopService = !stopPreview
                    && stream == null
                    && !"connecting".equals(currentStatus)
                    && !"publishing".equals(currentStatus)
                    && !"reconnecting".equals(currentStatus);
            if (!stopPreview && !stopService) {
                return;
            }

        }
        if (stopPreview) {
            releaseStream();
            publishBeautyStatus("off", "Skin retouching is off.");
            publishStatus("idle", "Camera preview stopped.");
            stopSelf();
        } else if (stopService) {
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
        PUBLISHING_FENCE.cancel();
        releaseStream();
        synchronized (LOCK) {
            activePublishingBroadcastId = null;
        }
        publishBeautyStatus("off", "Skin retouching is off.");
        publishStatus("idle", "Publisher stopped.");
    }

    private static void clearActivePublishingBroadcastId(
            String broadcastId,
            long publishingGeneration
    ) {
        synchronized (LOCK) {
            if (broadcastId != null
                    && broadcastId.equals(activePublishingBroadcastId)
                    && PUBLISHING_FENCE.isCurrent(publishingGeneration)) {
                activePublishingBroadcastId = null;
            }
        }
    }

    private boolean isCurrentPublishingGeneration(
            String broadcastId,
            long publishingGeneration
    ) {
        synchronized (LOCK) {
            return isCurrentPublishingGenerationLocked(
                    broadcastId,
                    publishingGeneration
            );
        }
    }

    private boolean isCurrentPublishingGenerationLocked(
            String broadcastId,
            long publishingGeneration
    ) {
        return PUBLISHING_FENCE.isCurrent(publishingGeneration)
                && broadcastId != null
                && broadcastId.equals(activePublishingBroadcastId);
    }

    private void dispatchIfCurrent(long generation, Runnable callback) {
        synchronized (LOCK) {
            if (PUBLISHING_FENCE.isCurrent(generation)
                    && currentPublishingGeneration == generation
                    && stream != null) {
                callback.run();
            }
        }
    }

    @SuppressWarnings("deprecation")
    private static ResultReceiver getStopResultReceiver(Intent intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return intent.getParcelableExtra(
                    EXTRA_STOP_RESULT_RECEIVER,
                    ResultReceiver.class
            );
        }
        return intent.getParcelableExtra(EXTRA_STOP_RESULT_RECEIVER);
    }

    private final class PublisherConnectChecker implements ConnectChecker {
        private final PublisherForegroundService service;
        private final long generation;

        PublisherConnectChecker(
                PublisherForegroundService service,
                long generation
        ) {
            this.service = service;
            this.generation = generation;
        }

        @Override
        public void onConnectionStarted(String url) {
            service.dispatchIfCurrent(
                    generation,
                    () -> service.onConnectionStarted(url)
            );
        }

        @Override
        public void onConnectionSuccess() {
            service.dispatchIfCurrent(generation, service::onConnectionSuccess);
        }

        @Override
        public void onConnectionFailed(String reason) {
            service.dispatchIfCurrent(
                    generation,
                    () -> service.onConnectionFailedForGeneration(reason, generation)
            );
        }

        @Override
        public void onDisconnect() {
            service.dispatchIfCurrent(generation, service::onDisconnect);
        }

        @Override
        public void onAuthError() {
            service.dispatchIfCurrent(
                    generation,
                    () -> service.onAuthErrorForGeneration(generation)
            );
        }

        @Override
        public void onAuthSuccess() {
            service.dispatchIfCurrent(generation, service::onAuthSuccess);
        }
    }

    private void releaseStream() {
        releaseStream(null);
    }

    private void releaseStream(GenericStream expectedStream) {
        GenericStream releasedStream;
        synchronized (LOCK) {
            if (expectedStream != null && stream != expectedStream) {
                return;
            }
            releasedStream = stream != null ? stream : pendingReleaseStream;
            stream = null;
            pendingReleaseStream = null;
            cameraSource = null;
            previewViewGeneration.incrementAndGet();
            closeSkinBeautyProcessor();
            skinBeautyFilter = null;
            saturationFilter = null;
            contrastFilter = null;
        }
        if (releasedStream == null) {
            return;
        }

        MAIN_THREAD.runOnMainThreadAndWait(
                () -> detachPreviewFromStream(releasedStream)
        );
        RuntimeException releaseFailure = null;
        try {
            releasedStream.stopStream();
        } catch (RuntimeException error) {
            releaseFailure = error;
        }
        try {
            releasedStream.release();
        } catch (RuntimeException error) {
            if (releaseFailure == null) {
                releaseFailure = error;
            } else {
                releaseFailure.addSuppressed(error);
            }
        }
        if (releaseFailure != null) {
            synchronized (LOCK) {
                pendingReleaseStream = releasedStream;
            }
            throw releaseFailure;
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
        PUBLISHING_FENCE.cancel();
        if ("failed".equals(currentStatus)) {
            releaseStream();
            synchronized (LOCK) {
                activePublishingBroadcastId = null;
            }
        } else {
            stopPublishing();
        }
        executor.shutdownNow();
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
        onConnectionFailedForGeneration(reason, currentPublishingGeneration);
    }

    private void onConnectionFailedForGeneration(String reason, long generation) {
        synchronized (LOCK) {
            if (PUBLISHING_FENCE.isCurrent(generation)
                    && currentPublishingGeneration == generation
                    && stream != null
                    && stream.getStreamClient().reTry(5000, reason, null)) {
                publishStatus("reconnecting", "Connection interrupted. Retrying.");
                return;
            }
        }
        failAndStopForGeneration("Publishing connection failed.", generation);
    }

    @Override
    public void onDisconnect() {
        if (!"idle".equals(currentStatus) && !"failed".equals(currentStatus)) {
            publishStatus("reconnecting", "Publisher disconnected. Reconnecting if possible.");
        }
    }

    @Override
    public void onAuthError() {
        onAuthErrorForGeneration(currentPublishingGeneration);
    }

    private void onAuthErrorForGeneration(long generation) {
        failAndStopForGeneration(
                "YouTube rejected the publishing credentials.",
                generation
        );
    }

    @Override
    public void onAuthSuccess() {
        publishStatus("connecting", "YouTube accepted the publisher credentials.");
    }

    private void failAndStop(String message) {
        failAndStopForGeneration(message, currentPublishingGeneration);
    }

    private void failAndStopForGeneration(String message, long generation) {
        synchronized (LOCK) {
            if (!PUBLISHING_FENCE.isCurrent(generation)
                    || currentPublishingGeneration != generation) {
                return;
            }
            PUBLISHING_FENCE.cancel();
        }
        publishStatus("failed", message);
        releaseStream();
        synchronized (LOCK) {
            activePublishingBroadcastId = null;
        }
        stopForeground(true);
        stopSelf();
    }

}
