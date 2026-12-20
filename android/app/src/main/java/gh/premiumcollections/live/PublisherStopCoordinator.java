package gh.premiumcollections.live;

import java.util.LinkedHashMap;
import java.util.Map;

final class PublisherStopCoordinator {

    interface Completion {
        void onComplete(String errorMessage);
    }

    private final Map<String, Completion> pending = new LinkedHashMap<>();
    private boolean destroyed;

    synchronized boolean add(String requestId, Completion completion) {
        if (destroyed || pending.containsKey(requestId)) {
            return false;
        }
        pending.put(requestId, completion);
        return true;
    }

    void onStatusChanged(String status, String message, String requestId) {
        if (requestId == null || requestId.isEmpty()) {
            return;
        }
        if ("idle".equals(status)) {
            complete(requestId, null);
        } else if ("failed".equals(status)) {
            complete(
                    requestId,
                    message == null || message.isEmpty()
                            ? "Native publisher shutdown could not be confirmed."
                            : "Native publisher shutdown failed: " + message
            );
        }
    }

    boolean complete(String requestId, String errorMessage) {
        Completion completion;
        synchronized (this) {
            completion = pending.remove(requestId);
            if (completion == null) {
                return false;
            }
        }
        completion.onComplete(errorMessage);
        return true;
    }

    void shutdown(String errorMessage) {
        Map<String, Completion> completions;
        synchronized (this) {
            if (destroyed) {
                return;
            }
            destroyed = true;
            completions = new LinkedHashMap<>(pending);
            pending.clear();
        }
        for (Completion completion : completions.values()) {
            completion.onComplete(errorMessage);
        }
    }
}
