package gh.premiumcollections.live;

import android.content.Context;
import android.opengl.GLES20;
import android.opengl.Matrix;

import com.pedro.encoder.input.gl.render.filters.BaseFilterRender;
import com.pedro.encoder.utils.gl.GlUtil;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.concurrent.atomic.AtomicReference;

final class SkinBeautyFilterRender extends BaseFilterRender {

    private static final int MASK_SIZE = SkinBeautyMask.SIZE;
    private static final int MASK_BYTES = MASK_SIZE * MASK_SIZE;

    private static final float[] VERTICES = {
            -1f, -1f, 0f, 0f, 0f,
            1f, -1f, 0f, 1f, 0f,
            -1f, 1f, 0f, 0f, 1f,
            1f, 1f, 0f, 1f, 1f
    };

    private static final String VERTEX_SHADER =
            "attribute vec4 aPosition;\n"
                    + "attribute vec2 aTextureCoord;\n"
                    + "uniform mat4 uMVPMatrix;\n"
                    + "varying vec2 vTextureCoord;\n"
                    + "void main() {\n"
                    + "  gl_Position = uMVPMatrix * aPosition;\n"
                    + "  vTextureCoord = aTextureCoord;\n"
                    + "}\n";

    private static final String FRAGMENT_SHADER =
            "precision mediump float;\n"
                    + "uniform sampler2D uSampler;\n"
                    + "uniform sampler2D uSkinMask;\n"
                    + "uniform mat4 uSTMatrix;\n"
                    + "uniform vec2 uTexelSize;\n"
                    + "uniform float uSmoothing;\n"
                    + "uniform float uBlemishReduction;\n"
                    + "varying vec2 vTextureCoord;\n"
                    + "void main() {\n"
                    + "  vec2 uv = (uSTMatrix * vec4(vTextureCoord, 0.0, 1.0)).xy;\n"
                    + "  vec3 original = texture2D(uSampler, uv).rgb;\n"
                    + "  float skin = texture2D(uSkinMask, uv).r;\n"
                    + "  vec3 blur = original * 4.0;\n"
                    + "  blur += texture2D(uSampler, uv + vec2(uTexelSize.x, 0.0)).rgb;\n"
                    + "  blur += texture2D(uSampler, uv - vec2(uTexelSize.x, 0.0)).rgb;\n"
                    + "  blur += texture2D(uSampler, uv + vec2(0.0, uTexelSize.y)).rgb;\n"
                    + "  blur += texture2D(uSampler, uv - vec2(0.0, uTexelSize.y)).rgb;\n"
                    + "  blur += texture2D(uSampler, uv + uTexelSize).rgb * 0.5;\n"
                    + "  blur += texture2D(uSampler, uv - uTexelSize).rgb * 0.5;\n"
                    + "  blur += texture2D(uSampler, uv + vec2(uTexelSize.x, -uTexelSize.y)).rgb * 0.5;\n"
                    + "  blur += texture2D(uSampler, uv + vec2(-uTexelSize.x, uTexelSize.y)).rgb * 0.5;\n"
                    + "  blur /= 10.0;\n"
                    + "  float smoothAmount = skin * uSmoothing * 0.62;\n"
                    + "  vec3 smoothed = mix(original, blur, smoothAmount);\n"
                    + "  float detail = length(original - blur);\n"
                    + "  float blemishAmount = skin * uBlemishReduction * smoothstep(0.025, 0.18, detail) * 0.52;\n"
                    + "  gl_FragColor = vec4(mix(smoothed, blur, blemishAmount), 1.0);\n"
                    + "}\n";

    private final AtomicReference<byte[]> pendingMask = new AtomicReference<>();
    private ByteBuffer uploadBuffer;
    private int program = -1;
    private int positionHandle = -1;
    private int textureHandle = -1;
    private int mvpMatrixHandle = -1;
    private int stMatrixHandle = -1;
    private int samplerHandle = -1;
    private int maskHandle = -1;
    private int texelSizeHandle = -1;
    private int smoothingHandle = -1;
    private int blemishReductionHandle = -1;
    private int maskTexture = -1;
    private volatile float smoothing;
    private volatile float blemishReduction;

    SkinBeautyFilterRender() {
        squareVertex = ByteBuffer.allocateDirect(VERTICES.length * FLOAT_SIZE_BYTES)
                .order(ByteOrder.nativeOrder())
                .asFloatBuffer();
        squareVertex.put(VERTICES).position(0);
        Matrix.setIdentityM(MVPMatrix, 0);
        Matrix.setIdentityM(STMatrix, 0);
    }

    void setStrengths(int skinSmoothing, int skinBlemishReduction) {
        smoothing = clamp(skinSmoothing) / 100f;
        blemishReduction = clamp(skinBlemishReduction) / 100f;
    }

    void setSkinMask(byte[] mask) {
        if (mask == null) {
            pendingMask.set(new byte[MASK_BYTES]);
            return;
        }
        if (mask.length != MASK_BYTES) {
            throw new IllegalArgumentException("The skin mask has an unexpected size.");
        }
        pendingMask.set(mask.clone());
    }

    @Override
    protected void initGlFilter(Context context) {
        program = GlUtil.createProgram(VERTEX_SHADER, FRAGMENT_SHADER);
        positionHandle = GLES20.glGetAttribLocation(program, "aPosition");
        textureHandle = GLES20.glGetAttribLocation(program, "aTextureCoord");
        mvpMatrixHandle = GLES20.glGetUniformLocation(program, "uMVPMatrix");
        stMatrixHandle = GLES20.glGetUniformLocation(program, "uSTMatrix");
        samplerHandle = GLES20.glGetUniformLocation(program, "uSampler");
        maskHandle = GLES20.glGetUniformLocation(program, "uSkinMask");
        texelSizeHandle = GLES20.glGetUniformLocation(program, "uTexelSize");
        smoothingHandle = GLES20.glGetUniformLocation(program, "uSmoothing");
        blemishReductionHandle =
                GLES20.glGetUniformLocation(program, "uBlemishReduction");

        int[] textures = new int[1];
        GLES20.glGenTextures(1, textures, 0);
        maskTexture = textures[0];
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, maskTexture);
        GLES20.glTexParameteri(
                GLES20.GL_TEXTURE_2D,
                GLES20.GL_TEXTURE_MIN_FILTER,
                GLES20.GL_LINEAR
        );
        GLES20.glTexParameteri(
                GLES20.GL_TEXTURE_2D,
                GLES20.GL_TEXTURE_MAG_FILTER,
                GLES20.GL_LINEAR
        );
        GLES20.glTexParameteri(
                GLES20.GL_TEXTURE_2D,
                GLES20.GL_TEXTURE_WRAP_S,
                GLES20.GL_CLAMP_TO_EDGE
        );
        GLES20.glTexParameteri(
                GLES20.GL_TEXTURE_2D,
                GLES20.GL_TEXTURE_WRAP_T,
                GLES20.GL_CLAMP_TO_EDGE
        );
        uploadBuffer = ByteBuffer.allocateDirect(MASK_BYTES).order(ByteOrder.nativeOrder());
        uploadBuffer.put(new byte[MASK_BYTES]).position(0);
        GLES20.glTexImage2D(
                GLES20.GL_TEXTURE_2D,
                0,
                GLES20.GL_LUMINANCE,
                MASK_SIZE,
                MASK_SIZE,
                0,
                GLES20.GL_LUMINANCE,
                GLES20.GL_UNSIGNED_BYTE,
                uploadBuffer
        );
    }

    @Override
    protected void drawFilter() {
        GLES20.glUseProgram(program);
        uploadPendingMask();

        squareVertex.position(SQUARE_VERTEX_DATA_POS_OFFSET);
        GLES20.glVertexAttribPointer(
                positionHandle,
                3,
                GLES20.GL_FLOAT,
                false,
                SQUARE_VERTEX_DATA_STRIDE_BYTES,
                squareVertex
        );
        GLES20.glEnableVertexAttribArray(positionHandle);

        squareVertex.position(SQUARE_VERTEX_DATA_UV_OFFSET);
        GLES20.glVertexAttribPointer(
                textureHandle,
                2,
                GLES20.GL_FLOAT,
                false,
                SQUARE_VERTEX_DATA_STRIDE_BYTES,
                squareVertex
        );
        GLES20.glEnableVertexAttribArray(textureHandle);

        GLES20.glUniformMatrix4fv(mvpMatrixHandle, 1, false, MVPMatrix, 0);
        GLES20.glUniformMatrix4fv(stMatrixHandle, 1, false, STMatrix, 0);
        GLES20.glUniform2f(
                texelSizeHandle,
                1f / Math.max(1, getWidth()),
                1f / Math.max(1, getHeight())
        );
        GLES20.glUniform1f(smoothingHandle, smoothing);
        GLES20.glUniform1f(blemishReductionHandle, blemishReduction);

        GLES20.glActiveTexture(GLES20.GL_TEXTURE0);
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, previousTexId);
        GLES20.glUniform1i(samplerHandle, 0);
        GLES20.glActiveTexture(GLES20.GL_TEXTURE1);
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, maskTexture);
        GLES20.glUniform1i(maskHandle, 1);
    }

    @Override
    protected void disableResources() {
        GlUtil.disableResources(textureHandle, positionHandle);
        GLES20.glActiveTexture(GLES20.GL_TEXTURE0);
    }

    @Override
    public void release() {
        if (program >= 0) {
            GLES20.glDeleteProgram(program);
            program = -1;
        }
        if (maskTexture >= 0) {
            GLES20.glDeleteTextures(1, new int[] { maskTexture }, 0);
            maskTexture = -1;
        }
    }

    private void uploadPendingMask() {
        byte[] mask = pendingMask.getAndSet(null);
        if (mask == null) {
            return;
        }
        uploadBuffer.clear();
        uploadBuffer.put(mask);
        uploadBuffer.position(0);
        GLES20.glActiveTexture(GLES20.GL_TEXTURE1);
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, maskTexture);
        GLES20.glTexSubImage2D(
                GLES20.GL_TEXTURE_2D,
                0,
                0,
                0,
                MASK_SIZE,
                MASK_SIZE,
                GLES20.GL_LUMINANCE,
                GLES20.GL_UNSIGNED_BYTE,
                uploadBuffer
        );
    }

    private static int clamp(int value) {
        return Math.max(0, Math.min(100, value));
    }

}
