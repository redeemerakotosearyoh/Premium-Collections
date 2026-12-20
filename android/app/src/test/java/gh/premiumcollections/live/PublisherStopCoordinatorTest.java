package gh.premiumcollections.live;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;

import org.junit.Test;

public class PublisherStopCoordinatorTest {

    @Test
    public void activeStatusesWaitForIdleAndCompleteRepeatedRequestsOnce() {
        PublisherStopCoordinator coordinator = new PublisherStopCoordinator();
        List<String> results = new ArrayList<>();
        PublisherStopCoordinator.Completion first = results::add;
        PublisherStopCoordinator.Completion second = results::add;

        assertTrue(coordinator.add("first", first));
        assertTrue(coordinator.add("second", second));
        coordinator.onStatusChanged("connecting", "Connecting.", null);
        coordinator.onStatusChanged("publishing", "Publishing.", null);
        coordinator.onStatusChanged("reconnecting", "Reconnecting.", null);
        coordinator.onStatusChanged("preview", "Preview.", null);
        coordinator.onStatusChanged("idle", "Old idle state.", "previous-request");

        assertTrue(results.isEmpty());
        coordinator.onStatusChanged("idle", "Publisher stopped.", "first");
        coordinator.onStatusChanged("idle", "Publisher stopped.", "first");
        coordinator.onStatusChanged("idle", "Publisher stopped.", "second");

        assertEquals(2, results.size());
        assertNull(results.get(0));
        assertNull(results.get(1));
    }

    @Test
    public void failedStatusRejectsAndCannotLaterResolveTheSameRequest() {
        PublisherStopCoordinator coordinator = new PublisherStopCoordinator();
        List<String> results = new ArrayList<>();
        PublisherStopCoordinator.Completion request = results::add;

        assertTrue(coordinator.add("request", request));
        coordinator.onStatusChanged(
                "failed",
                "Encoder stop failed.",
                "request"
        );
        coordinator.onStatusChanged("idle", "Publisher stopped.", "request");

        assertEquals(1, results.size());
        assertEquals(
                "Native publisher shutdown failed: Encoder stop failed.",
                results.get(0)
        );
    }

    @Test
    public void timeoutRejectsOnlyItsRequestAndAllowsAConfirmedRetry() {
        PublisherStopCoordinator coordinator = new PublisherStopCoordinator();
        List<String> results = new ArrayList<>();
        PublisherStopCoordinator.Completion timedOut = results::add;
        PublisherStopCoordinator.Completion retry = results::add;

        assertTrue(coordinator.add("timed-out", timedOut));
        assertTrue(coordinator.complete("timed-out", "Timed out."));
        assertFalse(coordinator.complete("timed-out", "Duplicate timeout."));
        assertTrue(coordinator.add("retry", retry));
        coordinator.onStatusChanged("idle", "Publisher stopped.", "retry");

        assertEquals(2, results.size());
        assertEquals("Timed out.", results.get(0));
        assertNull(results.get(1));
    }

    @Test
    public void activityShutdownRejectsPendingRequestsAndRejectsFutureOnes() {
        PublisherStopCoordinator coordinator = new PublisherStopCoordinator();
        List<String> results = new ArrayList<>();
        PublisherStopCoordinator.Completion pending = results::add;
        PublisherStopCoordinator.Completion afterShutdown = results::add;

        assertTrue(coordinator.add("pending", pending));
        coordinator.shutdown("Activity destroyed.");
        coordinator.onStatusChanged("idle", "Publisher stopped.", "pending");

        assertEquals(1, results.size());
        assertEquals("Activity destroyed.", results.get(0));
        assertFalse(coordinator.add("after-shutdown", afterShutdown));
    }

    @Test
    public void duplicateCompletionRegistrationIsRejected() {
        PublisherStopCoordinator coordinator = new PublisherStopCoordinator();
        PublisherStopCoordinator.Completion request = error -> { };

        assertTrue(coordinator.add("request", request));
        assertFalse(coordinator.add("request", request));
    }
}
