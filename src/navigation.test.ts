import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	REVEAL_MARGIN,
	STEP_PADDING,
	findOccurrences,
	keepsFollowing,
	nextStop,
	previousStop,
	scrollToShow,
} from './navigation';

const TOPS = [0, 400, 1200, 2000];

describe('previousStop', () => {
	it('goes to the closest message starting above the view', () => {
		assert.equal(previousStop(TOPS, 1500), 1200 - STEP_PADDING);
	});

	it('skips the message it just landed on', () => {
		const landed = 1200 - STEP_PADDING;
		assert.equal(previousStop(TOPS, landed), 400 - STEP_PADDING);
	});

	it('is null at the top', () => {
		assert.equal(previousStop(TOPS, 0), null);
	});

	it('never scrolls above the start', () => {
		assert.equal(previousStop([4], 300), 0);
	});
});

describe('nextStop', () => {
	it('goes to the closest message starting below the view', () => {
		assert.equal(nextStop(TOPS, 500, 3000), 1200 - STEP_PADDING);
	});

	it('skips the message it just landed on', () => {
		const landed = 1200 - STEP_PADDING;
		assert.equal(nextStop(TOPS, landed, 3000), 2000 - STEP_PADDING);
	});

	it('is null once the view is as low as it goes', () => {
		assert.equal(nextStop(TOPS, 1800, 1800), null);
	});

	it('stops at the bottom rather than past it', () => {
		assert.equal(nextStop(TOPS, 1300, 1500), 1500);
	});

	it('is null below the last message', () => {
		assert.equal(nextStop(TOPS, 2100, 3000), null);
	});
});

describe('findOccurrences', () => {
	it('finds every match, ignoring case', () => {
		assert.deepEqual(findOccurrences('The cat saw the Cat', 'cat'), [4, 16]);
	});

	it('does not overlap matches', () => {
		assert.deepEqual(findOccurrences('aaaa', 'aa'), [0, 2]);
	});

	it('finds nothing for an empty query', () => {
		assert.deepEqual(findOccurrences('anything', ''), []);
	});

	it('keeps offsets right when lowercasing would change the length', () => {
		const text = 'İstanbul and more';
		assert.deepEqual(findOccurrences(text, 'more'), [13]);
	});
});

describe('scrollToShow', () => {
	it('leaves the view alone when the span is already visible', () => {
		assert.equal(scrollToShow(500, 520, 400, 300), null);
	});

	it('scrolls down to a span the keyboard has covered', () => {
		assert.equal(
			scrollToShow(900, 920, 400, 300),
			920 + REVEAL_MARGIN - 300,
		);
	});

	it('scrolls up to a span above the view', () => {
		assert.equal(scrollToShow(200, 220, 400, 300), 200 - REVEAL_MARGIN);
	});

	it('never asks for less than the top', () => {
		assert.equal(scrollToShow(5, 25, 100, 300), 0);
		assert.equal(scrollToShow(5, 25, 0, 300), null);
	});

	it('settles after one move even when the span fills the view', () => {
		const to = scrollToShow(900, 1190, 400, 300);
		assert.equal(to, 895);
		assert.equal(scrollToShow(900, 1190, 895, 300), null);
	});
});

describe('keepsFollowing', () => {
	it('lets go when the reader moves up and away from the end', () => {
		assert.equal(keepsFollowing(true, 300, -300), false);
	});

	it('holds on when the content grew and the view did not move', () => {
		assert.equal(keepsFollowing(true, 300, 0), true);
	});

	it('takes hold again at the end', () => {
		assert.equal(keepsFollowing(false, 10, 200), true);
	});

	it('does not take hold part of the way down', () => {
		assert.equal(keepsFollowing(false, 300, 200), false);
	});
});
