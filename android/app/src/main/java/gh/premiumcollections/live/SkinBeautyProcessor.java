package gh.premiumcollections.live;

import android.content.Context;
import android.graphics.ImageFormat;
import android.media.Image;
import android.os.SystemClock;
import android.util.Log;

import com.google.ai.edge.litert.Accelerator;
import com.google.ai.edge.litert.CompiledModel;
import com.google.ai.edge.litert.TensorBuffer;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.vision.face.Face;
import com.google.mlkit.vision.face.FaceDetection;
import com.google.mlkit.vision.face.FaceDetector;
import com.google.mlkit.vision.face.FaceLandmark;
import com.google.mlkit.vision.face.FaceDetectorOptions;
import com.google.mlkit.vision.common.InputImage;
import com.pedro.encoder.input.sources.video.Camera2Source;

import java.nio.ByteBuffer;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

final class SkinBeautyProcessor {

    interface Listener {
        void onBeautyStatusChanged(String status, String message);
    }

    private static final String TAG = "SkinBeautyProcessor";
    private static final String MODEL_ASSET = "selfie_multiclass_256x256.tflite";
    private static final long MIN_FRAME_INTERVAL_MS = 180L;
    private static final long FACE_MODEL_RETRY_MS = 5_000L;
    private static final int INPUT_FLOATS = SkinBeautyMask.SIZE * SkinBeautyMask.SIZE * 3;

    private final Context context;
    private final Camera2Source cameraSource;
    private final SkinBeautyFilterRender filter;
    private final Listener listener;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicBoolean processingFrame = new AtomicBoolean();
    private final AtomicBoolean initializationQueued = new AtomicBoolean();
    private volatile boolean closed;
    private volatile int skinSmoothing;
    private volatile int blemishReduction;
    private volatile String lastStatus;
    private volatile String lastMessage;
    private volatile long lastFrameAt;
    private volatile long nextFaceModelRetryAt;
    private CompiledModel model;
    private List<TensorBuffer> inputBuffers;
    private List<TensorBuffer> outputBuffers;
    private FaceDetector faceDetector;
    private float[] inputTensor;
    private boolean gpuAccelerated;
    private boolean processingUnavailable;

    SkinBeautyProcessor(
            Context context,
            Camera2Source cameraSource,
            SkinBeautyFilterRender filter,
            int skinSmoothing,
            int blemishReduction,
            Listener listener
    ) {
        this.context = context.getApplicationContext();
        this.cameraSource = cameraSource;
        this.filter = filter;
        this.listener = listener;
        cameraSource.addImageListener(
                ImageFormat.YUV_420_888,
                2,
                this::onImageAvailable
        );
        setSettings(skinSmoothing, blemishReduction);
    }

    void setSettings(int skinSmoothing, int blemishReduction) {
        this.skinSmoothing = clamp(skinSmoothing);
        this.blemishReduction = clamp(blemishReduction);
        filter.setStrengths(this.skinSmoothing, this.blemishReduction);
        if (this.skinSmoothing == 0 && this.blemishReduction == 0) {
            filter.setSkinMask(null);
            publishStatus("off", "Skin retouching is off.");
            return;
        }
        if (closed) {
            return;
        }
        if (model == null && initializationQueued.compareAndSet(false, true)) {
            publishStatus("initializing", "Loading on-device skin and face processing.");
            worker.execute(this::initialize);
        }
    }

    void close() {
        if (closed) {
            return;
        }
        closed = true;
        cameraSource.removeImageListener();
        worker.execute(this::releaseResources);
        worker.shutdown();
    }

    private void onImageAvailable(Image image) {
        if (closed || skinSmoothing == 0 && blemishReduction == 0) {
            return;
        }
        long now = SystemClock.elapsedRealtime();
        if (now - lastFrameAt < MIN_FRAME_INTERVAL_MS
                || !processingFrame.compareAndSet(false, true)) {
            return;
        }
        lastFrameAt = now;
        try {
            FrameData frame = FrameData.copy(image);
            worker.execute(() -> processFrame(frame, now));
        } catch (RuntimeException error) {
            processingFrame.set(false);
            Log.e(TAG, "Camera frame conversion failed.", error);
            publishStatus("error", "Skin processing could not read the camera frame.");
        }
    }

    private void initialize() {
        try {
            try {
                model = CompiledModel.create(
                        context.getAssets(),
                        MODEL_ASSET,
                        new CompiledModel.Options(Accelerator.GPU, Accelerator.CPU)
                );
            } catch (Exception gpuError) {
                Log.w(TAG, "GPU model initialization failed; trying the CPU backend.", gpuError);
                model = CompiledModel.create(
                        context.getAssets(),
                        MODEL_ASSET,
                        new CompiledModel.Options(Accelerator.CPU)
                );
            }
            inputBuffers = model.createInputBuffers();
            outputBuffers = model.createOutputBuffers();
            inputTensor = new float[INPUT_FLOATS];
            gpuAccelerated = model.isNonCpuFullyAccelerated();

            FaceDetectorOptions options = new FaceDetectorOptions.Builder()
                    .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_FAST)
                    .setLandmarkMode(FaceDetectorOptions.LANDMARK_MODE_ALL)
                    .setMinFaceSize(0.10f)
                    .enableTracking()
                    .build();
            faceDetector = FaceDetection.getClient(options);
            if (!closed) {
                publishStatus(
                        gpuAccelerated ? "ready_gpu" : "ready_cpu",
                        gpuAccelerated
                                ? "GPU skin processing is ready; waiting for a face."
                                : "CPU skin processing is ready; waiting for a face."
                );
            } else {
                releaseResources();
            }
        } catch (Exception error) {
            Log.e(TAG, "On-device beauty processing could not initialize.", error);
            releaseResources();
            publishStatus("error", "On-device skin and face processing could not initialize.");
        } finally {
            initializationQueued.set(false);
        }
    }

    private void processFrame(FrameData frameData, long frameTime) {
        try {
            if (closed || model == null || faceDetector == null
                    || skinSmoothing == 0 && blemishReduction == 0) {
                return;
            }
            if (processingUnavailable && frameTime < nextFaceModelRetryAt) {
                filter.setSkinMask(null);
                return;
            }
            processingUnavailable = false;
            int width = frameData.width;
            int height = frameData.height;
            byte[] frame = frameData.toNv21();
            int rotation = SkinBeautyMask.normalizeRotation(cameraSource.getRotation());
            InputImage inputImage = InputImage.fromByteBuffer(
                    ByteBuffer.wrap(frame),
                    width,
                    height,
                    rotation,
                    ImageFormat.NV21
            );
            List<Face> faces = Tasks.await(
                    faceDetector.process(inputImage),
                    1,
                    TimeUnit.SECONDS
            );
            if (faces.isEmpty()) {
                filter.setSkinMask(null);
                publishStatus(
                        gpuAccelerated ? "ready_gpu" : "ready_cpu",
                        "No face detected; skin retouching is waiting for a face."
                );
                return;
            }
            fillRgbTensor(frame, width, height, rotation, inputTensor);
            inputBuffers.get(0).writeFloat(inputTensor);
            model.run(inputBuffers, outputBuffers);
            float[] segmentation = outputBuffers.get(0).readFloat();
            byte[] mask = SkinBeautyMask.fromSegmentation(
                    segmentation,
                    true,
                    rotation
            );
            filter.setSkinMask(mask);
            publishStatus(
                    gpuAccelerated ? "ready_gpu" : "ready_cpu",
                    hasFacialLandmarks(faces)
                            ? "Face landmarks and the skin mask are active on "
                                    + (gpuAccelerated ? "GPU." : "CPU fallback.")
                                    : "Face detected and skin mask active; eye landmarks are unavailable in this frame."
            );
        } catch (Exception error) {
            filter.setSkinMask(null);
            processingUnavailable = true;
            nextFaceModelRetryAt = frameTime + FACE_MODEL_RETRY_MS;
            Log.e(TAG, "Face or skin processing failed for the current frame.", error);
            publishStatus(
                    "processing_error",
                    "Face or skin processing is temporarily unavailable; effects are paused."
            );
        } finally {
            processingFrame.set(false);
        }
    }

    private void publishStatus(String status, String message) {
        if (status.equals(lastStatus) && message.equals(lastMessage)) {
            return;
        }
        lastStatus = status;
        lastMessage = message;
        if (listener != null && !closed) {
            listener.onBeautyStatusChanged(status, message);
        }
    }

    private void releaseResources() {
        if (faceDetector != null) {
            faceDetector.close();
            faceDetector = null;
        }
        if (inputBuffers != null) {
            for (TensorBuffer buffer : inputBuffers) {
                buffer.close();
            }
            inputBuffers = null;
        }
        if (outputBuffers != null) {
            for (TensorBuffer buffer : outputBuffers) {
                buffer.close();
            }
            outputBuffers = null;
        }
        if (model != null) {
            model.close();
            model = null;
        }
    }

    private static void fillRgbTensor(
            byte[] nv21,
            int width,
            int height,
            int rotation,
            float[] tensor
    ) {
        int frameSize = width * height;
        if (nv21.length != frameSize * 3 / 2 || tensor.length != INPUT_FLOATS) {
            throw new IllegalArgumentException("The camera or model input buffer has an unexpected size.");
        }
        for (int y = 0; y < SkinBeautyMask.SIZE; y++) {
            float orientedV = (y + 0.5f) / SkinBeautyMask.SIZE;
            for (int x = 0; x < SkinBeautyMask.SIZE; x++) {
                float orientedU = (x + 0.5f) / SkinBeautyMask.SIZE;
                float rawU;
                float rawV;
                if (rotation == 90) {
                    rawU = orientedV;
                    rawV = 1f - orientedU;
                } else if (rotation == 180) {
                    rawU = 1f - orientedU;
                    rawV = 1f - orientedV;
                } else if (rotation == 270) {
                    rawU = 1f - orientedV;
                    rawV = orientedU;
                } else {
                    rawU = orientedU;
                    rawV = orientedV;
                }
                int sourceX = Math.min(width - 1, (int) (rawU * width));
                int sourceY = Math.min(height - 1, (int) (rawV * height));
                int yValue = nv21[sourceY * width + sourceX] & 0xff;
                int chromaIndex = frameSize + (sourceY / 2) * width + (sourceX & ~1);
                int vValue = (nv21[chromaIndex] & 0xff) - 128;
                int uValue = (nv21[chromaIndex + 1] & 0xff) - 128;
                int pixel = (y * SkinBeautyMask.SIZE + x) * 3;
                Yuv420ToNv21Converter.convertLimitedRangeToRgb(
                        yValue,
                        uValue + 128,
                        vValue + 128,
                        tensor,
                        pixel
                );
            }
        }
    }

    private static boolean hasFacialLandmarks(List<Face> faces) {
        for (Face face : faces) {
            if (face.getLandmark(FaceLandmark.LEFT_EYE) != null
                    && face.getLandmark(FaceLandmark.RIGHT_EYE) != null) {
                return true;
            }
        }
        return false;
    }

    private static int clamp(int value) {
        return Math.max(0, Math.min(100, value));
    }

    private static final class FrameData {
        private final int width;
        private final int height;
        private final byte[][] planes;
        private final int[] rowStrides;
        private final int[] pixelStrides;

        private FrameData(
                int width,
                int height,
                byte[][] planes,
                int[] rowStrides,
                int[] pixelStrides
        ) {
            this.width = width;
            this.height = height;
            this.planes = planes;
            this.rowStrides = rowStrides;
            this.pixelStrides = pixelStrides;
        }

        static FrameData copy(Image image) {
            if (image.getFormat() != ImageFormat.YUV_420_888) {
                throw new IllegalArgumentException("The camera frame is not YUV 4:2:0.");
            }
            int width = image.getWidth();
            int height = image.getHeight();
            if (width <= 0 || height <= 0 || (width & 1) != 0 || (height & 1) != 0) {
                throw new IllegalArgumentException("The camera frame dimensions are invalid.");
            }
            Image.Plane[] sourcePlanes = image.getPlanes();
            if (sourcePlanes.length != 3) {
                throw new IllegalArgumentException(
                        "The camera frame does not contain three YUV planes."
                );
            }
            byte[][] planes = new byte[sourcePlanes.length][];
            int[] rowStrides = new int[sourcePlanes.length];
            int[] pixelStrides = new int[sourcePlanes.length];
            for (int index = 0; index < sourcePlanes.length; index++) {
                ByteBuffer source = sourcePlanes[index].getBuffer().duplicate();
                planes[index] = new byte[source.remaining()];
                source.get(planes[index]);
                rowStrides[index] = sourcePlanes[index].getRowStride();
                pixelStrides[index] = sourcePlanes[index].getPixelStride();
            }
            return new FrameData(width, height, planes, rowStrides, pixelStrides);
        }

        byte[] toNv21() {
            return Yuv420ToNv21Converter.convert(
                    width,
                    height,
                    planes,
                    rowStrides,
                    pixelStrides
            );
        }
    }
}
