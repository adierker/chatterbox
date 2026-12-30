import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	dayFolderOf,
	UNTITLED,
	datePrefix,
	deriveTitle,
	existingDatePrefix,
	forkParentLabel,
	forkTitle,
	orderChats,
	sanitizeTitle,
	stripDatePrefix,
	uniqueTitle,
} from './titles';

describe('sanitizeTitle', () => {
	it('strips characters Obsidian rejects in note names', () => {
		assert.equal(
			sanitizeTitle('Section 7: draft? #wip [notes] | v2'),
			'Section 7 draft wip notes v2',
		);
	});

	it('strips path separators so a title cannot escape the folder', () => {
		// Separators go first, then the leading dots that are left behind.
		assert.equal(sanitizeTitle('../../etc/passwd'), 'etcpasswd');
	});

	it('removes a leading dot so the file is not hidden', () => {
		assert.equal(sanitizeTitle('.hidden'), 'hidden');
	});

	it('removes trailing dots and spaces, which break on Windows', () => {
		assert.equal(sanitizeTitle('Section 7. '), 'Section 7');
	});

	it('falls back when nothing usable is left', () => {
		assert.equal(sanitizeTitle('///'), UNTITLED);
		assert.equal(sanitizeTitle('   '), UNTITLED);
	});
});

describe('deriveTitle', () => {
	it('uses the first line of the first message', () => {
		assert.equal(
			deriveTitle('Does section 7 lose momentum?\n\nMore detail here.'),
			'Does section 7 lose momentum',
		);
	});

	it('collapses runs of whitespace', () => {
		assert.equal(deriveTitle('Too    many     spaces'), 'Too many spaces');
	});

	it('truncates on a word boundary', () => {
		const title = deriveTitle(
			'This is a very long opening question about the structure of section seven and its shape',
		);
		assert.ok(title.length <= 60);
		assert.ok(!title.endsWith(' '));
		assert.equal(
			title,
			'This is a very long opening question about the structure of',
		);
	});

	it('handles an empty message', () => {
		assert.equal(deriveTitle('   '), UNTITLED);
	});
});

describe('date prefixes', () => {
	it('formats as YY-MM-DD with a dash separator', () => {
		assert.equal(datePrefix(new Date(2024, 2, 16)), '24-03-16 - ');
	});

	it('pads single-digit months and days', () => {
		assert.equal(datePrefix(new Date(2026, 0, 5)), '26-01-05 - ');
	});

	it('sorts chronologically as plain text', () => {
		const dates = [
			datePrefix(new Date(2026, 11, 1)),
			datePrefix(new Date(2026, 0, 5)),
			datePrefix(new Date(2025, 5, 9)),
		];
		assert.deepEqual([...dates].sort(), [
			'25-06-09 - ',
			'26-01-05 - ',
			'26-12-01 - ',
		]);
	});

	it('strips a prefix, leaving an unprefixed title alone', () => {
		assert.equal(stripDatePrefix('24-03-16 - Pacing'), 'Pacing');
		assert.equal(stripDatePrefix('Pacing'), 'Pacing');
	});

	it('strips the older separator-less prefix too', () => {
		// Files written before the dash was added must not end up doubled.
		assert.equal(stripDatePrefix('24-03-16 Pacing'), 'Pacing');
	});

	it('does not mistake a date inside the title for a prefix', () => {
		assert.equal(
			stripDatePrefix('Notes on 24-03-16 timeline'),
			'Notes on 24-03-16 timeline',
		);
	});

	it('reports the prefix a file already carries', () => {
		assert.equal(existingDatePrefix('24-03-16 - Pacing'), '24-03-16 - ');
		assert.equal(existingDatePrefix('Pacing'), '');
	});

	it('keeps an old file\u2019s date but normalises its separator', () => {
		assert.equal(existingDatePrefix('24-03-16 Pacing'), '24-03-16 - ');
	});
});

describe('forkTitle', () => {
	it('dates a fork when it diverged, not when the parent started', () => {
		assert.equal(
			forkTitle('24-03-10 - Pacing', new Set(), '24-03-16 - '),
			'24-03-16 - Pacing (fork 2)',
		);
	});

	it('increments the parent fork counter while re-dating', () => {
		assert.equal(
			forkTitle('24-03-10 - Pacing (fork 2)', new Set(), '24-03-16 - '),
			'24-03-16 - Pacing (fork 3)',
		);
	});

	it('sorts a fork directly under its parent', () => {
		assert.equal(forkTitle('Review', new Set()), 'Review (fork 2)');
	});

	it('increments rather than nesting when forking a fork', () => {
		// Not "Review (fork 2) (fork 2)" — a lineage stays under one name.
		assert.equal(
			forkTitle('Review (fork 2)', new Set(['Review (fork 2)'])),
			'Review (fork 3)',
		);
	});

	it('skips names already taken', () => {
		assert.equal(
			forkTitle(
				'Review',
				new Set(['Review (fork 2)', 'Review (fork 3)']),
			),
			'Review (fork 4)',
		);
	});

	it('handles a parent whose title contains brackets', () => {
		assert.equal(
			forkTitle('Section 7 (draft)', new Set()),
			'Section 7 (draft) (fork 2)',
		);
	});
});

describe('uniqueTitle', () => {
	it('leaves a free title alone', () => {
		assert.equal(uniqueTitle('Review', new Set()), 'Review');
	});

	it('counts up past collisions', () => {
		assert.equal(
			uniqueTitle('Review', new Set(['Review', 'Review 2'])),
			'Review 3',
		);
	});
});

describe('forkParentLabel', () => {
	const CHILD = '24-05-27 - Lighthouse (fork 12)';

	it('names only the counter when the lineage is plain', () => {
		assert.equal(
			forkParentLabel(
				CHILD,
				'24-05-27 - Lighthouse (fork 11)',
			),
			'fork 11',
		);
	});

	it('calls an unnumbered parent the original', () => {
		assert.equal(
			forkParentLabel(CHILD, '24-05-27 - Lighthouse'),
			'the original',
		);
	});

	it('ignores a difference in date prefix', () => {
		// A fork is dated when it diverged, so parent and child rarely agree.
		assert.equal(
			forkParentLabel(
				CHILD,
				'24-03-16 - Lighthouse (fork 11)',
			),
			'fork 11',
		);
	});

	it('spells out a parent with an unrelated name', () => {
		// Here the short label would hide the only informative part.
		const parent = '24-05-27 - Something Else Entirely (fork 11)';
		assert.equal(forkParentLabel(CHILD, parent), parent);
	});

	it('spells out a renamed parent, counter or not', () => {
		const parent = '24-05-27 - Renamed By Hand';
		assert.equal(forkParentLabel(CHILD, parent), parent);
	});
});

describe('orderChats', () => {
	const order = (titles: [string, number?][]) =>
		orderChats(
			titles.map(([title, modified]) => ({
				title,
				modified: modified ?? 0,
			})),
		).map((chat) => chat.title);

	it('puts the newest day first, whatever was saved last', () => {
		assert.deepEqual(
			order([
				['24-05-20 - Older', 999],
				['24-05-27 - Newer', 1],
			]),
			['24-05-27 - Newer', '24-05-20 - Older'],
		);
	});

	it('orders forks by number, not as text, with the original last', () => {
		assert.deepEqual(
			order([
				['24-05-27 - Lighthouse'],
				['24-05-27 - Lighthouse (fork 2)'],
				['24-05-27 - Lighthouse (fork 12)'],
				['24-05-27 - Lighthouse (fork 11)'],
			]),
			[
				'24-05-27 - Lighthouse (fork 12)',
				'24-05-27 - Lighthouse (fork 11)',
				'24-05-27 - Lighthouse (fork 2)',
				'24-05-27 - Lighthouse',
			],
		);
	});

	it('puts the chat saved last at the top of its day', () => {
		assert.deepEqual(
			order([
				['24-05-27 - Alpha', 1],
				['24-05-27 - Bravo', 2],
				['24-05-27 - Charlie', 3],
			]),
			['24-05-27 - Charlie', '24-05-27 - Bravo', '24-05-27 - Alpha'],
		);
	});

	it('keeps forks with their original, placed by the latest save', () => {
		assert.deepEqual(
			order([
				['24-05-27 - Alpha', 1],
				['24-05-27 - Alpha (fork 2)', 9],
				['24-05-27 - Alpha (fork 3)', 2],
				['24-05-27 - Bravo', 5],
			]),
			[
				'24-05-27 - Alpha (fork 3)',
				'24-05-27 - Alpha (fork 2)',
				'24-05-27 - Alpha',
				'24-05-27 - Bravo',
			],
		);
	});

	it('goes by title for chats saved at the same moment', () => {
		assert.deepEqual(
			order([
				['24-05-27 - Zebra'],
				['24-05-27 - apple'],
				['24-05-27 - Mango (fork 3)'],
			]),
			[
				'24-05-27 - apple',
				'24-05-27 - Mango (fork 3)',
				'24-05-27 - Zebra',
			],
		);
	});

	it('sorts undated files below dated ones, newest modified first', () => {
		assert.deepEqual(
			order([
				['Untitled old', 1],
				['26-01-01 - Dated', 0],
				['Untitled new', 5],
			]),
			['26-01-01 - Dated', 'Untitled new', 'Untitled old'],
		);
	});
});

describe('dayFolderOf', () => {
	it('names the folder after the date prefix', () => {
		assert.equal(dayFolderOf('24-05-27 - Lighthouse (fork 12)'), '24-05-27');
		assert.equal(dayFolderOf('24-05-27 Old separator'), '24-05-27');
	});

	it('is empty for an undated title', () => {
		assert.equal(dayFolderOf('Untitled'), '');
	});
});
