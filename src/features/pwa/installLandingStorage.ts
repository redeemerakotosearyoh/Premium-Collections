const installLandingPreferenceKey =
  "premium-collections:install-landing-continued:v1";

export function hasContinuedFromInstallLanding() {
  try {
    return (
      window.localStorage.getItem(installLandingPreferenceKey) === "true"
    );
  } catch (error) {
    if (error instanceof DOMException) {
      console.warn("Could not read the install-page preference.", error);
      return false;
    }

    throw error;
  }
}

export function rememberInstallLandingContinuation() {
  try {
    window.localStorage.setItem(installLandingPreferenceKey, "true");
  } catch (error) {
    if (error instanceof DOMException) {
      console.warn("Could not save the install-page preference.", error);
      return;
    }

    throw error;
  }
}

export function resetInstallLandingContinuation() {
  try {
    window.localStorage.removeItem(installLandingPreferenceKey);
  } catch (error) {
    if (error instanceof DOMException) {
      console.warn("Could not reset the install-page preference.", error);
      return;
    }

    throw error;
  }
}
