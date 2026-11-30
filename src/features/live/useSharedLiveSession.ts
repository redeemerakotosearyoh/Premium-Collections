import { useContext } from "react";
import { SharedLiveSessionContext } from "./sharedLiveSessionContext";

export function useSharedLiveSession() {
  const value = useContext(SharedLiveSessionContext);
  if (!value) {
    throw new Error(
      "useSharedLiveSession must be used inside SharedLiveSessionProvider.",
    );
  }
  return value;
}
