/**
 * Pure helpers for moving around a conversation: stepping between the user's
 * own messages, and finding text. Free of React and the DOM so they can be
 * tested without rendering.
 */

/** Space left above a message the view steps to, so it does not sit flush. */
export const STEP_PADDING = 8;
// Must exceed STEP_PADDING, or a step would find the message it just landed on.
const STEP_SLACK = 12;

/**
 * Where to scroll to reach the closest message starting above the current
 * position, given each message's offset from the top of the content. Null when
 * there is none.
 */
export function previousStop(
	tops: readonly number[],
	scrollTop: number,
): number | null {
	let found: number | null = null;
	for (const top of tops) {
		if (top < scrollTop - STEP_SLACK) found = top;
	}
	return found === null ? null : Math.max(0, found - STEP_PADDING);
}

/**
 * Where to scroll to reach the closest message starting below the current
 * position. Null when there is none, or when the view is already as far down
 * as it goes and so could not move there anyway.
 */
export function nextStop(
	tops: readonly number[],
	scrollTop: number,
	maxScrollTop: number,
): number | null {
	if (scrollTop >= maxScrollTop - 1) return null;
	const found = tops.find((top) => top > scrollTop + STEP_SLACK);
	return found === undefined
		? null
		: Math.min(maxScrollTop, found - STEP_PADDING);
}

/**
 * Start offsets of every case-insensitive occurrence of `query` in `text`.
 * Occurrences do not overlap.
 */
export function findOccurrences(text: string, query: string): number[] {
	if (query === '') return [];
	let haystack = text.toLowerCase();
	let needle = query.toLowerCase();
	// Lowercasing a few characters changes the string's length, which would
	// throw every offset after them off. Match exact case for such text.
	if (haystack.length !== text.length || needle.length !== query.length) {
		haystack = text;
		needle = query;
	}

	const found: number[] = [];
	let from = haystack.indexOf(needle);
	while (from !== -1) {
		found.push(from);
		from = haystack.indexOf(needle, from + needle.length);
	}
	return found;
}

/** Room kept between a revealed line and the edge of the view. */
export const REVEAL_MARGIN = 24;

/**
 * Where to scroll so a span of the content is visible, moving as little as
 * possible, or null when it already is. The margin gives way when the span
 * nearly fills the view, since asking for both would never settle.
 */
export function scrollToShow(
	top: number,
	bottom: number,
	scrollTop: number,
	viewHeight: number,
): number | null {
	const spare = Math.max(0, (viewHeight - (bottom - top)) / 2);
	const margin = Math.min(REVEAL_MARGIN, spare);

	if (top - margin < scrollTop) {
		const to = Math.max(0, top - margin);
		return to === scrollTop ? null : to;
	}
	if (bottom + margin > scrollTop + viewHeight) {
		return bottom + margin - viewHeight;
	}
	return null;
}

/** How far from the bottom of the conversation still counts as following it. */
export const FOLLOW_SLACK = 64;

/**
 * Whether the view should go on following the end after a scroll. Only moving
 * up and away from the end lets go of it. Content that grows leaves the view
 * far from the end too, without the reader having moved at all.
 */
export function keepsFollowing(
	following: boolean,
	distanceFromEnd: number,
	moved: number,
): boolean {
	if (distanceFromEnd < FOLLOW_SLACK) return true;
	return following && moved >= 0;
}
