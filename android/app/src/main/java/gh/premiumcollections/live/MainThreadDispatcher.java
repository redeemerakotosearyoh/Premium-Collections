package gh.premiumcollections.live;

import android.os.Handler;
import android.os.Looper;

import java.util.Objects;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;

final class MainThreadDispatcher {

    interface Scheduler {
        boolean isMainThread();

        boolean post(Runnable task);
    }

    private final Scheduler scheduler;

    MainThreadDispatcher(Scheduler scheduler) {
        this.scheduler = Objects.requireNonNull(scheduler);
    }

    static MainThreadDispatcher forAndroidMainThread() {
        Handler handler = new Handler(Looper.getMainLooper());
        return new MainThreadDispatcher(new Scheduler() {
            @Override
            public boolean isMainThread() {
                return Looper.myLooper() == Looper.getMainLooper();
            }

            @Override
            public boolean post(Runnable task) {
                return handler.post(task);
            }
        });
    }

    boolean post(Runnable task) {
        return scheduler.post(() -> {
            assertMainThread();
            task.run();
        });
    }

    boolean isMainThread() {
        return scheduler.isMainThread();
    }

    void runOnMainThreadAndWait(Runnable task) {
        if (scheduler.isMainThread()) {
            assertMainThread();
            task.run();
            return;
        }

        FutureTask<Void> future = new FutureTask<>(() -> {
            assertMainThread();
            task.run();
            return null;
        });
        if (!scheduler.post(future)) {
            throw new IllegalStateException("The Android main thread is unavailable.");
        }
        try {
            future.get();
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(
                    "Interrupted while waiting for Android preview cleanup.",
                    error
            );
        } catch (ExecutionException error) {
            throw new IllegalStateException(
                    "Android preview cleanup failed on the main thread.",
                    error.getCause()
            );
        }
    }

    void assertMainThread() {
        requireMainThread(scheduler.isMainThread());
    }

    static void requireMainThread(boolean isMainThread) {
        if (!isMainThread) {
            throw new IllegalStateException(
                    "Android preview views may only be accessed on the main thread."
            );
        }
    }
}
