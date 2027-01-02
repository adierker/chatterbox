import { KeyboardEvent, useEffect, useRef, useState } from 'react';
import { Platform } from 'obsidian';
import { ChatMessage } from '../types';
import { revealCaret } from './caret';

interface MessageEditorProps {
	message: ChatMessage;
	onSubmit: (content: string) => void;
	onCancel: () => void;
	/** Fired when the text takes focus, so open drawers can collapse. */
	onFocus: () => void;
}

/** The scrolling conversation an editor sits in. */
function scrollerOf(element: HTMLElement): HTMLElement | null {
	return element.closest<HTMLElement>('.chatterbox-messages');
}

/**
 * Editing a message in place (SPEC §4.4). Only the text is edited here. The
 * model and settings are the ones in the bar above the composer, read when the
 * edit is sent, so there is one place to change them and one answer to what a
 * resend will use.
 */
export function MessageEditor({
	message,
	onSubmit,
	onCancel,
	onFocus,
}: MessageEditorProps) {
	const [text, setText] = useState(message.content);
	const editorRef = useRef<HTMLDivElement>(null);
	const textareaRef = useRef<HTMLTextAreaElement>(null);

	const isReply = message.role === 'assistant';

	// Sized to the content, per SPEC §4.4. Runs on mount and on every change,
	// since the box has to keep pace with what is typed into it.
	const fitToContent = (textarea: HTMLTextAreaElement) => {
		// Measuring collapses the box for a moment, and a conversation that
		// is briefly shorter loses its place. Put back afterwards.
		const container = scrollerOf(textarea);
		const place = container?.scrollTop ?? 0;
		textarea.setCssProps({ '--chatterbox-editor-height': 'auto' });
		textarea.setCssProps({
			'--chatterbox-editor-height': `${String(textarea.scrollHeight)}px`,
		});
		if (container) container.scrollTop = place;
	};

	const reveal = () => {
		const editor = editorRef.current;
		const textarea = textareaRef.current;
		if (!editor || !textarea) return;
		const container = scrollerOf(textarea);
		if (container) revealCaret(container, editor, textarea);
	};

	useEffect(() => {
		const textarea = textareaRef.current;
		if (!textarea) return;

		fitToContent(textarea);
		textarea.focus();
		const end = textarea.value.length;
		textarea.setSelectionRange(end, end);
	}, []);

	// A phone's keyboard takes its space off the bottom of the conversation,
	// which leaves the box being typed in below the part still showing.
	useEffect(() => {
		const textarea = textareaRef.current;
		const container = textarea ? scrollerOf(textarea) : null;
		if (!Platform.isMobile || !textarea || !container) return;

		const resizes = new ResizeObserver(() => {
			if (textarea.ownerDocument.activeElement === textarea) reveal();
		});
		resizes.observe(container);
		return () => {
			resizes.disconnect();
		};
	}, []);

	const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		if (event.key === 'Escape') {
			event.preventDefault();
			onCancel();
		}
		if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
			event.preventDefault();
			onSubmit(text);
		}
	};

	return (
		<div className="chatterbox-editor" ref={editorRef}>
			<textarea
				ref={textareaRef}
				className="chatterbox-editor-text"
				value={text}
				onChange={(event) => {
					setText(event.target.value);
					fitToContent(event.target);
					if (Platform.isMobile) reveal();
				}}
				onKeyDown={onKeyDown}
				onFocus={onFocus}
			/>

			<div className="chatterbox-editor-actions">
				<button onClick={onCancel}>Cancel</button>
				<button
					className="mod-cta"
					onClick={() => {
						onSubmit(text);
					}}
				>
					{isReply ? 'Save' : 'Send'}
				</button>
			</div>

			<div className="chatterbox-hint">
				{isReply
					? 'Saving keeps your text, drops anything after it, and forks — the original reply stays on disk.'
					: 'Sends with the model and settings below. Drops everything after this message and forks; the original conversation stays on disk.'}
			</div>
		</div>
	);
}
