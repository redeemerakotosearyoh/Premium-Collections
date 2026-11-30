import {
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { MessageCircle, Send } from "lucide-react";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import {
  MAX_LIVE_COMMENT_LENGTH,
  REACTION_OPTIONS,
  type LiveComment,
  type LiveReaction,
  type ReactionEmoji,
} from "../types";

type CustomerCommentsPanelProps = {
  comments: LiveComment[];
  customerName: string;
  identityLabel?: string;
  previewLabel?: string;
  onSendComment: (message: string) => boolean | Promise<boolean>;
  onSendReaction: (emoji: ReactionEmoji) => void | Promise<void>;
  reactions: LiveReaction[];
  hasOlderComments?: boolean;
  isLoadingOlderComments?: boolean;
  olderCommentsError?: string | null;
  onLoadOlderComments?: () => void;
};

function formatCommentTime(timestamp: number) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

export function CustomerCommentsPanel({
  comments,
  customerName,
  identityLabel = "Joining as",
  previewLabel = "Local preview",
  onSendComment,
  onSendReaction,
  reactions,
  hasOlderComments = false,
  isLoadingOlderComments = false,
  olderCommentsError = null,
  onLoadOlderComments,
}: CustomerCommentsPanelProps) {
  const [message, setMessage] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const commentsContainerRef = useRef<HTMLDivElement>(null);
  const followNewCommentsRef = useRef(true);
  const previousScrollRef = useRef<{
    firstId: string | null;
    scrollHeight: number;
    scrollTop: number;
  }>({ firstId: null, scrollHeight: 0, scrollTop: 0 });

  useLayoutEffect(() => {
    const container = commentsContainerRef.current;
    if (!container) {
      return;
    }

    const firstId = comments[0]?.id ?? null;
    const previous = previousScrollRef.current;
    if (previous.firstId && firstId && previous.firstId !== firstId) {
      container.scrollTop =
        previous.scrollTop + container.scrollHeight - previous.scrollHeight;
    } else if (followNewCommentsRef.current) {
      container.scrollTop = container.scrollHeight;
    }
    previousScrollRef.current = {
      firstId,
      scrollHeight: container.scrollHeight,
      scrollTop: container.scrollTop,
    };
  }, [comments]);

  function handleCommentsScroll() {
    const container = commentsContainerRef.current;
    if (!container) {
      return;
    }

    followNewCommentsRef.current =
      container.scrollHeight - container.scrollTop - container.clientHeight <
      48;
    if (
      container.scrollTop < 24 &&
      hasOlderComments &&
      !isLoadingOlderComments &&
      !olderCommentsError
    ) {
      onLoadOlderComments?.();
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setActionError(null);
    setIsSending(true);
    try {
      if (await onSendComment(message)) {
        setMessage("");
      }
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Your comment could not be sent.",
      );
    } finally {
      setIsSending(false);
    }
  }

  async function handleSendReaction(emoji: ReactionEmoji) {
    setActionError(null);
    try {
      await onSendReaction(emoji);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Your reaction could not be sent.",
      );
    }
  }

  return (
    <section
      aria-labelledby="customer-comments-title"
      className="flex min-w-0 flex-col gap-2 border-t border-white/10 bg-white/[0.05] px-3 py-3 text-white backdrop-blur-md sm:px-4"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <MessageCircle
              aria-hidden="true"
              className="shrink-0 text-white/85"
              size={18}
              strokeWidth={1.8}
            />
            <h2
              className="font-heading text-sm font-semibold tracking-tight"
              id="customer-comments-title"
            >
              Live comments
            </h2>
          </div>
          <p className="mt-1 break-all text-xs leading-4 text-white/70">
            {identityLabel}{" "}
            <span className="font-semibold text-white">{customerName}</span>
          </p>
        </div>
        <Badge className="shrink-0 bg-white/15 text-white">{previewLabel}</Badge>
      </div>

      <p className="text-[0.7rem] leading-4 text-white/70">
        Scroll the comments to see earlier messages.
      </p>

      <div
        aria-label="Live comments. Scroll to see earlier messages."
        aria-live="polite"
        className="min-h-16 max-h-[min(28svh,14rem)] overflow-y-auto overscroll-contain rounded-control border border-white/15 bg-charcoal/25 p-2.5"
        onScroll={handleCommentsScroll}
        ref={commentsContainerRef}
        role="log"
      >
        {isLoadingOlderComments && (
          <p className="mb-2 text-center text-xs text-white/70" role="status">
            Loading older comments…
          </p>
        )}
        {olderCommentsError && (
          <div className="mb-2 flex items-center justify-center gap-2 text-xs">
            <p className="text-red-100" role="alert">{olderCommentsError}</p>
            <button
              className="underline underline-offset-2"
              onClick={() => onLoadOlderComments?.()}
              type="button"
            >
              Retry
            </button>
          </div>
        )}
        {!hasOlderComments &&
          comments.length > 0 &&
          !isLoadingOlderComments &&
          !olderCommentsError && (
            <p className="mb-2 text-center text-xs text-white/55">
              You&apos;re viewing the start of this comment history.
            </p>
          )}
        {comments.length === 0 ? (
          <div className="grid min-h-16 place-items-center text-center">
            <p className="text-sm leading-5 text-white/75">
              No comments yet. Be the first to say hello.
            </p>
          </div>
        ) : (
          <ul className="grid gap-3">
            {comments.map((comment) => {
              const isClaim = comment.message.trim().toUpperCase() === "W";

              return (
                <li className="flex min-w-0 gap-2.5" key={comment.id}>
                  <span
                    aria-hidden="true"
                    className="grid size-8 shrink-0 place-items-center rounded-full bg-white/15 text-xs font-semibold text-white"
                  >
                    {comment.tiktokName.slice(0, 1).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="break-all text-sm font-semibold text-white">
                        {comment.tiktokName}
                      </span>
                      {comment.isOwn && <Badge>You</Badge>}
                      <time
                        className="text-xs text-white/60"
                        dateTime={new Date(comment.createdAt).toISOString()}
                      >
                        {formatCommentTime(comment.createdAt)}
                      </time>
                    </div>
                    <p className="mt-1 break-words text-sm leading-5 text-white/90">
                      {comment.message}
                    </p>
                    {isClaim && (
                      <Badge className="mt-2">
                        Garment claim · W
                      </Badge>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="grid gap-1 sm:flex sm:items-center sm:justify-between">
        <p className="text-xs font-medium text-white/75">
          React · type W to claim
        </p>
        <div className="flex items-center gap-1.5">
          {REACTION_OPTIONS.map(({ emoji, label }) => {
            const count = reactions.filter(
              (reaction) => reaction.emoji === emoji,
            ).length;

            return (
              <Button
                aria-label={`Send ${label} reaction`}
                className="min-h-10 min-w-10 px-2"
                key={emoji}
                onClick={() => void handleSendReaction(emoji)}
                title={`Send ${label} reaction`}
                variant="secondary"
              >
                <span aria-hidden="true" className="text-base">
                  {emoji}
                </span>
                {count > 0 && (
                  <span className="text-xs text-muted">{count}</span>
                )}
              </Button>
            );
          })}
        </div>
      </div>

      {actionError && (
        <p className="text-xs leading-5 text-red-100" role="alert">
          {actionError}
        </p>
      )}

      <form
        className="grid gap-1.5"
        onSubmit={handleSubmit}
      >
        <p className="sr-only" id="live-comment-claim-hint">
          Type W to claim a garment.
        </p>
        <label className="sr-only" htmlFor="live-comment-input">
          Write a comment
        </label>
        <div className="flex items-center gap-2">
          <input
            aria-describedby="live-comment-claim-hint"
            autoComplete="off"
            className="min-h-11 min-w-0 flex-1 rounded-control border border-white/20 bg-white/95 px-3 text-sm text-primary placeholder:text-muted focus-visible:border-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            id="live-comment-input"
            maxLength={MAX_LIVE_COMMENT_LENGTH}
            disabled={isSending}
            onChange={(event) => setMessage(event.target.value)}
            placeholder="Write a comment..."
            type="text"
            value={message}
          />
          <Button
            aria-label="Send comment"
            disabled={!message.trim() || isSending}
            type="submit"
            className="min-h-12 min-w-24 shrink-0 border-2 border-white px-4 font-semibold shadow-[0_2px_12px_rgb(0_0_0/35%)] disabled:border-white/80 disabled:bg-white/90 disabled:text-charcoal/70 disabled:opacity-100"
            variant="secondary"
          >
            <Send aria-hidden="true" size={18} strokeWidth={2.2} />
            <span>Send</span>
          </Button>
        </div>
      </form>
    </section>
  );
}
