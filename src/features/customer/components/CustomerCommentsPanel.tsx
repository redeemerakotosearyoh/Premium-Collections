import type { ReactNode } from "react";
import {
  MessageCircle,
  Send,
  X,
} from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { normalizeUserFacingError } from "../../../shared/userFacingError.js";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import giftIcon from "../../../assets/reference-gift-icon.png";
import roseReactionImage from "../../../assets/premium-rose-reaction.png";
import {
  MAX_LIVE_COMMENT_LENGTH,
  REACTION_OPTIONS,
  type LiveComment,
  type LiveReaction,
} from "../types";

type CustomerCommentsPanelBaseProps = {
  comments: LiveComment[];
  customerName: string;
  roseCount: number | null;
  shareControl?: ReactNode;
  identityLabel?: string;
  previewLabel?: string;
  onSendComment: (
    message: string,
    requestId: string,
  ) => boolean | Promise<boolean>;
  reactions: LiveReaction[];
  hasOlderComments?: boolean;
  isLoadingOlderComments?: boolean;
  olderCommentsError?: string | null;
  onLoadOlderComments?: () => void;
  isMuted?: boolean;
  isBusy?: boolean;
  interactionDisabledMessage?: string | null;
  interactionHint?: string;
  showClaimHint?: boolean;
};

type CustomerCommentsPanelProps = CustomerCommentsPanelBaseProps;

function formatCommentTime(timestamp: number) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

export function CustomerCommentsPanel(props: CustomerCommentsPanelProps) {
  const {
    comments,
    customerName,
    roseCount,
    shareControl,
    identityLabel = "Joining as",
    previewLabel = "Local preview",
    onSendComment,
    reactions,
    hasOlderComments = false,
    isLoadingOlderComments = false,
    olderCommentsError = null,
    onLoadOlderComments,
    isMuted = false,
    interactionDisabledMessage = null,
    interactionHint = "Tap the video to like · type W to claim",
    showClaimHint = true,
  } = props;
  const [message, setMessage] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [isComposerFocused, setIsComposerFocused] = useState(false);
  const hasCommentText = Boolean(message.trim());
  const noticeTimerRef = useRef<number | null>(null);
  const pendingCommentRequestIdsRef = useRef(new Map<string, string>());
  const commentsContainerRef = useRef<HTMLDivElement>(null);
  const commentInputRef = useRef<HTMLInputElement>(null);
  const followNewCommentsRef = useRef(true);
  const previousScrollRef = useRef<{
    firstId: string | null;
    scrollHeight: number;
    scrollTop: number;
  }>({ firstId: null, scrollHeight: 0, scrollTop: 0 });
  const isInteractionDisabled = Boolean(isMuted || interactionDisabledMessage);

  useEffect(
    () => () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    },
    [],
  );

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
    if (!message.trim() || isSending || isInteractionDisabled) return;
    setActionError(null);
    setActionNotice(null);
    setIsSending(true);
    try {
      const requestId =
        pendingCommentRequestIdsRef.current.get(message) ??
        crypto.randomUUID();
      pendingCommentRequestIdsRef.current.set(message, requestId);
      const sent = await onSendComment(message, requestId);
      if (sent) {
        setMessage("");
        setIsComposerFocused(false);
        commentInputRef.current?.blur();
        pendingCommentRequestIdsRef.current.delete(message);
      } else {
        setActionError("Your comment could not be sent. Your draft was kept.");
      }
    } catch (error) {
      setActionError(
        normalizeUserFacingError(error, "Your comment could not be sent."),
      );
    } finally {
      setIsSending(false);
    }
  }

  function showGiftUnavailableNotice() {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    setActionError(null);
    setActionNotice("Sending gifts to live is not supported yet");
    noticeTimerRef.current = window.setTimeout(() => {
      setActionNotice(null);
      noticeTimerRef.current = null;
    }, 3000);
  }

  function closeComposer() {
    if (isSending) return;
    setMessage("");
    setIsComposerFocused(false);
    setActionError(null);
    commentInputRef.current?.blur();
  }

  return (
    <section
      aria-labelledby="customer-comments-title"
      className="live-comments-overlay flex min-w-0 flex-col gap-2 border-t border-white/10 bg-white/[0.05] px-3 py-3 text-white backdrop-blur-md sm:px-4"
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
        className="live-comments-feed min-h-16 max-h-[min(28svh,14rem)] overflow-y-auto overscroll-contain rounded-control border border-white/15 bg-charcoal/25 p-2.5"
        data-empty={comments.length === 0}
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
                <li className="live-comment-entry" key={comment.id}>
                  <div className="min-w-0 flex-1">
                    <p className="live-comment-entry__copy">
                      <span className="live-comment-entry__name" dir="auto">
                        {comment.tiktokName}
                      </span>
                      <span className="live-comment-entry__message" dir="auto">
                        {comment.message}
                      </span>
                    </p>
                    <div className="live-comment-entry__meta">
                      {comment.isOwn && <Badge>You</Badge>}
                      <time dateTime={new Date(comment.createdAt).toISOString()}>
                        {formatCommentTime(comment.createdAt)}
                      </time>
                    </div>
                    {isClaim && <Badge className="mt-1">Garment claim · W</Badge>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="live-interaction-row">
        <p
          className="sr-only"
          id="live-comment-interaction-hint"
        >
          {interactionDisabledMessage ??
            (isMuted
              ? "Comments and reactions are muted for this live session."
              : interactionHint)}
        </p>
        <form
          className={`live-comment-composer grid min-w-0 grid-cols-1 gap-1.5${isComposerFocused ? " live-comment-composer--expanded" : ""}`}
          onSubmit={handleSubmit}
        >
          {showClaimHint && (
            <p className="sr-only" id="live-comment-claim-hint">
              Type W to claim a garment.
            </p>
          )}
          <label className="sr-only" htmlFor="live-comment-input">
            Write a comment
          </label>
          <div className="live-comment-composer__field relative w-full min-w-0">
            <input
              aria-describedby={
                showClaimHint
                  ? "live-comment-claim-hint live-comment-interaction-hint"
                  : "live-comment-interaction-hint"
              }
              autoComplete="off"
              className="min-h-11 w-full min-w-0 rounded-pill border border-white/20 bg-white/95 px-4 pr-12 text-sm text-primary placeholder:text-muted focus-visible:border-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
              dir="ltr"
              id="live-comment-input"
              maxLength={MAX_LIVE_COMMENT_LENGTH}
              disabled={isSending || isInteractionDisabled}
              enterKeyHint="send"
              ref={commentInputRef}
              onChange={(event) => setMessage(event.target.value)}
              onFocus={() => setIsComposerFocused(true)}
              onBlur={() => setIsComposerFocused(false)}
              placeholder="Add comment..."
              style={{ textAlign: "left" }}
              type="text"
              value={message}
            />
            <Button
              aria-label={
                isComposerFocused && !hasCommentText
                  ? "Close comment composer"
                  : "Send comment"
              }
              disabled={
                isComposerFocused && !hasCommentText
                  ? isSending
                  : !message.trim() || isSending || isInteractionDisabled
              }
              onMouseDown={(event) => {
                if (isComposerFocused && !hasCommentText) {
                  event.preventDefault();
                }
              }}
              onClick={
                isComposerFocused && !hasCommentText
                  ? closeComposer
                  : undefined
              }
              type={
                isComposerFocused && !hasCommentText ? "button" : "submit"
              }
              className="live-comment-composer__send absolute right-1 top-1/2 grid size-9 min-h-9 min-w-9 -translate-y-1/2 place-items-center rounded-full p-0 font-semibold"
              variant="secondary"
            >
              {isComposerFocused && !hasCommentText ? (
                <X aria-hidden="true" size={18} strokeWidth={2.2} />
              ) : (
                <Send aria-hidden="true" size={18} strokeWidth={2.2} />
              )}
              <span className="sr-only">
                {isComposerFocused && !hasCommentText ? "Close" : "Send"}
              </span>
            </Button>
          </div>
        </form>
        <div className="live-interaction-bar live-reaction-controls relative flex min-w-0 flex-wrap items-center justify-end gap-1.5">
          {REACTION_OPTIONS.filter(({ emoji }) => emoji === "🌹").map(({ emoji, label }) => {
            const count =
              emoji === "🌹" && roseCount !== null
                ? roseCount
                : reactions.filter((reaction) => reaction.emoji === emoji).length;

            return (
              <Button
                aria-label={`Send ${label} reaction`}
                className="live-action-button live-action-button--rose min-h-10 min-w-10 px-2"
                key={emoji}
                onClick={showGiftUnavailableNotice}
                title={`Send ${label} reaction`}
                type="button"
                variant="secondary"
              >
                <img alt="" className="live-rose-image" height="22" src={roseReactionImage} width="22" />
                <span className="live-action-label">Rose</span>
                {count > 0 && <span className="live-action-count text-xs text-muted">{count}</span>}
              </Button>
            );
          })}
          <Button
            aria-label="Gift support is not available yet"
            className="live-action-button live-action-button--gift min-h-10 min-w-10 px-2"
            onClick={showGiftUnavailableNotice}
            title="Gift support is not available yet."
            type="button"
            variant="secondary"
          >
            <img
              alt=""
              className="live-gift-image"
              height="24"
              src={giftIcon}
              width="24"
            />
            <span className="live-action-label">Gift</span>
          </Button>
          {shareControl}
        </div>
      </div>

      {actionNotice && (
        <p
          className="rounded-control border border-white/15 bg-white/[0.08] px-3 py-2 text-xs leading-5 text-white/80"
          role="status"
        >
          {actionNotice}
        </p>
      )}
      {actionError && (
        <p className="text-xs leading-5 text-red-100" role="alert">
          {actionError}
        </p>
      )}
    </section>
  );
}
