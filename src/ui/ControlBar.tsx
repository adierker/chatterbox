import { useEffect, useRef } from 'react';
import type ChatterboxPlugin from '../main';
import type { Session } from './useSession';
import { Icon } from './Icon';
import { ContextDrawer } from './ContextDrawer';
import { ParameterControls } from './ParameterControls';

export type Drawer = 'context' | 'parameters' | null;

interface ControlBarProps {
	plugin: ChatterboxPlugin;
	session: Session;
	drawer: Drawer;
	onDrawerChange: (drawer: Drawer) => void;
	onAttach: () => void;
	onHistory: () => void;
	onToggleNavigation: () => void;
	disabled: boolean;
}

/**
 * Label for the generation-settings button. Reasoning is the setting that
 * changes the character of a reply most, so it earns the button face:
 * "default" and "off" are genuinely different states and both need saying.
 */
function reasoningLabel(session: Session): string {
	const { reasoning, reasoningEffort } = session.parameters;
	if (reasoning === false) return 'Off';
	if (reasoning === true) return reasoningEffort ?? 'On';
	return 'Default';
}

/**
 * The single row of controls above the composer. Each control is one click
 * deep — the model is a plain dropdown, and everything else either opens its
 * own drawer or acts immediately. Nothing is nested inside anything else.
 */
export function ControlBar({
	plugin,
	session,
	drawer,
	onDrawerChange,
	onAttach,
	onHistory,
	onToggleNavigation,
	disabled,
}: ControlBarProps) {
	const { context } = session;
	const { showNavigation } = plugin.settings;
	const lastAttach = useRef(context.attachSeq);

	// Opening the drawer confirms that a drag or a picked file landed. It keys
	// off explicit attach actions, not the note count — otherwise loading a
	// chat with more notes than the last one would spring the drawer open.
	useEffect(() => {
		if (context.attachSeq !== lastAttach.current) {
			lastAttach.current = context.attachSeq;
			onDrawerChange('context');
		}
	}, [context.attachSeq, onDrawerChange]);

	const toggle = (next: Exclude<Drawer, null>) => {
		onDrawerChange(drawer === next ? null : next);
	};

	const attached = context.paths.length;

	return (
		<div className="chatterbox-controls">
			{drawer === 'context' && (
				<ContextDrawer context={context} onAttach={onAttach} />
			)}

			{drawer === 'parameters' && (
				<div className="chatterbox-drawer">
					<ParameterControls
						parameters={session.parameters}
						systemPrompt={session.systemPrompt}
						onSystemPromptChange={session.setSystemPrompt}
						model={session.model}
						effortOptions={plugin.settings.effortOptions}
						onChange={session.setParameters}
						onRestoreDefaults={session.resetParameters}
						onClear={session.clearParameters}
					/>
				</div>
			)}

			<div className="chatterbox-bar">
				<button
					onClick={session.newChat}
					disabled={
						session.messages.length === 0 &&
						context.paths.length === 0
					}
					aria-label="New chat"
					title="New chat"
				>
					<Icon name="file-plus" fallback="✎" />
				</button>

				<button
					className={`chatterbox-tab${drawer === 'context' ? ' chatterbox-active' : ''}`}
					onClick={() => {
						toggle('context');
					}}
					aria-expanded={drawer === 'context'}
					aria-label={`Attached notes: ${String(attached)}`}
					title="Attached notes"
				>
					<Icon name="paperclip" fallback="@" />
					{attached > 0 && attached}
					{context.missing.length > 0 && (
						<span
							className="chatterbox-warning-dot"
							title="A note is missing"
						>
							!
						</span>
					)}
				</button>

				{/* The dropdown lies unseen over a label of its own, because a
				    browser cuts a long choice off at the end, and the end of a
				    model's name is the part that tells versions apart. */}
				<div
					className={`dropdown chatterbox-model${disabled ? ' mod-disabled' : ''}`}
					title={session.model}
				>
					<span className="chatterbox-model-name">
						<span>{session.model}</span>
					</span>
					<select
						aria-label="Model"
						value={session.model}
						disabled={disabled}
						onChange={(event) => {
							session.setModel(event.target.value);
						}}
					>
						{plugin.settings.models.map((model) => (
							<option key={model} value={model}>
								{model}
							</option>
						))}
					</select>
				</div>

				<button
					className={`chatterbox-tab${drawer === 'parameters' ? ' chatterbox-active' : ''}`}
					onClick={() => {
						toggle('parameters');
					}}
					aria-expanded={drawer === 'parameters'}
					title={`Generation settings — reasoning ${reasoningLabel(session).toLowerCase()}`}
				>
					{reasoningLabel(session)}
				</button>

				<button
					onClick={onHistory}
					aria-label="Chat history"
					title="Chat history"
				>
					<Icon name="history" fallback="⏱" />
				</button>

				<button
					className={showNavigation ? '' : 'chatterbox-off'}
					onClick={onToggleNavigation}
					aria-pressed={showNavigation}
					aria-label="Navigation buttons"
					title={
						showNavigation
							? 'Hide the navigation buttons'
							: 'Show the navigation buttons'
					}
				>
					<Icon name="arrow-up-down" fallback="↕" />
				</button>
			</div>
		</div>
	);
}
