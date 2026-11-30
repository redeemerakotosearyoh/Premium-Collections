import { useContext } from "react";
import { SharedYouTubeConnectionContext } from "./sharedYouTubeConnectionContext";

export function useSharedYouTubeConnection() {
  const value = useContext(SharedYouTubeConnectionContext);
  if (!value) {
    throw new Error(
      "useSharedYouTubeConnection must be used inside SharedYouTubeConnectionProvider.",
    );
  }
  return value;
}
