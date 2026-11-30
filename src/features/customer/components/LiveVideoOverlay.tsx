export type LiveVideoOverlayMessage = {
  id: string;
  message: string;
  position: "top-center" | "bottom-center";
};

type LiveVideoOverlayProps = {
  overlay: LiveVideoOverlayMessage;
};

export function LiveVideoOverlay({ overlay }: LiveVideoOverlayProps) {
  return (
    <div className="rounded-control border border-white/10 bg-white/[0.06] px-3 py-2 backdrop-blur-sm">
      <p
        className="text-sm font-medium leading-5 text-white"
        role="status"
      >
        {overlay.message}
      </p>
    </div>
  );
}
