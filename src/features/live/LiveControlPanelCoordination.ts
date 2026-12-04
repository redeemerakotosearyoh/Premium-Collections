import { useEffect, useRef } from "react";

const LIVE_CONTROL_PANEL_OPEN_EVENT = "premium-collections:live-control-panel-open";

export function announceLiveControlPanel(panelId: string) {
  window.dispatchEvent(
    new CustomEvent(LIVE_CONTROL_PANEL_OPEN_EVENT, { detail: panelId }),
  );
}

export function useCloseWhenAnotherLiveControlPanelOpens(
  panelId: string,
  isOpen: boolean,
  onClose: () => void,
) {
  const isOpenRef = useRef(isOpen);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    isOpenRef.current = isOpen;
    onCloseRef.current = onClose;
  }, [isOpen, onClose]);

  useEffect(() => {
    const handlePanelOpen = (event: Event) => {
      if (
        event instanceof CustomEvent &&
        event.detail !== panelId &&
        isOpenRef.current
      ) {
        onCloseRef.current();
      }
    };

    window.addEventListener(LIVE_CONTROL_PANEL_OPEN_EVENT, handlePanelOpen);
    return () =>
      window.removeEventListener(LIVE_CONTROL_PANEL_OPEN_EVENT, handlePanelOpen);
  }, [panelId]);
}
