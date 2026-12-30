/**
 * Chat titles. The filename is the title (there is no separate title field in
 * frontmatter), so these have to produce something both readable and legal as
 * a vault filename. Pure, so the sanitising rules are testable.
 */

const MAX_LENGTH = 60;
export const UNTITLED = 'Untitled chat';

/** Illegal in Obsidian note names, or in filenames on at least one platform. */
const ILLEGAL = /[\\/:*?"<>|#^[\]]/g;

export function sanitizeTitle(title: string): string {
	const cleaned = title
		.replace(ILLEGAL, '')
		.replace(/\s+/g, ' ')
		// A leading dot hides the file; trailing dots and spaces break Windows.
		.replace(/^\.+/, '')
		.trim()
		.replace(/[. ]+$/, '');

	return cleaned === '' ? UNTITLED : cleaned;
}

/** Derives a chat title from the first user message (SPEC §4.5). */
export function deriveTitle(firstMessage: string): string {
	const firstLine = firstMessage.trim().split('\n')[0] ?? '';
	const collapsed = firstLine.replace(/\s+/g, ' ').trim();

	if (collapsed.length <= MAX_LENGTH) return sanitizeTitle(collapsed);

	// Cut on a word boundary so titles do not end mid-word.
	const clipped = collapsed.slice(0, MAX_LENGTH);
	const lastSpace = clipped.lastIndexOf(' ');
	return sanitizeTitle(
		lastSpace > 20 ? clipped.slice(0, lastSpace) : clipped,
	);
}

/** YY-MM-DD, so the folder sorts chronologically rather than by whatever the
 * first message happened to say. */
// The separator is optional when matching so files written before it was
// added still strip and re-prefix correctly rather than doubling up.
const DATE_PREFIX = /^(\d{2})-(\d{2})-(\d{2}) (?:- )?/;

export function datePrefix(date: Date = new Date()): string {
	const pad = (value: number) => String(value).padStart(2, '0');
	const stamp = `${pad(date.getFullYear() % 100)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
	return `${stamp} - `;
}

export function stripDatePrefix(title: string): string {
	return title.replace(DATE_PREFIX, '');
}

/**
 * The prefix a file already carries, re-rendered in the current format, or ''
 * if it has none. Keeps the original date while normalising the separator.
 */
export function existingDatePrefix(title: string): string {
	const match = DATE_PREFIX.exec(title);
	return match ? `${match[1]}-${match[2]}-${match[3]} - ` : '';
}

/** The day folder a chat belongs in, e.g. "24-05-27", or '' if undated. */
export function dayFolderOf(title: string): string {
	const match = DATE_PREFIX.exec(title);
	return match ? `${match[1]}-${match[2]}-${match[3]}` : '';
}

const FORK_SUFFIX = /^(.*) \(fork (\d+)\)$/;

/**
 * Names a fork so it sorts directly under its parent. Forking a fork
 * increments the existing counter rather than nesting, keeping a whole
 * lineage clustered under one base name — exact parentage lives in
 * frontmatter, not the filename.
 */
export function forkTitle(
	parentTitle: string,
	taken: ReadonlySet<string>,
	prefix = '',
): string {
	// The parent's date is dropped: a fork is dated when it diverged, not when
	// the conversation it came from started.
	const stem = stripDatePrefix(parentTitle);
	const match = FORK_SUFFIX.exec(stem);
	const base = match?.[1] ?? stem;
	const start = match?.[2] === undefined ? 2 : Number(match[2]) + 1;

	for (let counter = start; ; counter += 1) {
		const candidate = `${prefix}${base} (fork ${String(counter)})`;
		if (!taken.has(candidate)) return candidate;
	}
}

/**
 * How to refer to a fork's parent in the history list. Forks share their
 * parent's whole name but for the counter, so spelling the parent out put two
 * near-identical titles on one row, differing only in a number — which read as
 * the row contradicting itself rather than as lineage.
 *
 * Falls back to the full name when the lineage is not obvious from the titles,
 * which is the case a short label would actually hide something.
 */
export function forkParentLabel(
	childTitle: string,
	parentTitle: string,
): string {
	const childStem = stripDatePrefix(childTitle);
	const parentStem = stripDatePrefix(parentTitle);

	const childBase = FORK_SUFFIX.exec(childStem)?.[1] ?? childStem;
	const parentMatch = FORK_SUFFIX.exec(parentStem);
	const parentBase = parentMatch?.[1] ?? parentStem;

	if (childBase !== parentBase) return parentTitle;

	const counter = parentMatch?.[2];
	return counter === undefined ? 'the original' : `fork ${counter}`;
}

// Built once: making one per comparison is most of the cost of sorting a large
// folder.
const byName = new Intl.Collator(undefined, {
	numeric: true,
	sensitivity: 'base',
});

/**
 * Chats in history order. The date prefix is the day a chat began or diverged,
 * which never changes, unlike a file's modified time, which moves whenever a
 * chat is saved for any reason. So days come first, newest at the top, and the
 * modified time only decides the order within one: the chat saved last leads.
 * A chat and its forks from the same day stay together, placed by whichever
 * was saved last, newest fork first and the original last. Files without a
 * prefix have nothing to go on but modified time, and go below everything
 * dated.
 */
export function orderChats<T extends { title: string; modified: number }>(
	chats: readonly T[],
): T[] {
	const keyed = chats.map((chat) => ({ chat, ...sortKey(chat.title) }));

	const familyOf = (key: { date: string; base: string }) =>
		`${key.date} ${key.base.toLowerCase()}`;
	const lastSaved = new Map<string, number>();
	for (const entry of keyed) {
		const family = familyOf(entry);
		lastSaved.set(
			family,
			Math.max(lastSaved.get(family) ?? 0, entry.chat.modified),
		);
	}

	return keyed
		.sort((a, b) => {
			if (a.date === '' || b.date === '') {
				if (a.date !== b.date) return a.date === '' ? 1 : -1;
				return b.chat.modified - a.chat.modified;
			}
			if (a.date !== b.date) return a.date < b.date ? 1 : -1;
			const saved =
				(lastSaved.get(familyOf(b)) ?? 0) -
				(lastSaved.get(familyOf(a)) ?? 0);
			if (saved !== 0) return saved;
			// Saved at the same moment: by name, which also keeps two such
			// families from interleaving.
			const bases = byName.compare(a.base, b.base);
			if (bases !== 0) return bases;
			return b.fork - a.fork;
		})
		.map((entry) => entry.chat);
}

function sortKey(title: string): { date: string; base: string; fork: number } {
	const date = existingDatePrefix(title);
	const stem = stripDatePrefix(title);
	const match = FORK_SUFFIX.exec(stem);
	return {
		date,
		base: match?.[1] ?? stem,
		fork: match?.[2] === undefined ? 0 : Number(match[2]),
	};
}

/** Appends a counter until the name is free, e.g. "Pacing 2". */
export function uniqueTitle(title: string, taken: ReadonlySet<string>): string {
	if (!taken.has(title)) return title;

	for (let suffix = 2; ; suffix += 1) {
		const candidate = `${title} ${String(suffix)}`;
		if (!taken.has(candidate)) return candidate;
	}
}
