# YouTube Live playback and latency

## What Premium Collections controls

Premium Collections embeds the official YouTube IFrame Player API in a portrait
9:16 frame. Owner, Developer, and customer players share the same video source,
embed parameters, initialization, and playback recovery policy. The player
uses YouTube's privacy-enhanced embed host, enables the API with the page
origin, and requests inline, muted autoplay with `controls=0`, `disablekb=1`,
and `fs=0`. Browser autoplay restrictions still apply.

There are no Premium Collections pause or resume-all controls and no app
session state that pauses the YouTube player. A bounded recovery may call
`playVideo()` when the IFrame API reports an unexpected pause or cued state.
After three unsuccessful attempts, the viewer can use an explicit **Resume
Live Video** action if their browser requires a user gesture.

Hidden controls are not a playback lock. A tap on the official YouTube player
may still pause playback on some devices. Premium Collections does not cover
the player with a transparent interaction shield because that could block or
modify YouTube's own player interactions. Do not claim that every native
YouTube interaction has been removed. YouTube controls DVR and rewind through
broadcast settings, not the embed URL. Disable DVR in Live Control Room where
supported; YouTube does not support disabling DVR for mobile-app or webcam
streams, so the current mobile-app workflow cannot guarantee rewind
prevention.

For a verified-live connection, the shared player samples the documented
`getCurrentTime()` and `getDuration()` methods every 15 seconds. The difference
is an approximate drift indicator, not an exact live-edge timestamp. At 25
seconds or more behind, it seeks to 12 seconds behind the reported duration;
seeks are at least 30 seconds apart and limited to three attempts until the
player returns within the threshold. A recovery is counted only after a later
sample shows the drift below the threshold. Buffering is allowed to resolve
naturally. If buffering persists for 30 seconds, the player makes at most three
recovery attempts, spaced at least 30 seconds apart. A recovery is recorded
only after `getCurrentTime()` advances while the player reports `PLAYING`.

Each iframe exposes QA diagnostics as data attributes: player instance ID,
current time, duration, approximate live-edge drift, successful recovery count,
live-edge seek attempts, and persistent-buffering recovery attempts. The
instance ID can be compared before and after
comments, pinned text, viewer-count, session, and monitoring updates to detect
unexpected player recreation. These diagnostics are local to each browser and
do not establish exact synchronization between devices.

## Premium Collections session-entry checks

The customer entry gate requires a provider-verified, matching YouTube video
and a current `playing` report from the embedded player. A saved URL or a
previously successful verification is not sufficient. The backend refreshes
the provider verification when the owner starts the Premium Collections
session.

The Owner and Developer players renew their readiness lease every 15 seconds.
If reports stop, the
45-second lease expires and the backend publishes a reconciled session state;
customers must pass the same entry gate again before joining. Reconnecting to
the session event stream receives a current snapshot, so a missed event does
not require a page refresh. Foreground refresh events are coalesced over a
short 100-millisecond window.

## Latency settings in YouTube Studio

For an encoder-based stream, the owner can select a latency mode in Live
Control Room:

1. Open [YouTube Studio](https://studio.youtube.com/) and select **Create >
   Go live**.
2. Enter the stream details and open **Stream** or **Manage**.
3. Open **Stream settings** in the stream dashboard.
4. Under **Stream latency**, select **Ultra-low latency**.

YouTube says most viewers of an ultra-low-latency stream experience less than
five seconds of delay. That is not a three-second or zero-latency guarantee;
ultra-low latency also increases buffering risk and depends on a stable encoder
network. YouTube does not offer 4K with this setting. Premium Collections
cannot inspect or change the broadcaster's current latency mode through the
embed.

YouTube's [latency guidance](https://support.google.com/youtube/answer/7444635)
says mobile and webcam streams are always set up for interactivity and do not
offer a selectable latency mode. The current YouTube mobile-app broadcast
workflow therefore cannot be manually switched to Ultra-low latency in Studio.
To choose that mode, use an encoder-based workflow supported by the channel.
A compatible encoder can broadcast to the same YouTube channel; the YouTube
video link and Premium Collections player integration do not need to change.

PRISM Live Studio is optional, not a Premium Collections dependency. It is
one possible encoder application; another compatible encoder can be used
instead. The owner should verify the chosen encoder, phone, and network before
relying on them for a live sale.

## What remains outside the application's control

- **YouTube Studio:** encoder-stream latency mode and stream configuration.
- **Broadcaster's phone and app:** capture, encoding, bitrate, and stream
  stability.
- **Viewer's device and network:** startup time, buffering, and delivery delay.
- **YouTube broadcast settings:** DVR availability and encoder-stream latency
  mode. Mobile-app and webcam streams do not expose a selectable latency mode
  and cannot guarantee DVR is disabled.
- **Premium Collections:** the shared embed setup, portrait layout, reduced
  player controls, player status, bounded drift recovery, and application
  comments. It cannot force YouTube's delivery latency or guarantee that a
  customer cannot pause or seek the video.

Do not treat autoplay or hidden controls as latency or synchronization
guarantees. Browser autoplay policies may block playback, and `controls=0` and
`disablekb=1` do not change DVR or provide a no-seek guarantee.
`modestbranding` is deprecated with no effect.

For a reproducible field comparison, put a visible clock or numbered test
marker in the broadcast, then compare the same marker on the original YouTube
reference, Owner monitor, Developer monitor, and at least two customer devices.
Record observation time, visible marker, the iframe diagnostics above, network
interruptions, recovery time, and player instance ID for each device. This
workspace has not been tested with a live broadcast and multiple devices, so
no end-to-end delay, cross-role synchronization, or recovery-time measurements
are claimed. Player startup time is not broadcaster-to-viewer latency.
