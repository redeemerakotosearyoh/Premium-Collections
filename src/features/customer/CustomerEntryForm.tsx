import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, LoaderCircle } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import tiktokLogo from "../../assets/tiktok-logo.svg";
import {
  MAX_TIKTOK_NAME_LENGTH,
  type CustomerEntryDetails,
} from "./types";
import { readCustomerEntry } from "./customerEntryStorage";
import {
  beginPwaUpdateDeferral,
  setPwaUpdateDeferred,
} from "../pwa/pwaUpdateDeferral.js";
import { normalizeUserFacingError } from "../../shared/userFacingError.js";

type CustomerEntryFormProps = {
  autoFocusName?: boolean;
  initialName?: string;
  onContinue: (details: CustomerEntryDetails) => void | Promise<void>;
};

export function CustomerEntryForm({
  autoFocusName = false,
  initialName,
  onContinue,
}: CustomerEntryFormProps) {
  const [storedEntry] = useState(readCustomerEntry);
  const initialTikTokName =
    initialName ?? (storedEntry.ok ? (storedEntry.details?.tiktokName ?? "") : "");
  const [tiktokName, setTiktokName] = useState(initialTikTokName);
  const [tiktokNameError, setTiktokNameError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const nameFieldRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return () => setPwaUpdateDeferred("customer-entry-edit", false);
  }, []);

  useEffect(() => {
    if (!autoFocusName) return;
    const input = nameFieldRef.current?.querySelector("input");
    if (!input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, [autoFocusName]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const details = {
      tiktokName: tiktokName.trim(),
    };

    if (!details.tiktokName) {
      setTiktokNameError("Enter your TikTok name to continue.");
      return;
    }

    if (details.tiktokName.length > MAX_TIKTOK_NAME_LENGTH) {
      setTiktokNameError(
        `Your TikTok name must be ${MAX_TIKTOK_NAME_LENGTH} characters or fewer.`,
      );
      return;
    }

    setTiktokNameError("");

    setSaveError("");
    const releaseUpdateDeferral = beginPwaUpdateDeferral("customer-entry-save");
    setIsSaving(true);
    try {
      await onContinue(details);
      setPwaUpdateDeferred("customer-entry-edit", false);
    } catch (error) {
      setSaveError(
        normalizeUserFacingError(error, "Your TikTok name could not be saved."),
      );
    } finally {
      releaseUpdateDeferral();
      setIsSaving(false);
    }
  }

  return (
    <form
      className="customer-welcome-entry-form grid gap-5"
      noValidate
      onSubmit={handleSubmit}
    >
      {!storedEntry.ok && (
        <p
          className="rounded-control bg-warning-surface px-3 py-2 text-sm leading-6 text-warning"
          role="status"
        >
          {storedEntry.message}
        </p>
      )}

      <p
        className="customer-welcome-entry-form__instruction"
        id="customer-entry-instruction"
      >
        Enter your exact TikTok name
      </p>

      <div
        className="customer-welcome-entry-form__name-field"
        ref={nameFieldRef}
      >
        <img
          alt=""
          aria-hidden="true"
          className="customer-welcome-entry-form__tiktok-logo"
          decoding="async"
          height={24}
          src={tiktokLogo}
          width={24}
        />
        <Input
          aria-describedby="customer-entry-instruction"
          autoCapitalize="none"
          autoComplete="off"
          className="customer-welcome-entry-form__input"
          disabled={isSaving}
          error={tiktokNameError || undefined}
          id="customer-tiktok-name"
          label="TikTok name"
          labelClassName="sr-only"
          maxLength={MAX_TIKTOK_NAME_LENGTH}
          name="tiktokName"
          onChange={(event) => {
            const nextTikTokName = event.target.value;
            setTiktokName(nextTikTokName);
            setPwaUpdateDeferred(
              "customer-entry-edit",
              nextTikTokName !== initialTikTokName,
            );
            if (tiktokNameError) {
              setTiktokNameError("");
            }
          }}
          placeholder="Enter your TikTok name"
          required
          spellCheck={false}
          value={tiktokName}
        />
      </div>

      {saveError && (
        <p
          className="rounded-control bg-error-surface px-3 py-2 text-sm leading-6 text-error"
          role="alert"
        >
          {saveError}
        </p>
      )}

      <Button
        aria-busy={isSaving}
        className="w-full"
        disabled={isSaving}
        type="submit"
      >
        {isSaving ? (
          <>
            <LoaderCircle aria-hidden="true" className="animate-spin" size={17} />
            Saving your name…
          </>
        ) : (
          <>
            Continue
            <ArrowRight aria-hidden="true" size={17} strokeWidth={1.8} />
          </>
        )}
      </Button>
    </form>
  );
}
