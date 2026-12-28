import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	TranscriptError,
	parseTranscript,
	repointParent,
	serializeTranscript,
} from './transcript';
import { Transcript } from './types';

const CANONICAL = `---
model: "vendor/model-a"
temperature: 0.7
top_p: 0.95
max_tokens: 4096
reasoning: true
reasoning_effort: high
web_search: true
system_prompt: "Standing instructions for this conversation."
context:
  - "Reference/Overview.md"
  - "Drafts/Section 07.md"
removed_context:
  - "Reference/Superseded.md"
created: 2024-03-12T15:23:19
forked_from: "Chatterbox/Section 07 review.md"
forked_at: 6
---

<!--msg:user id=a1b2c3-->

Does section 7 lose momentum in the middle?

<!--msg:assistant id=d4e5f6 model=vendor/model-a temperature=0.7 web_search=true-->

The middle section moves slowly, but that may be intentional.
`;

const MINIMAL = `---
model: "vendor/model-a"
created: 2024-03-12T15:23:19
---

<!--msg:user id=a1b2c3-->

Hello.
`;

describe('round trip', () => {
	it('reproduces a full file byte for byte', () => {
		assert.equal(
			serializeTranscript(parseTranscript(CANONICAL)),
			CANONICAL,
		);
	});

	it('reproduces a minimal file byte for byte', () => {
		assert.equal(serializeTranscript(parseTranscript(MINIMAL)), MINIMAL);
	});

	it('is stable across repeated cycles', () => {
		const once = serializeTranscript(parseTranscript(CANONICAL));
		const twice = serializeTranscript(parseTranscript(once));
		assert.equal(once, twice);
	});

	it('survives CRLF input', () => {
		const parsed = parseTranscript(CANONICAL.replace(/\n/g, '\r\n'));
		assert.equal(serializeTranscript(parsed), CANONICAL);
	});

	it('never writes streamed thinking to the file', () => {
		// Thinking is watched live and then dropped: it can outrun the reply,
		// and these files sync to every device.
		const parsed = parseTranscript(CANONICAL);
		const thinking = 'Reasoning that should never be saved.';
		const messages = parsed.messages.map((message) =>
			message.role === 'assistant'
				? { ...message, reasoning: thinking }
				: message,
		);

		const written = serializeTranscript({ ...parsed, messages });
		assert.equal(written.includes(thinking), false);
		assert.equal(written, CANONICAL);
	});
});

describe('parseTranscript', () => {
	it('reads metadata', () => {
		const { meta } = parseTranscript(CANONICAL);
		assert.equal(meta.model, 'vendor/model-a');
		assert.equal(meta.systemPrompt, 'Standing instructions for this conversation.');
		assert.deepEqual(meta.context, [
			'Reference/Overview.md',
			'Drafts/Section 07.md',
		]);
		assert.deepEqual(meta.removedContext, ['Reference/Superseded.md']);
		assert.equal(meta.forkedFrom, 'Chatterbox/Section 07 review.md');
		assert.equal(meta.forkedAt, 6);
	});

	it('reads parameters from frontmatter', () => {
		const { meta } = parseTranscript(CANONICAL);
		assert.deepEqual(meta.parameters, {
			temperature: 0.7,
			topP: 0.95,
			maxTokens: 4096,
			reasoning: true,
			reasoningEffort: 'high',
			webSearch: true,
		});
	});

	it('leaves unset parameters absent rather than defaulted', () => {
		const { meta } = parseTranscript(MINIMAL);
		assert.deepEqual(meta.parameters, {});
		assert.equal(meta.systemPrompt, null);
	});

	it('reads the per-message parameter stamp', () => {
		const { messages } = parseTranscript(CANONICAL);
		assert.equal(messages[1]?.model, 'vendor/model-a');
		assert.deepEqual(messages[1]?.parameters, {
			temperature: 0.7,
			webSearch: true,
		});
	});

	it('accepts hand-written unquoted values', () => {
		const handEdited = MINIMAL.replace(
			'model: "vendor/model-a"',
			'model: vendor/model-a',
		);
		assert.equal(parseTranscript(handEdited).meta.model, 'vendor/model-a');
	});

	it('keeps a hand-edited message body', () => {
		const edited = MINIMAL.replace('Hello.', 'Hello, and also this.');
		assert.equal(
			parseTranscript(edited).messages[0]?.content,
			'Hello, and also this.',
		);
	});

	it('drops a message that was deleted from the file', () => {
		const { messages } = parseTranscript(MINIMAL);
		assert.equal(messages.length, 1);
	});

	it('preserves multi-paragraph content', () => {
		const parsed = parseTranscript(
			MINIMAL.replace('Hello.', 'One.\n\nTwo.\n\nThree.'),
		);
		assert.equal(parsed.messages[0]?.content, 'One.\n\nTwo.\n\nThree.');
	});

	it('preserves markdown headings inside a message', () => {
		const parsed = parseTranscript(
			MINIMAL.replace('Hello.', '## A heading\n\nBody text.'),
		);
		assert.equal(parsed.messages[0]?.content, '## A heading\n\nBody text.');
	});
});

describe('user-edited replies', () => {
	const EDITED = `---
model: "vendor/model-a"
created: 2024-03-12T15:23:19
---

<!--msg:user id=a1b2c3-->

Hello.

<!--msg:assistant id=d4e5f6 model=vendor/model-a edited=true-->

Text supplied by the user.
`;

	it('round-trips the edited flag', () => {
		assert.equal(serializeTranscript(parseTranscript(EDITED)), EDITED);
	});

	it('marks the message so the transcript does not credit the model', () => {
		assert.equal(parseTranscript(EDITED).messages[1]?.edited, true);
	});

	it('leaves untouched replies unflagged', () => {
		assert.equal(parseTranscript(CANONICAL).messages[1]?.edited, undefined);
	});
});

describe('unknown frontmatter', () => {
	const withExtra = MINIMAL.replace(
		'created: 2024-03-12T15:23:19',
		'created: 2024-03-12T15:23:19\ncssclass: wide',
	);

	it('keeps keys it does not recognise', () => {
		assert.deepEqual(parseTranscript(withExtra).meta.unknown, [
			'cssclass: wide',
		]);
	});

	it('writes them back rather than discarding them', () => {
		assert.match(
			serializeTranscript(parseTranscript(withExtra)),
			/cssclass: wide/,
		);
	});
});

describe('failing loudly', () => {
	it('rejects a file with no frontmatter', () => {
		assert.throws(
			() => parseTranscript('<!--msg:user id=a-->\n\nHi\n'),
			TranscriptError,
		);
	});

	it('rejects unclosed frontmatter', () => {
		assert.throws(() => parseTranscript('---\nmodel: "x"\n'), TranscriptError);
	});

	it('rejects frontmatter with no model', () => {
		assert.throws(
			() => parseTranscript('---\ncreated: 2026-01-01\n---\n'),
			TranscriptError,
		);
	});

	it('rejects a delimiter with no id', () => {
		assert.throws(
			() => parseTranscript('---\nmodel: "x"\n---\n\n<!--msg:user-->\n\nHi\n'),
			/missing its id/,
		);
	});

	it('rejects an unknown role', () => {
		assert.throws(
			() =>
				parseTranscript(
					'---\nmodel: "x"\n---\n\n<!--msg:system id=a-->\n\nHi\n',
				),
			/Unknown message role/,
		);
	});

	it('rejects an unrecognised delimiter attribute', () => {
		assert.throws(
			() =>
				parseTranscript(
					'---\nmodel: "x"\n---\n\n<!--msg:user id=a bogus=1-->\n\nHi\n',
				),
			/Unrecognised attribute/,
		);
	});

	it('rejects content sitting before the first delimiter', () => {
		assert.throws(
			() =>
				parseTranscript(
					'---\nmodel: "x"\n---\n\nStray text.\n\n<!--msg:user id=a-->\n\nHi\n',
				),
			/before the first message delimiter/,
		);
	});

	it('rejects a non-numeric temperature', () => {
		assert.throws(
			() =>
				parseTranscript(
					'---\nmodel: "x"\ntemperature: warm\n---\n\n<!--msg:user id=a-->\n\nHi\n',
				),
			/must be a number/,
		);
	});

	it('refuses to write content that would corrupt the file', () => {
		const transcript: Transcript = {
			meta: {
				model: 'x',
				systemPrompt: null,
				context: [],
				removedContext: [],
				created: '2026-01-01',
				forkedFrom: null,
				forkedAt: null,
				starred: false,
				parameters: {},
				unknown: [],
			},
			messages: [
				{
					id: 'a',
					role: 'user',
					content: 'Look:\n<!--msg:assistant id=zz-->\nnot really',
				},
			],
		};
		assert.throws(() => serializeTranscript(transcript), /corrupt/);
	});
});

describe('repointParent', () => {
	const file = [
		'---',
		'model: "a/b"',
		'forked_from: "Chats/24-05-27 - Lighthouse.md"',
		'forked_at: 3',
		'---',
		'',
		'<!--msg:user id="u1"-->',
		'forked_from: "Chats/24-05-27 - Lighthouse.md"',
	].join('\n');

	it('changes only the forked_from line', () => {
		const next = repointParent(
			file,
			'Chats/24-05-27 - Lighthouse.md',
			'Chats/24-05-27/24-05-27 - Lighthouse.md',
		);
		assert.equal(
			next,
			file.replace(
				'forked_from: "Chats/24-05-27 - Lighthouse.md"\n',
				'forked_from: "Chats/24-05-27/24-05-27 - Lighthouse.md"\n',
			),
		);
		// The same text in a message is not frontmatter and is left alone.
		assert.ok(
			next?.endsWith('-->\nforked_from: "Chats/24-05-27 - Lighthouse.md"'),
		);
		assert.deepEqual(
			parseTranscript(next ?? '').meta.forkedFrom,
			'Chats/24-05-27/24-05-27 - Lighthouse.md',
		);
	});

	it('leaves chats with another parent, or none, alone', () => {
		assert.equal(repointParent(file, 'Chats/Other.md', 'x'), null);
		assert.equal(repointParent('---\nmodel: "a/b"\n---\n', 'a', 'b'), null);
	});

	it('keeps Windows line endings', () => {
		const crlf = file.replace(/\n/g, '\r\n');
		const next = repointParent(crlf, 'Chats/24-05-27 - Lighthouse.md', 'New.md');
		assert.ok(next?.includes('forked_from: "New.md"\r\nforked_at'));
	});
});

describe('starred', () => {
	const unstarred = serializeTranscript({
		meta: {
			model: 'a/b',
			systemPrompt: null,
			context: [],
			removedContext: [],
			created: '2026-01-01',
			forkedFrom: null,
			forkedAt: null,
			starred: false,
			parameters: {},
			unknown: [],
		},
		messages: [],
	});

	it('is left out of the file unless set', () => {
		assert.ok(!unstarred.includes('starred'));
		assert.equal(parseTranscript(unstarred).meta.starred, false);
	});

	it('round-trips when set', () => {
		const starred = serializeTranscript({
			...parseTranscript(unstarred),
			meta: { ...parseTranscript(unstarred).meta, starred: true },
		});
		assert.ok(starred.includes('\nstarred: true\n'));
		assert.equal(parseTranscript(starred).meta.starred, true);
		assert.equal(serializeTranscript(parseTranscript(starred)), starred);
	});
});

describe('cost', () => {
	const withCost = (cost: string) =>
		CANONICAL.replace(
			'model=vendor/model-a temperature',
			`model=vendor/model-a cost=${cost} temperature`,
		);

	it('round-trips, down to very small amounts', () => {
		for (const cost of ['0.0125', '0', '1.5', '3e-7']) {
			const file = withCost(cost);
			const transcript = parseTranscript(file);
			assert.equal(transcript.messages[1]?.cost, Number(cost));
			assert.equal(serializeTranscript(transcript), file);
		}
	});

	it('is absent, not zero, on a reply without one', () => {
		const reply = parseTranscript(CANONICAL).messages[1];
		assert.equal(reply !== undefined && 'cost' in reply, false);
	});

	it('rejects one that is not a number', () => {
		assert.throws(() => parseTranscript(withCost('cheap')), TranscriptError);
	});
});
