import { scrollToShow } from '../navigation';

/** Everything that decides where a line wraps, and so where the caret sits. */
const TEXT_STYLES = [
	'boxSizing',
	'width',
	'padding',
	'borderWidth',
	'borderStyle',
	'fontFamily',
	'fontSize',
	'fontStyle',
	'fontWeight',
	'letterSpacing',
	'lineHeight',
	'tabSize',
	'textIndent',
	'wordSpacing',
] as const;

/**
 * The caret's top and bottom, measured from the top of the textarea. The
 * browser will not say where a textarea's caret is, so the text up to it is
 * laid out in a hidden copy and measured there.
 */
function caretLine(textarea: HTMLTextAreaElement): {
	top: number;
	bottom: number;
} {
	const parent = textarea.parentElement;
	const view = textarea.ownerDocument.defaultView;
	if (!parent || !view) return { top: 0, bottom: textarea.offsetHeight };

	const style = view.getComputedStyle(textarea);
	const copy = parent.createDiv('chatterbox-caret-copy');
	copy.setCssStyles(
		Object.fromEntries(TEXT_STYLES.map((name) => [name, style[name]])),
	);
	copy.setText(textarea.value.slice(0, textarea.selectionEnd));
	const marker = copy.createSpan({ text: '\u200b' });
	const top = marker.offsetTop;
	const bottom = top + marker.offsetHeight;
	copy.remove();
	return { top, bottom };
}

/**
 * Scrolls the conversation just enough to show the message being edited: all
 * of the editor when it fits, otherwise the line being typed on.
 */
export function revealCaret(
	container: HTMLElement,
	editor: HTMLElement,
	textarea: HTMLTextAreaElement,
): void {
	const view = container.getBoundingClientRect();
	const whole = editor.getBoundingClientRect();
	const box = textarea.getBoundingClientRect();

	let top = whole.top - view.top;
	let bottom = whole.bottom - view.top;
	if (whole.height > container.clientHeight) {
		const caret = caretLine(textarea);
		top = box.top - view.top + caret.top;
		bottom = box.top - view.top + caret.bottom;
	}

	const to = scrollToShow(
		top + container.scrollTop,
		bottom + container.scrollTop,
		container.scrollTop,
		container.clientHeight,
	);
	if (to !== null) container.scrollTop = to;
}
