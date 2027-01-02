import { useLayoutEffect, useRef } from 'react';
import { MarkdownRenderer } from 'obsidian';
import { useObsidian } from './ObsidianContext';

/**
 * Renders markdown through Obsidian so code blocks, callouts and internal
 * links behave the same as they do in a note.
 *
 * Rendering takes a moment. What was on screen stays until it is done, because
 * a message that is briefly empty pulls everything below it up, and the reader
 * loses their place. `replacesPlainText` says the same text was just being
 * shown unrendered, so it goes on being shown until then.
 */
export function MarkdownContent({
	markdown,
	replacesPlainText,
}: {
	markdown: string;
	replacesPlainText: boolean;
}) {
	const { app, component } = useObsidian();
	const containerRef = useRef<HTMLDivElement>(null);

	// Before paint, so the plain text never blinks out in between.
	useLayoutEffect(() => {
		const container = containerRef.current;
		if (!container) return;

		if (replacesPlainText && container.childElementCount === 0) {
			container.createDiv({ cls: 'chatterbox-plain', text: markdown });
		}
		const previous = Array.from(container.children);
		const next = container.createDiv(
			'chatterbox-markdown chatterbox-rendering',
		);
		let wanted = true;
		let shown = false;

		const render = async () => {
			try {
				await MarkdownRenderer.render(app, markdown, next, '', component);
			} finally {
				if (wanted) {
					for (const element of previous) element.remove();
					next.removeClass('chatterbox-rendering');
					shown = true;
				}
			}
		};
		void render();

		return () => {
			wanted = false;
			if (!shown) next.remove();
		};
	}, [markdown, replacesPlainText, app, component]);

	return <div ref={containerRef} />;
}
