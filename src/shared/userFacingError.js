const genericMessage = "Something went wrong. Please try again shortly.";
const networkMessage =
  "Connection lost. Please check your internet and try again.";

const technicalMessagePattern =
  /\b(?:sql(?:state)?|postgres(?:ql)?|postgrest|supabase|pgrst\d+|rpc|schema cache|stack trace|internal server error|fetch failed|networkerror|aborterror|syntaxerror|service_role|apikey)\b|(?:relation|column|function) .+ does not exist|invalid input syntax|permission denied for (?:table|relation|function)|(?:unique|foreign key|check) constraint|duplicate key value|violates .* constraint|(?:[A-Z]:\\|\/(?:home|app|workspace|usr)\/)|https?:\/\/|bearer\s+\S+|\b(?:HTTP|status)\s*(?:code\s*)?\d{3}\b|returned (?:an empty|invalid)|invalid json|unexpected token/i;

function getErrorMessage(error) {
  if (typeof error === "string") {
    return error.trim();
  }
  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message.trim();
  }
  return "";
}

function getHttpStatus(error, message) {
  if (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof error.status === "number" &&
    Number.isInteger(error.status)
  ) {
    return error.status;
  }
  return Number(
    message.match(/\b(?:HTTP|status)\s*(?:code\s*)?(\d{3})\b/i)?.[1],
  );
}

export function normalizeUserFacingError(
  error,
  fallback = genericMessage,
) {
  const message = getErrorMessage(error);
  const status = getHttpStatus(error, message);
  const name =
    typeof error === "object" && error !== null && "name" in error
      ? error.name
      : "";

  if (status === 429 || /too many requests|rate limit/i.test(message)) {
    return "Please wait a moment before trying again.";
  }
  if (status === 401 || /session (?:has )?expired|sign in again/i.test(message)) {
    return "Your session has expired. Please sign in again.";
  }
  if (status === 403) {
    return "You are not permitted to complete that action.";
  }
  if (status === 404) {
    return "That information is no longer available. Refresh and try again.";
  }
  if (status === 400 && technicalMessagePattern.test(message)) {
    return "Please check your information and try again.";
  }
  if (status >= 500 && status <= 599) {
    return genericMessage;
  }
  if (
    name === "AbortError" ||
    /failed to fetch|fetch failed|network(?:error| unavailable)?|connection (?:lost|refused|failed)|timed? out|timeout|service is unavailable/i.test(
      message,
    )
  ) {
    return networkMessage;
  }
  if (
    /invalid (?:login|credentials)|(?:invalid|incorrect) username or password|incorrect (?:login|credentials)|(?:username|password).*(?:incorrect|invalid)/i.test(
      message,
    )
  ) {
    return "The login details are incorrect. Please try again.";
  }
  if (status === 409 && technicalMessagePattern.test(message)) {
    return "This information changed. Refresh and try again.";
  }
  if (
    !message ||
    message.length > 240 ||
    /[\u0000-\u001f]/.test(message) ||
    technicalMessagePattern.test(message)
  ) {
    return fallback;
  }

  return message;
}
