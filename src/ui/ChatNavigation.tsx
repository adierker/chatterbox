import { KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react';
import { findOccurrences, nextStop, previousStop } from '../navigation';
import { Icon } from './Icon';

/** The moves the panel's commands can ask of the conversation view. */
export interface ChatNav {
	top: () => boolean;
	bottom: () => boolean;
	previous: () => boolean;
	next: () => boolean;
}

export type NavTarget = keyof ChatNav;

// Past this, the view counts as scrolled away from the top.
const TOP_SLACK = 16;

/** Offsets of the user's own messages from the top of the scrolled content. */
function userTops(container: HTMLElement): number[] {
	const origin = container.getBoundingClientRect().top - container.scrollTop;
	return Array.from(
		container.querySelectorAll<HTMLElement>(
			'.chatterbox-message.chatterbox-user',
		),
	).map((element) => element.getBoundingClientRect().top - origin);
}

function maxScrollTop(container: HTMLElement): number {
	return container.scrollHeight - container.clientHeight;
}

interface Stops {
	top: boolean;
	previous: boolean;
	next: boolean;
}

/**
 * Which moves are possible from where the view is now. Re-checked on scroll,
 * and whenever the content changes size — markdown renders after the fact,
 * and a streaming reply grows — so a button never offers a move that would do
 * nothing.
 */
export function useNavStops(container: HTMLElement | null) {
	const [stops, setStops] = useState<Stops>({
		top: false,
		previous: false,
		next: false,
	});

	const refresh = useCallback(() => {
		if (!container) return;
		const tops = userTops(container);
		const next: Stops = {
			top: container.scrollTop > TOP_SLACK,
			previous: previousStop(tops, container.scrollTop) !== null,
			next:
				nextStop(tops, container.scrollTop, maxScrollTop(container)) !==
				null,
		};
		setStops((previous) =>
			previous.top === next.top &&
			previous.previous === next.previous &&
			previous.next === next.next
				? previous
				: next,
		);
	}, [container]);

	useEffect(() => {
		if (!container) return;
		let frame = 0;
		const schedule = () => {
			if (frame !== 0) return;
			frame = window.requestAnimationFrame(() => {
				frame = 0;
				refresh();
			});
		};
		const mutations = new MutationObserver(schedule);
		mutations.observe(container, {
			childList: true,
			subtree: true,
			characterData: true,
		});
		const resizes = new ResizeObserver(schedule);
		resizes.observe(container);
		schedule();
		return () => {
			mutations.disconnect();
			resizes.disconnect();
			if (frame !== 0) window.cancelAnimationFrame(frame);
		};
	}, [container, refresh]);

	return { stops, refresh };
}

/** Moves for the stack and the commands, all relative to the live view. */
export function navMoves(
	container: HTMLElement | null,
	toBottom: () => void,
): ChatNav {
	return {
		top: () => {
			if (!container || container.scrollTop <= 0) return false;
			container.scrollTop = 0;
			return true;
		},
		bottom: () => {
			if (!container) return false;
			toBottom();
			return true;
		},
		previous: () => {
			if (!container) return false;
			const to = previousStop(userTops(container), container.scrollTop);
			if (to === null) return false;
			container.scrollTop = to;
			return true;
		},
		next: () => {
			if (!container) return false;
			const to = nextStop(
				userTops(container),
				container.scrollTop,
				maxScrollTop(container),
			);
			if (to === null) return false;
			container.scrollTop = to;
			return true;
		},
	};
}

/**
 * Round buttons in the corner of the conversation, always all four and always
 * in the same places. One that cannot move the view is disabled rather than
 * hidden: hiding it shifted the others into its spot, so a repeated tap at the
 * end of the list landed on a different button.
 */
export function NavStack({
	stops,
	atBottom,
	moves,
}: {
	stops: Stops;
	atBottom: boolean;
	moves: ChatNav;
}) {
	const buttons: { enabled: boolean; label: string; icon: string; fallback: string; move: () => boolean }[] = [
		{ enabled: stops.top, label: 'Scroll to the top', icon: 'chevrons-up', fallback: '⇈', move: moves.top },
		{ enabled: stops.previous, label: 'Previous message you sent', icon: 'chevron-up', fallback: '↑', move: moves.previous },
		{ enabled: stops.next, label: 'Next message you sent', icon: 'chevron-down', fallback: '↓', move: moves.next },
		{ enabled: !atBottom, label: 'Jump to latest', icon: 'chevrons-down', fallback: '⇊', move: moves.bottom },
	];
	return (
		<div className="chatterbox-nav">
			{buttons.map((button) => (
				<button
					key={button.icon}
					className="chatterbox-nav-button"
					aria-label={button.label}
					title={button.label}
					disabled={!button.enabled}
					onClick={() => {
						button.move();
					}}
				>
					<Icon name={button.icon} fallback={button.fallback} />
				</button>
			))}
		</div>
	);
}

// Enough for any real search; beyond it, highlighting itself gets slow.
const MAX_MATCHES = 2000;

/**
 * Every occurrence of the query in the conversation's message text. Thinking,
 * model labels and buttons are not message text, so they are not searched.
 */
function collectMatches(container: HTMLElement, query: string): Range[] {
	if (query === '') return [];
	const doc = container.ownerDocument;
	const matches: Range[] = [];
	for (const body of Array.from(
		container.querySelectorAll('.chatterbox-plain, .chatterbox-markdown'),
	)) {
		const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			for (const start of findOccurrences(node.nodeValue ?? '', query)) {
				const range = doc.createRange();
				range.setStart(node, start);
				range.setEnd(node, start + query.length);
				matches.push(range);
				if (matches.length >= MAX_MATCHES) return matches;
			}
		}
	}
	return matches;
}

/** Scrolls a match into view, unless it is already comfortably visible. */
function reveal(container: HTMLElement, match: Range): void {
	const rect = match.getBoundingClientRect();
	const box = container.getBoundingClientRect();
	if (rect.top >= box.top + 8 && rect.bottom <= box.bottom - 8) return;
	container.scrollTop += rect.top - box.top - container.clientHeight / 3;
}

/** The first match at or below the top of the view, so a search starts here. */
function firstVisible(container: HTMLElement, matches: Range[]): number {
	const top = container.getBoundingClientRect().top;
	const index = matches.findIndex(
		(match) => match.getBoundingClientRect().top >= top,
	);
	return index === -1 ? 0 : index;
}

const ALL_MATCHES = 'chatterbox-find';
const CURRENT_MATCH = 'chatterbox-find-current';

/**
 * Find in this conversation. Matches are highlighted through the CSS Custom
 * Highlight API, which marks ranges without touching the rendered messages —
 * wrapping matches in elements would fight React and Obsidian's renderer for
 * the same DOM. Where the API is missing, stepping still scrolls to each one.
 */
export function FindBar({
	container,
	request,
	onClose,
}: {
	container: HTMLElement | null;
	/** Changes on every request to open, so a repeat request refocuses. */
	request: number;
	onClose: () => void;
}) {
	const inputRef = useRef<HTMLInputElement>(null);
	const [query, setQuery] = useState('');
	const [matches, setMatches] = useState<Range[]>([]);
	const [index, setIndex] = useState(0);

	useEffect(() => {
		inputRef.current?.focus();
		inputRef.current?.select();
	}, [request]);

	// A new query starts from where the reader is. Changes to the content —
	// a reply streaming in, markdown finishing its render — only refresh the
	// matches, keeping the reader's place among them.
	useEffect(() => {
		if (!container) return;
		const found = collectMatches(container, query);
		setMatches(found);
		const start = firstVisible(container, found);
		setIndex(start);
		const first = found[start];
		if (first) reveal(container, first);
		if (query === '') return;

		let timer = 0;
		const observer = new MutationObserver(() => {
			window.clearTimeout(timer);
			timer = window.setTimeout(() => {
				setMatches(collectMatches(container, query));
			}, 150);
		});
		observer.observe(container, {
			childList: true,
			subtree: true,
			characterData: true,
		});
		return () => {
			observer.disconnect();
			window.clearTimeout(timer);
		};
	}, [container, query]);

	const current = matches.length === 0 ? -1 : Math.min(index, matches.length - 1);

	useEffect(() => {
		const win = container?.ownerDocument.defaultView;
		// Typed as always present, but absent on older mobile webviews. Its
		// map methods live in a lib this project does not load, hence the shape.
		const registry = win?.CSS.highlights as unknown as
			| {
					set: (name: string, highlight: Highlight) => void;
					delete: (name: string) => boolean;
			  }
			| undefined;
		if (!win || !registry) return;

		registry.set(ALL_MATCHES, new win.Highlight(...matches));
		const active = matches[current];
		if (active) registry.set(CURRENT_MATCH, new win.Highlight(active));
		else registry.delete(CURRENT_MATCH);

		return () => {
			registry.delete(ALL_MATCHES);
			registry.delete(CURRENT_MATCH);
		};
	}, [container, matches, current]);

	const step = (by: number) => {
		if (!container || matches.length === 0) return;
		const next = (current + by + matches.length) % matches.length;
		setIndex(next);
		const match = matches[next];
		if (match) reveal(container, match);
	};

	const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.key === 'Enter') {
			event.preventDefault();
			step(event.shiftKey ? -1 : 1);
		} else if (event.key === 'Escape') {
			event.preventDefault();
			onClose();
		}
	};

	return (
		<div className="chatterbox-find" role="search">
			<input
				ref={inputRef}
				type="search"
				className="chatterbox-find-input"
				placeholder="Find in this chat"
				aria-label="Find in this chat"
				value={query}
				onChange={(event) => {
					setQuery(event.target.value);
				}}
				onKeyDown={onKeyDown}
			/>
			<span className="chatterbox-find-count" aria-live="polite">
				{query === ''
					? ''
					: matches.length === 0
						? 'No matches'
						: `${current + 1} of ${matches.length}`}
			</span>
			<button
				aria-label="Previous match"
				title="Previous match (Shift+Enter)"
				disabled={matches.length === 0}
				onClick={() => {
					step(-1);
				}}
			>
				<Icon name="chevron-up" fallback="↑" />
			</button>
			<button
				aria-label="Next match"
				title="Next match (Enter)"
				disabled={matches.length === 0}
				onClick={() => {
					step(1);
				}}
			>
				<Icon name="chevron-down" fallback="↓" />
			</button>
			<button aria-label="Close find" title="Close (Esc)" onClick={onClose}>
				<Icon name="x" fallback="×" />
			</button>
		</div>
	);
}
