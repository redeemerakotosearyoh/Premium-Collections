const projectReferencePattern = /^[a-z0-9]{20}$/;

export function assertSafeSupabaseProjectReference(env) {
  const hasSupabaseUrl =
    typeof env.SUPABASE_URL === "string" && env.SUPABASE_URL.trim() !== "";
  const hasServiceRoleKey =
    typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" &&
    env.SUPABASE_SERVICE_ROLE_KEY.trim() !== "";
  const isConfiguredForRemoteDatabase = hasSupabaseUrl && hasServiceRoleKey;
  const requiresReference =
    env.NODE_ENV === "staging" ||
    ((env.NODE_ENV === "development" || env.NODE_ENV === "production") &&
      isConfiguredForRemoteDatabase);

  if (!requiresReference) {
    return;
  }

  if (env.NODE_ENV === "staging" && !isConfiguredForRemoteDatabase) {
    throw new Error(
      "Staging requires both SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
    );
  }

  const expectedReference =
    typeof env.SUPABASE_EXPECTED_PROJECT_REF === "string"
      ? env.SUPABASE_EXPECTED_PROJECT_REF.trim()
      : "";
  if (!projectReferencePattern.test(expectedReference)) {
    throw new Error(
      "Set SUPABASE_EXPECTED_PROJECT_REF to the owner-approved 20-character project reference.",
    );
  }

  let url;
  try {
    url = new URL(env.SUPABASE_URL);
  } catch {
    throw new Error("SUPABASE_URL is invalid for the expected project.");
  }

  if (
    url.protocol !== "https:" ||
    url.hostname !== `${expectedReference}.supabase.co` ||
    url.username ||
    url.password ||
    url.port ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "SUPABASE_URL does not match SUPABASE_EXPECTED_PROJECT_REF.",
    );
  }
}
