import { useState, type FormEvent } from "react";
import { Button } from "../../../components/ui/Button";
import { normalizeUserFacingError } from "../../../shared/userFacingError.js";
import type {
  SharedAnnouncement,
  SharedBusinessSettings,
} from "../../live/useSharedLiveOperations";

type Settings = Omit<SharedBusinessSettings, "updatedAt" | "updatedBy">;
type SaveAnnouncement = (
  announcement: Partial<SharedAnnouncement> &
    Pick<SharedAnnouncement, "kind" | "title" | "message">,
) => Promise<unknown>;

const fieldClass =
  "min-h-10 rounded-control border border-white/10 bg-black/25 px-3 py-2 text-sm text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40";

export function OwnerBusinessContentPanel({
  announcements,
  businessSettings,
  isBusy,
  onSaveAnnouncement,
  onDeleteAnnouncement,
  onSaveBusinessSettings,
}: {
  announcements: SharedAnnouncement[];
  businessSettings: SharedBusinessSettings;
  isBusy: boolean;
  onSaveAnnouncement: SaveAnnouncement;
  onDeleteAnnouncement: (id: string) => Promise<unknown>;
  onSaveBusinessSettings: (settings: Settings) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState<SharedAnnouncement | null>(null);
  const [kind, setKind] = useState<SharedAnnouncement["kind"]>("general");
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [isPinned, setIsPinned] = useState(false);
  const [overlayEnabled, setOverlayEnabled] = useState(false);
  const [overlayPosition, setOverlayPosition] =
    useState<SharedAnnouncement["overlayPosition"]>("top-center");
  const [settings, setSettings] = useState<Settings>({
    mobileMoneyNumber: businessSettings.mobileMoneyNumber,
    mobileMoneyAccountName: businessSettings.mobileMoneyAccountName,
    whatsAppNumber: businessSettings.whatsAppNumber,
    deliveryInformation: businessSettings.deliveryInformation,
    shoppingInstructions: businessSettings.shoppingInstructions,
    paymentInstructions: businessSettings.paymentInstructions,
  });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function edit(announcement: SharedAnnouncement) {
    setEditing(announcement);
    setKind(announcement.kind);
    setTitle(announcement.title);
    setMessage(announcement.message);
    setIsActive(announcement.isActive);
    setIsPinned(announcement.isPinned);
    setOverlayEnabled(announcement.overlayEnabled);
    setOverlayPosition(announcement.overlayPosition);
  }

  async function saveAnnouncement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await onSaveAnnouncement({
        id: editing?.id,
        kind,
        title,
        message,
        isActive,
        isPinned,
        overlayEnabled,
        overlayPosition,
      });
      setEditing(null);
      setTitle("");
      setMessage("");
      setIsActive(true);
      setIsPinned(false);
      setOverlayEnabled(false);
      setOverlayPosition("top-center");
      setNotice("Announcement saved.");
    } catch (saveError) {
      setError(normalizeUserFacingError(saveError, "The announcement could not be saved."));
    }
  }

  async function removeAnnouncement(id: string) {
    setError(null);
    setNotice(null);
    try {
      await onDeleteAnnouncement(id);
      if (editing?.id === id) setEditing(null);
      setNotice("Announcement removed.");
    } catch (deleteError) {
      setError(normalizeUserFacingError(deleteError, "The announcement could not be removed."));
    }
  }

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await onSaveBusinessSettings(settings);
      setNotice("Business information saved.");
    } catch (saveError) {
      setError(normalizeUserFacingError(saveError, "Business information could not be saved."));
    }
  }

  return (
    <div className="grid gap-5 text-white">
      <section>
        <h3 className="font-heading text-sm font-semibold">Saved announcements</h3>
        <p className="mt-1 text-xs leading-5 text-white/60">
          These remain saved across future live sessions until removed.
        </p>
        <form className="mt-3 grid gap-2" onSubmit={(event) => void saveAnnouncement(event)}>
          <select
            className={fieldClass}
            onChange={(event) => setKind(event.target.value as SharedAnnouncement["kind"])}
            value={kind}
          >
            <option value="general">General</option>
            <option value="mobile-money">Mobile Money</option>
            <option value="whatsapp">WhatsApp</option>
            <option value="delivery">Delivery</option>
            <option value="shopping-instructions">Shopping instructions</option>
          </select>
          <input
            className={fieldClass}
            maxLength={100}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Announcement title"
            required
            value={title}
          />
          <textarea
            className={`${fieldClass} min-h-20`}
            maxLength={1000}
            onChange={(event) => setMessage(event.target.value)}
            placeholder="Announcement message"
            required
            value={message}
          />
          <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs">
            <label className="inline-flex items-center gap-2">
              <input checked={isActive} onChange={(event) => setIsActive(event.target.checked)} type="checkbox" />
              Active
            </label>
            <label className="inline-flex items-center gap-2">
              <input checked={isPinned} onChange={(event) => setIsPinned(event.target.checked)} type="checkbox" />
              Pinned in shop info
            </label>
            <label className="inline-flex items-center gap-2">
              <input checked={overlayEnabled} onChange={(event) => setOverlayEnabled(event.target.checked)} type="checkbox" />
              Show over live video
            </label>
          </div>
          {overlayEnabled && (
            <select
              className={fieldClass}
              onChange={(event) => setOverlayPosition(event.target.value as SharedAnnouncement["overlayPosition"])}
              value={overlayPosition}
            >
              <option value="top-center">Top-centre</option>
              <option value="bottom-center">Bottom-centre</option>
            </select>
          )}
          <div className="flex gap-2">
            <Button disabled={isBusy} type="submit">{editing ? "Save changes" : "Create announcement"}</Button>
            {editing && (
              <Button
                onClick={() => {
                  setEditing(null);
                  setTitle("");
                  setMessage("");
                }}
                type="button"
                variant="secondary"
              >
                Cancel
              </Button>
            )}
          </div>
        </form>
        <ul className="mt-3 grid gap-3">
          {announcements.map((announcement) => (
            <li className="border-t border-white/10 pt-3" key={announcement.id}>
              <p className="text-sm font-medium">{announcement.title}</p>
              <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-white/65">{announcement.message}</p>
              <p className="mt-1 text-[0.68rem] text-white/45">
                {announcement.isActive ? "Active" : "Inactive"} · {announcement.isPinned ? "Pinned" : "Unpinned"}
                {announcement.overlayEnabled ? ` · video overlay ${announcement.overlayPosition}` : ""}
                {" · updated by "}{announcement.updatedBy.replace("-", " ")}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button disabled={isBusy} onClick={() => edit(announcement)} type="button" variant="secondary">Edit</Button>
                <Button
                  disabled={isBusy}
                  onClick={() =>
                    void onSaveAnnouncement({
                      ...announcement,
                      isPinned: !announcement.isPinned,
                    }).then(() => setNotice(announcement.isPinned ? "Announcement unpinned." : "Announcement pinned."))
                      .catch((saveError: unknown) =>
                        setError(normalizeUserFacingError(saveError, "The announcement could not be updated.")),
                      )
                  }
                  type="button"
                  variant="secondary"
                >
                  {announcement.isPinned ? "Unpin" : "Pin"}
                </Button>
                <Button disabled={isBusy} onClick={() => void removeAnnouncement(announcement.id)} type="button" variant="secondary">Remove</Button>
              </div>
            </li>
          ))}
          {announcements.length === 0 && (
            <li className="border-t border-white/10 pt-3 text-xs text-white/55">No saved announcements yet.</li>
          )}
        </ul>
      </section>

      <section className="border-t border-white/10 pt-4">
        <h3 className="font-heading text-sm font-semibold">Payment and contact information</h3>
        <form className="mt-3 grid gap-2" onSubmit={(event) => void saveSettings(event)}>
          {([
            ["mobileMoneyNumber", "Mobile Money number", 40],
            ["mobileMoneyAccountName", "Mobile Money account name", 100],
            ["whatsAppNumber", "WhatsApp number", 40],
            ["deliveryInformation", "Delivery information", 500],
            ["shoppingInstructions", "Shopping instructions", 500],
            ["paymentInstructions", "Payment instructions", 500],
          ] as const).map(([field, label, maxLength]) => (
            <label className="grid gap-1 text-xs" key={field}>
              {label}
              <textarea
                className={fieldClass}
                maxLength={maxLength}
                onChange={(event) => setSettings({ ...settings, [field]: event.target.value })}
                rows={field.endsWith("Number") || field.endsWith("Name") ? 1 : 2}
                value={settings[field]}
              />
            </label>
          ))}
          <Button disabled={isBusy} type="submit">Save business info</Button>
        </form>
      </section>
      {(error || notice) && (
        <p className={`text-xs ${error ? "text-red-300" : "text-lime-200"}`} role={error ? "alert" : "status"}>
          {error ?? notice}
        </p>
      )}
    </div>
  );
}
