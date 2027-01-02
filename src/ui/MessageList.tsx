import {
	RefObject,
	useCallback,
	useEffect,
	useRef,
	useState,
} from 'react';
import { Notice } from 'obsidian';
import { ChatMessage } from '../types';
import { INCOMPLETE, formatCost, formatDollars } from '../openrouter';
import { MarkdownContent } from './MarkdownContent';
import { MessageEditor } from './MessageEditor';
import { FOLLOW_SLACK, keepsFollowing } from '../navigation';
import { Icon } from './Icon';
import type { RewindRequest } from './useSession';
import type { Balance } from './useBalance';
import {
	ChatNav,
	FindBar,
	NavStack,
	navMoves,
	useNavStops,
} from './ChatNavigation';

interface MessageListProps {
	/** Controlled by the panel so commands can open an editor too. */
	editingId: string | null;
	onEditingChange: (id: string | null) => void;
	messages: ChatMessage[];
	streamingId: string | null;
	balance: Balance;
	onEditorFocus: () => void;
	/** Whether the navigation buttons are on screen. */
	showNavigation: boolean;
	onRewind: (request: RewindRequest) => void;
	/** Filled in here so the panel's commands can move the view. */
	navRef: RefObject<ChatNav | null>;
	findOpen: boolean;
	/** Changes on every request to open find. */
	findRequest: number;
	onFindClose: () => void;
}

export function MessageList({
	editingId,
	onEditingChange,
	messages,
	streamingId,
	balance,
	onEditorFocus,
	showNavigation,
	onRewind,
	navRef,
	findOpen,
	findRequest,
	onFindClose,
}: MessageListProps) {
	const scrollRef = useRef<HTMLDivElement | null>(null);
	// The same element as state, so the observers below attach when the list
	// first appears — an empty chat renders no scroll container at all.
	const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
	const attachScroll = useCallback((element: HTMLDivElement | null) => {
		scrollRef.current = element;
		setScrollEl(element);
	}, []);
	// Whether the view is following the bottom. A ref as well as state because
	// the scroll effect reads it without wanting to re-run when it changes.
	const followingRef = useRef(true);
	const [following, setFollowing] = useState(true);
	const countRef = useRef(messages.length);

	const setFollow = (value: boolean) => {
		if (followingRef.current === value) return;
		followingRef.current = value;
		setFollowing(value);
	};

	// Where the view last was, to tell the reader moving from content growing.
	const lastTopRef = useRef(0);
	const pinToEnd = useCallback((element: HTMLElement) => {
		element.scrollTop = element.scrollHeight;
		lastTopRef.current = element.scrollTop;
	}, []);

	/**
	 * Follows the end as it moves, unless the reader has just moved up. New
	 * text can arrive before the browser reports that they did.
	 */
	const followEnd = useCallback(
		(element: HTMLElement) => {
			if (!followingRef.current) return;
			const moved = element.scrollTop - lastTopRef.current;
			if (keepsFollowing(true, distanceFromBottom(element), moved)) {
				pinToEnd(element);
			}
		},
		[pinToEnd],
	);

	const { stops, refresh } = useNavStops(scrollEl);

	// The end also moves when nothing was said: a panel opens, the keyboard
	// comes up, a finished reply is drawn as markdown. Someone at the end stays
	// at the end through all of it, and anyone further up is left alone.
	const editing = editingId !== null;
	useEffect(() => {
		if (!scrollEl || editing) return;
		const resizes = new ResizeObserver(() => {
			followEnd(scrollEl);
		});
		const watch = () => {
			resizes.disconnect();
			resizes.observe(scrollEl);
			for (const child of Array.from(scrollEl.children)) {
				resizes.observe(child);
			}
		};
		const additions = new MutationObserver(watch);
		additions.observe(scrollEl, { childList: true });
		watch();
		return () => {
			additions.disconnect();
			resizes.disconnect();
		};
	}, [scrollEl, editing, followEnd]);

	/**
	 * Opening a finished reply's thinking grows the chat right where the reader
	 * is looking, so the view holds still for it instead of going to the end.
	 */
	const onThinkingClick = () => {
		if (streamingId === null) setFollow(false);
	};
	const onThinkingToggled = () => {
		const element = scrollRef.current;
		if (element && streamingId === null) {
			setFollow(distanceFromBottom(element) < FOLLOW_SLACK);
		}
	};

	/**
	 * Follow new output only while the reader is already at the bottom. A long
	 * reply should be readable from the top while the rest of it streams in,
	 * which is impossible if every token yanks the view back down.
	 */
	const onScroll = () => {
		const element = scrollRef.current;
		if (!element) return;

		const moved = element.scrollTop - lastTopRef.current;
		lastTopRef.current = element.scrollTop;
		setFollow(
			keepsFollowing(
				followingRef.current,
				distanceFromBottom(element),
				moved,
			),
		);
		refresh();
	};

	useEffect(() => {
		const element = scrollRef.current;
		if (!element || editingId !== null) return;

		// A new message — sending, or a rewind landing — means the reader
		// acted, so resume following even if they had scrolled away.
		if (messages.length !== countRef.current) {
			countRef.current = messages.length;
			followingRef.current = true;
			setFollowing(true);
			pinToEnd(element);
			return;
		}

		followEnd(element);
	}, [messages, editingId, pinToEnd, followEnd]);

	// An edit target that vanished (a rewind landed) must not stay open.
	useEffect(() => {
		if (editingId !== null && !messages.some((m) => m.id === editingId)) {
			onEditingChange(null);
		}
	}, [messages, editingId, onEditingChange]);

	const jumpToLatest = () => {
		const element = scrollRef.current;
		if (!element) return;
		pinToEnd(element);
		setFollow(true);
	};
	const moves = navMoves(scrollEl, jumpToLatest);

	useEffect(() => {
		navRef.current = moves;
	});
	useEffect(
		() => () => {
			navRef.current = null;
		},
		[navRef],
	);

	if (messages.length === 0) {
		return (
			<div className="chatterbox-messages chatterbox-empty">
				<p>Nothing here yet.</p>
			</div>
		);
	}

	return (
		<div
			className={`chatterbox-message-area${showNavigation ? ' chatterbox-has-nav' : ''}`}
		>
			{findOpen && (
				<FindBar
					container={scrollEl}
					request={findRequest}
					onClose={onFindClose}
				/>
			)}
			<div
				className="chatterbox-messages"
				ref={attachScroll}
				onScroll={onScroll}
			>
			{messages.map((message, index) => (
				<div
					key={message.id}
					className={`chatterbox-message chatterbox-${message.role}`}
				>
					{message.role === 'assistant' && (
						<div className="chatterbox-message-model">
							{message.model}
							{message.edited === true && ' · edited by you'}
						</div>
					)}

					{editingId === message.id ? (
						<MessageEditor
							message={message}
							onFocus={onEditorFocus}
							onCancel={() => {
								onEditingChange(null);
							}}
							onSubmit={(content) => {
								onEditingChange(null);
								onRewind({
									messageId: message.id,
									mode: 'edit',
									content,
								});
							}}
						/>
					) : (
						<>
							{/*
							  * Open while it is thinking, closed once the
							  * reply starts. Reasoning almost always finishes
							  * before the first word of the answer, so a block
							  * that stays shut is shut for the whole of it.
							  */}
							<Reasoning
								text={message.reasoning}
								thinking={
									message.id === streamingId &&
									message.content === ''
								}
								onClick={onThinkingClick}
								onToggled={onThinkingToggled}
							/>
							<Body
								message={message}
								streaming={message.id === streamingId}
							/>
							{message.id !== streamingId && (
								<Finish finish={message.finish} />
							)}
							{message.id !== streamingId && (
								<div className="chatterbox-message-actions">
									{message.role === 'assistant' && (
										<Money
											cost={message.cost}
											balance={
												index === messages.length - 1
													? balance
													: null
											}
										/>
									)}
									<CopyButton text={message.content} />
									<button
										aria-label="Edit this message"
										title="Edit"
										onClick={() => {
											onEditingChange(message.id);
										}}
									>
										<Icon name="pencil" fallback="✎" />
									</button>
									{message.role === 'assistant' && (
										<button
											aria-label="Regenerate this reply"
											title="Regenerate"
											onClick={() => {
												onRewind({
													messageId: message.id,
													mode: 'regenerate',
												});
											}}
										>
											<Icon
												name="rotate-ccw"
												fallback="↻"
											/>
										</button>
									)}
								</div>
							)}
						</>
					)}
				</div>
			))}
			</div>

			{showNavigation && (
				<NavStack stops={stops} atBottom={following} moves={moves} />
			)}
		</div>
	);
}

/**
 * The model's thinking, streamed in live. A plain <details>, so it is closed
 * on arrival and openable at any point without this component holding any
 * state — including while the text is still coming in.
 *
 * Rendered as preformatted text rather than markdown: thinking is a draft, and
 * a stray heading or half-written list mid-stream would reflow the panel under
 * whatever is being read.
 */
function Reasoning({
	text,
	thinking,
	onClick,
	onToggled,
}: {
	text: string | undefined;
	thinking: boolean;
	/** Just before the reader opens or closes it, and just after. */
	onClick: () => void;
	onToggled: () => void;
}) {
	// null means "follow the stream"; true or false is the reader overriding it.
	const [override, setOverride] = useState<boolean | null>(null);
	const open = override ?? thinking;
	// Every hook runs before the early return below, or the hook count would
	// change on the render where thinking first arrives.
	const trace = useStickToBottom(open && thinking);

	if (text === undefined || text === '') return null;

	return (
		<details
			className="chatterbox-reasoning"
			open={open}
			onToggle={(event) => {
				// This fires for programmatic changes too, where the element
				// already agrees with `open`. Only a disagreement is a click.
				const next = event.currentTarget.open;
				if (next === open) return;
				setOverride(next);
				onToggled();
			}}
		>
			<summary onClick={onClick}>Thinking</summary>
			{/* Kept on one line: this is a <pre>, and stray indentation in the
			    markup would be part of the text. */}
			<pre ref={trace.ref} onScroll={trace.onScroll}>{text}</pre>
		</details>
	);
}

/**
 * Counts up while nothing has arrived. Some providers send absolutely nothing
 * until the model has finished thinking — half a minute of it is normal at a
 * high effort — and a motionless ellipsis through all of that is
 * indistinguishable from a request that has died.
 */
function Waiting() {
	const [seconds, setSeconds] = useState(0);

	useEffect(() => {
		// Window-qualified so a panel in a pop-out uses its own timers.
		const id = window.setInterval(() => {
			setSeconds((previous) => previous + 1);
		}, 1000);
		return () => {
			window.clearInterval(id);
		};
	}, []);

	// Silent for the first moment, so a quick reply does not flash a counter.
	return (
		<span className="chatterbox-waiting">
			{seconds < 2 ? '…' : `… ${String(seconds)}s`}
		</span>
	);
}

/** Plain words for why a reply stopped early, with the raw code kept. */
function finishText(reason: string, native: string | null): string {
	const detail = native !== null && native !== reason ? ` (${native})` : '';

	switch (reason) {
		case INCOMPLETE:
			return 'The connection closed before the reply finished. Nothing said why — the text above is as far as it got.';
		case 'length':
			return `Stopped at the token limit — raise it in the gear panel to continue${detail}.`;
		case 'content_filter':
			return `The provider stopped this reply${detail}. Try another provider, or block this one in settings.`;
		case 'error':
			return `The provider reported an error mid-reply${detail}.`;
		default:
			return `Stopped early: ${reason}${detail}.`;
	}
}

function Finish({
	finish,
}: {
	finish: { reason: string; native: string | null } | undefined;
}) {
	if (finish === undefined) return null;
	return (
		<div className="chatterbox-finish">
			{finishText(finish.reason, finish.native)}
		</div>
	);
}

/**
 * What a reply cost and, under the latest one, what is left on the account.
 * Only there because it describes now, not the reply it sits under.
 */
function Money({
	cost,
	balance,
}: {
	cost: number | undefined;
	balance: Balance | null;
}) {
	const left = balance?.left ?? null;
	if (cost === undefined && left === null) return null;

	return (
		<div className="chatterbox-money">
			{cost !== undefined && (
				<span title="What OpenRouter charged for this reply, including everything sent with it">
					{formatCost(cost)} this reply
				</span>
			)}
			{left !== null && (
				<button
					title="Left on your OpenRouter account. Click to check again."
					onClick={balance?.refresh}
				>
					{formatDollars(left)} left
				</button>
			)}
		</div>
	);
}

function distanceFromBottom(element: HTMLElement): number {
	return element.scrollHeight - element.scrollTop - element.clientHeight;
}

/**
 * Tighter inside the thinking box, which is a fraction of the panel's height:
 * 64px there is several lines, so nudging up a line or two would not release
 * the pin and the text would keep racing away.
 */
const TRACE_FOLLOW_SLACK = 16;

/**
 * Keeps a scrolling box pinned to its newest line while `active`, until the
 * reader scrolls up. The trace outgrows its box almost immediately, so without
 * the pin the visible part stops changing and looks frozen — but with an
 * unconditional pin it scrolls far too fast to read. Scrolling back to the
 * bottom resumes following.
 */
function useStickToBottom(active: boolean) {
	const ref = useRef<HTMLPreElement>(null);
	const followingRef = useRef(true);

	useEffect(() => {
		const element = ref.current;
		if (element && active && followingRef.current) {
			element.scrollTop = element.scrollHeight;
		}
	});

	// Pinning scrolls too, which lands at a distance of zero and so reads as
	// still following. Only the reader's own scrolling moves it away.
	const onScroll = () => {
		const element = ref.current;
		if (element) {
			followingRef.current =
				distanceFromBottom(element) < TRACE_FOLLOW_SLACK;
		}
	};

	return { ref, onScroll };
}

/**
 * Copies a message's text. Confirms by swapping to a tick rather than firing a
 * Notice, which would be heavy for something done repeatedly.
 */
function CopyButton({ text }: { text: string }) {
	const [copied, setCopied] = useState(false);
	const timer = useRef<number | null>(null);

	useEffect(() => {
		return () => {
			if (timer.current !== null) window.clearTimeout(timer.current);
		};
	}, []);

	const copy = () => {
		navigator.clipboard.writeText(text).then(
			() => {
				setCopied(true);
				if (timer.current !== null) window.clearTimeout(timer.current);
				timer.current = window.setTimeout(() => {
					setCopied(false);
				}, 1500);
			},
			() => {
				new Notice('Chatterbox: could not write to the clipboard.');
			},
		);
	};

	return (
		<button
			aria-label="Copy this message"
			title={copied ? 'Copied' : 'Copy'}
			onClick={copy}
		>
			<Icon
				name={copied ? 'check' : 'copy'}
				fallback={copied ? '✓' : '⧉'}
			/>
		</button>
	);
}

function Body({
	message,
	streaming,
}: {
	message: ChatMessage;
	streaming: boolean;
}) {
	// Whether this reply came in while on screen, rather than from a file.
	const [arrivedLive] = useState(streaming);

	if (streaming || message.role === 'user') {
		// Plain text while streaming: re-running MarkdownRenderer on every
		// token is too expensive for a long response. It renders as markdown
		// once the stream finishes.
		return (
			<div className="chatterbox-plain">
				{message.content}
				{streaming && message.content === '' && <Waiting />}
			</div>
		);
	}

	return (
		<MarkdownContent
			markdown={message.content}
			replacesPlainText={arrivedLive}
		/>
	);
}
