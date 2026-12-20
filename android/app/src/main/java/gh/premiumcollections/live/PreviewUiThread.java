package gh.premiumcollections.live;

import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Supplier;

final class PreviewUiThread {

    private PreviewUiThread() {
    }

    static void post(
            Consumer<Runnable> uiDispatcher,
            BooleanSupplier isAvailable,
            Runnable operation,
            Runnable whenUnavailable
    ) {
        uiDispatcher.accept(() -> {
            if (isAvailable.getAsBoolean()) {
                operation.run();
            } else {
                whenUnavailable.run();
            }
        });
    }

    static <T> void capture(
            Consumer<Runnable> uiDispatcher,
            BooleanSupplier isAvailable,
            Supplier<T> snapshotSupplier,
            Consumer<T> onCaptured,
            Consumer<RuntimeException> onFailure,
            Runnable whenUnavailable
    ) {
        uiDispatcher.accept(() -> {
            if (!isAvailable.getAsBoolean()) {
                whenUnavailable.run();
                return;
            }

            final T snapshot;
            try {
                snapshot = snapshotSupplier.get();
            } catch (RuntimeException error) {
                onFailure.accept(error);
                return;
            }

            if (isAvailable.getAsBoolean()) {
                onCaptured.accept(snapshot);
            } else {
                whenUnavailable.run();
            }
        });
    }
}
