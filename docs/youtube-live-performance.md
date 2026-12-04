# YouTube Live playback and latency

## What Premium Collections controls

Premium Collections embeds the official YouTube IFrame Player API in a portrait
9:16 frame. It uses YouTube's privacy-enhanced embed host, enables the player
API with the page origin, keeps inline playback enabled, and leaves YouTube
controls visible. It does not request autoplay. These settings let viewers
choose when to play and use YouTube's own playback controls; they do not set
the broadcast's latency.

The application reports player readiness, playback, buffering, ended, and
error states. It does not estimate distance from the live edge or seek
automatically. YouTube's documented player API does not provide a dependable
live-edge signal for this use, and seeking to the reported duration is not a
guaranteed return-to-live operation.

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
cannot change the latency mode through the embed.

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
- **Premium Collections:** embed setup, portrait layout, player status, and
  application comments. It cannot force YouTube's delivery latency.

Do not use `autoplay=1` as a latency optimization: YouTube documents that
autoplay starts playback on page load and causes playback data collection and
sharing then, while browser policies may still block it. Keep native controls
enabled. `controls=0` is supported but removes useful playback controls, and
`modestbranding` is deprecated with no effect.

Validate latency only with a real broadcast and a separate viewing device.
Player startup time is not broadcaster-to-viewer latency; the application
currently does not collect a reliable end-to-end latency measurement.
