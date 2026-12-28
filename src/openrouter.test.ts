import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	buildRequestBody,
	extractDeltas,
	formatCost,
	formatDollars,
	parseBalance,
	parseSseBuffer,
} from './openrouter';

describe('buildRequestBody', () => {
	const base = { model: 'vendor/model-a', messages: [] };

	it('omits provider routing when the model is not pinned', () => {
		assert.equal('provider' in buildRequestBody(base), false);
	});

	it('sends the pin, with fallbacks disabled', () => {
		const body = buildRequestBody({
			...base,
			provider: { only: ['provider-a'], allow_fallbacks: false },
		});
		assert.deepEqual(body['provider'], {
			only: ['provider-a'],
			allow_fallbacks: false,
		});
	});

	it('always streams', () => {
		assert.equal(buildRequestBody(base)['stream'], true);
	});

	it('omits every parameter that is unset', () => {
		const body = buildRequestBody(base);
		for (const key of [
			'temperature',
			'top_p',
			'max_tokens',
			'reasoning',
		]) {
			assert.equal(key in body, false, `${key} should be absent`);
		}
	});

	it('leaves top_p absent rather than sending a default', () => {
		const body = buildRequestBody({
			...base,
			parameters: { temperature: 0.7 },
		});
		assert.equal(body['temperature'], 0.7);
		assert.equal('top_p' in body, false);
	});

	it('sends nothing about reasoning when it is unset', () => {
		// Unset leaves the provider's own behaviour alone.
		const body = buildRequestBody({
			...base,
			parameters: { reasoningEffort: 'high' },
		});
		assert.equal('reasoning' in body, false);
	});

	it('disables reasoning explicitly when off, ignoring any effort', () => {
		// Omitting the field would not switch off a model that reasons by
		// default, so off has to be said out loud.
		const body = buildRequestBody({
			...base,
			parameters: { reasoning: false, reasoningEffort: 'high' },
		});
		assert.deepEqual(body['reasoning'], { enabled: false });
	});

	it('sends the effort when reasoning is on', () => {
		const body = buildRequestBody({
			...base,
			parameters: { reasoning: true, reasoningEffort: 'high' },
		});
		assert.deepEqual(body['reasoning'], { effort: 'high' });
	});

	it('enables reasoning at the provider default when no effort is set', () => {
		const body = buildRequestBody({
			...base,
			parameters: { reasoning: true },
		});
		assert.deepEqual(body['reasoning'], { enabled: true });
	});

	it('omits the web tools unless search is on', () => {
		// Unset is off: search pulls in material the author never attached, so
		// it must never happen by omission.
		assert.equal('tools' in buildRequestBody(base), false);
		assert.equal(
			'tools' in
				buildRequestBody({ ...base, parameters: { webSearch: false } }),
			false,
		);
	});

	it('sends server tools, so the model writes its own queries', () => {
		// Not the `web` plugin: that searches for the last user message
		// verbatim, which turns "try now" into a search for "try now".
		const body = buildRequestBody({
			...base,
			parameters: { webSearch: true },
			webMaxResults: 5,
		});
		assert.deepEqual(body['tools'], [
			{
				type: 'openrouter:web_search',
				parameters: { max_results: 5 },
			},
			{ type: 'openrouter:web_fetch' },
		]);
	});

	it('leaves the result count to OpenRouter when none is given', () => {
		const body = buildRequestBody({ ...base, parameters: { webSearch: true } });
		assert.deepEqual(body['tools'], [
			{ type: 'openrouter:web_search' },
			{ type: 'openrouter:web_fetch' },
		]);
	});

	it('ignores the result count while search is off', () => {
		const body = buildRequestBody({ ...base, webMaxResults: 5 });
		assert.equal('tools' in body, false);
	});

	it('prepends the system message only when there is one', () => {
		const withSystem = buildRequestBody({ ...base, system: 'Be terse.' });
		assert.deepEqual(withSystem['messages'], [
			{ role: 'system', content: 'Be terse.' },
		]);
		assert.deepEqual(buildRequestBody({ ...base, system: null })['messages'], []);
	});

	it('sends only role and content, not internal message fields', () => {
		const body = buildRequestBody({
			...base,
			messages: [
				{
					id: 'a1',
					role: 'assistant',
					content: 'Hi',
					model: 'vendor/model-a',
					parameters: { temperature: 0.7 },
				},
			],
		});
		assert.deepEqual(body['messages'], [{ role: 'assistant', content: 'Hi' }]);
	});
});

describe('parseSseBuffer', () => {
	it('reads complete data lines', () => {
		const { events, rest } = parseSseBuffer('data: {"a":1}\ndata: {"a":2}\n');
		assert.deepEqual(events, ['{"a":1}', '{"a":2}']);
		assert.equal(rest, '');
	});

	it('holds back a partial trailing line', () => {
		const { events, rest } = parseSseBuffer('data: {"a":1}\ndata: {"par');
		assert.deepEqual(events, ['{"a":1}']);
		assert.equal(rest, 'data: {"par');
	});

	it('reassembles a payload split across two chunks', () => {
		const first = parseSseBuffer('data: {"choices":[{"delta":{"cont');
		assert.deepEqual(first.events, []);

		const second = parseSseBuffer(first.rest + 'ent":"hi"}}]}\n');
		assert.deepEqual(second.events, ['{"choices":[{"delta":{"content":"hi"}}]}']);
		assert.equal(second.rest, '');
	});

	it('skips the OPENROUTER PROCESSING keepalive comment', () => {
		const { events } = parseSseBuffer(
			': OPENROUTER PROCESSING\n\ndata: {"a":1}\n',
		);
		assert.deepEqual(events, ['{"a":1}']);
	});

	it('skips blank lines and non-data fields', () => {
		const { events } = parseSseBuffer(
			'\nevent: message\nid: 7\ndata: {"a":1}\n\n',
		);
		assert.deepEqual(events, ['{"a":1}']);
	});

	it('tolerates CRLF line endings', () => {
		const { events } = parseSseBuffer('data: {"a":1}\r\ndata: [DONE]\r\n');
		assert.deepEqual(events, ['{"a":1}', '[DONE]']);
	});

	it('returns the whole buffer as rest when no line is complete', () => {
		const { events, rest } = parseSseBuffer('data: partial');
		assert.deepEqual(events, []);
		assert.equal(rest, 'data: partial');
	});
});

describe('extractDeltas', () => {
	it('pulls out the content delta', () => {
		const payload = '{"choices":[{"delta":{"content":"Hello"}}]}';
		assert.deepEqual(extractDeltas(payload), [
			{ kind: 'content', text: 'Hello' },
		]);
	});

	it('pulls thinking out of reasoning_details', () => {
		const payload =
			'{"choices":[{"delta":{"reasoning_details":[{"type":"reasoning.text","text":"Let me"}]}}]}';
		assert.deepEqual(extractDeltas(payload), [
			{ kind: 'reasoning', text: 'Let me' },
		]);
	});

	it('reads a summary detail as thinking too', () => {
		const payload =
			'{"choices":[{"delta":{"reasoning_details":[{"type":"reasoning.summary","summary":"Weighing it"}]}}]}';
		assert.deepEqual(extractDeltas(payload), [
			{ kind: 'reasoning', text: 'Weighing it' },
		]);
	});

	it('skips encrypted details, which carry no readable text', () => {
		const payload =
			'{"choices":[{"delta":{"reasoning_details":[{"type":"reasoning.encrypted","data":"AQID"}]}}]}';
		assert.deepEqual(extractDeltas(payload), []);
	});

	it('keeps reasoning and content from one chunk in order', () => {
		const payload =
			'{"choices":[{"delta":{"reasoning_details":[{"type":"reasoning.text","text":"so"}],"content":"Yes"}}]}';
		assert.deepEqual(extractDeltas(payload), [
			{ kind: 'reasoning', text: 'so' },
			{ kind: 'content', text: 'Yes' },
		]);
	});

	it('falls back to the legacy reasoning string', () => {
		const payload = '{"choices":[{"delta":{"reasoning":"Hmm"}}]}';
		assert.deepEqual(extractDeltas(payload), [
			{ kind: 'reasoning', text: 'Hmm' },
		]);
	});

	it('falls back when the details array is present but empty', () => {
		// [] is truthy, so testing the array instead of what it yields drops
		// every reasoning delta from providers that send both fields.
		const payload =
			'{"choices":[{"delta":{"reasoning":"Hmm","reasoning_details":[]}}]}';
		assert.deepEqual(extractDeltas(payload), [
			{ kind: 'reasoning', text: 'Hmm' },
		]);
	});

	it('falls back when the details hold nothing readable', () => {
		const payload =
			'{"choices":[{"delta":{"reasoning":"Hmm","reasoning_details":[{"type":"reasoning.encrypted","data":"AQID"}]}}]}';
		assert.deepEqual(extractDeltas(payload), [
			{ kind: 'reasoning', text: 'Hmm' },
		]);
	});

	it('ignores the legacy field when details are present', () => {
		// A provider sending both would otherwise be counted twice.
		const payload =
			'{"choices":[{"delta":{"reasoning":"Hmm","reasoning_details":[{"type":"reasoning.text","text":"Hmm"}]}}]}';
		assert.deepEqual(extractDeltas(payload), [
			{ kind: 'reasoning', text: 'Hmm' },
		]);
	});

	it('returns nothing for a role-only opening chunk', () => {
		const payload = '{"choices":[{"delta":{"role":"assistant"}}]}';
		assert.deepEqual(extractDeltas(payload), []);
	});

	it('reads the cost, with or without a choice beside it', () => {
		const cost = [{ kind: 'cost', dollars: 0.0125 }];
		assert.deepEqual(
			extractDeltas('{"choices":[],"usage":{"cost":0.0125}}'),
			cost,
		);
		assert.deepEqual(
			extractDeltas('{"choices":[{"delta":{}}],"usage":{"cost":0.0125}}'),
			cost,
		);
	});

	it('returns nothing for usage that does not say what it cost', () => {
		for (const usage of ['{"total_tokens":12}', '{"cost":null}', 'null']) {
			assert.deepEqual(
				extractDeltas(`{"choices":[],"usage":${usage}}`),
				[],
			);
		}
	});


	it('throws with the message from a mid-stream error object', () => {
		const payload = '{"error":{"code":429,"message":"Rate limited"}}';
		assert.throws(() => extractDeltas(payload), /Rate limited/);
	});

	it('throws on a payload that is not JSON', () => {
		assert.throws(() => extractDeltas('<html>502</html>'), /Unreadable/);
	});
});

describe('why a reply ended', () => {
	it('reports a finish reason, keeping the text of its chunk', () => {
		const payload =
			'{"choices":[{"delta":{"content":"end."},"finish_reason":"length"}]}';
		assert.deepEqual(extractDeltas(payload), [
			{ kind: 'content', text: 'end.' },
			{ kind: 'finish', reason: 'length', native: null },
		]);
	});

	it('keeps the upstream provider wording alongside', () => {
		const payload =
			'{"choices":[{"delta":{},"finish_reason":"content_filter","native_finish_reason":"SAFETY"}]}';
		assert.deepEqual(extractDeltas(payload), [
			{ kind: 'finish', reason: 'content_filter', native: 'SAFETY' },
		]);
	});

	it('stays quiet while finish_reason is still null', () => {
		const payload =
			'{"choices":[{"delta":{"content":"mid"},"finish_reason":null}]}';
		assert.deepEqual(extractDeltas(payload), [
			{ kind: 'content', text: 'mid' },
		]);
	});
});

describe('parseBalance', () => {
	it('subtracts what was spent from what was bought', () => {
		const body = { data: { total_credits: 10, total_usage: 2.5 } };
		assert.equal(parseBalance(body), 7.5);
	});

	it('can go below zero', () => {
		const body = { data: { total_credits: 1, total_usage: 1.5 } };
		assert.equal(parseBalance(body), -0.5);
	});

	it('is null when a figure is missing or not a number', () => {
		for (const body of [
			null,
			{},
			{ data: {} },
			{ data: { total_credits: 10 } },
			{ data: { total_credits: '10', total_usage: 1 } },
		]) {
			assert.equal(parseBalance(body), null);
		}
	});
});

describe('formatDollars', () => {
	it('shows dollars and cents', () => {
		assert.equal(formatDollars(7.5), '$7.50');
		assert.equal(formatDollars(0), '$0.00');
	});

	it('puts the sign before the dollar, and never on zero', () => {
		assert.equal(formatDollars(-0.5), '-$0.50');
		assert.equal(formatDollars(-0.001), '$0.00');
	});
});

describe('formatCost', () => {
	it('never shows a charge as free', () => {
		assert.equal(formatCost(0), '$0.00');
		assert.equal(formatCost(0.0001), '<$0.01');
		assert.equal(formatCost(0.006), '$0.01');
		assert.equal(formatCost(1.5), '$1.50');
	});
});
