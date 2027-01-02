import { DragEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Notice, Platform, TFile } from 'obsidian';
import type ChatterboxPlugin from '../main';
import type { ChatterboxView } from '../view';
import { FilePickerModal } from '../filePicker';
import { HistoryModal } from '../historyModal';
import { renameChat, starChat } from '../chatFile';
import { resolveDrop } from '../vault';
import { useSession } from './useSession';
import { useBalance } from './useBalance';
import { ControlBar, Drawer } from './ControlBar';
import { Icon } from './Icon';
import type { ChatNav } from './ChatNavigation';
import { MessageList } from './MessageList';
import { Composer } from './Composer';

interface ChatPanelProps {
	plugin: ChatterboxPlugin;
	view: ChatterboxView;
}

export function ChatPanel({ plugin, view }: ChatPanelProps) {
	const session = useSession(plugin);
	const { context } = session;
	const [dragging, setDragging] = useState(false);
	const [drawer, setDrawer] = useState<Drawer>(null);
	const inWindow = plugin.panelPlacement() === 'window';
	const [editingId, setEditingId] = useState<string | null>(null);
	const [findOpen, setFindOpen] = useState(false);
	const [findRequest, setFindRequest] = useState(0);
	const navRef = useRef<ChatNav | null>(null);

	const openFind = useCallback(() => {
		setFindOpen(true);
		setFindRequest((request) => request + 1);
		return true;
	}, []);
	const closeFind = useCallback(() => {
		setFindOpen(false);
	}, []);
	const streaming = session.streamingId !== null;
	const balance = useBalance(plugin, streaming);

	// Typing is the main event; an open drawer gets out of the way for it.
	const closeDrawers = useCallback(() => {
		setDrawer(null);
	}, []);

	/**
	 * Switching conversations resets the panel's transient state. A drawer left
	 * open from the previous chat would otherwise carry over and read as though
	 * loading had sprung it open.
	 */
	const loadChat = useCallback(
		(file: TFile) => {
			closeDrawers();
			setEditingId(null);
			void session.open(file);
		},
		[closeDrawers, session],
	);

	// The open chat is starred through the session: written behind its back,
	// the change would only be saved over, or turned into a fork, by its next
	// save.
	const starFromHistory = useCallback(
		async (file: TFile, starred: boolean) => {
			if (file === session.file) {
				session.setStarred(starred);
				return;
			}
			await starChat(plugin.app, plugin.settings.chatFolder, file, starred);
		},
		[plugin, session],
	);

	// Lets commands outside React drive this panel, which is how the edit and
	// regenerate affordances are reachable from the keyboard (SPEC §4.4).
	useEffect(() => {
		view.registerActions({
			openChat: loadChat,
			editLastMessage: () => {
				const target = [...session.messages]
					.reverse()
					.find((message) => message.role === 'user');
				if (!target) return false;
				setEditingId(target.id);
				return true;
			},
			regenerateLastReply: () => {
				const target = [...session.messages]
					.reverse()
					.find((message) => message.role === 'assistant');
				if (!target || target.id === session.streamingId) return false;
				session.rewind({ messageId: target.id, mode: 'regenerate' });
				return true;
			},
			generateTitle: () => {
				const file = session.file;
				if (!file || session.messages.length === 0) return false;

				void plugin
					.generateTitle(session.messages)
					.then(async (title) => {
						if (title === null) {
							new Notice(
								'Chatterbox: the model did not return a usable title.',
							);
							return;
						}
						await renameChat(
							plugin.app,
							plugin.settings.chatFolder,
							file,
							title,
						);
					})
					.catch((error: unknown) => {
						new Notice(
							`Chatterbox: could not rename — ${error instanceof Error ? error.message : String(error)}`,
						);
					});
				return true;
			},
			stop: () => {
				if (session.streamingId === null) return false;
				session.stop();
				return true;
			},
			newChat: session.newChat,
			toggleStar: () => {
				if (session.file === null) return false;
				session.setStarred(!session.starred);
				return true;
			},
			star: starFromHistory,
			openFind,
			navigate: (target) => navRef.current?.[target]() ?? false,
		});
	}, [view, session, loadChat, starFromHistory, openFind]);

	const openPicker = useCallback(() => {
		new FilePickerModal(
			plugin.app,
			new Set(context.paths),
			plugin.settings.chatFolder,
			(file) => {
				context.attach([file.path]);
			},
		).open();
	}, [plugin, context]);

	// Kept in the settings, so it holds from one chat and session to the next.
	// The redraw is what shows it: the panel reads settings as it renders.
	const toggleNavigation = useCallback(() => {
		plugin.settings.showNavigation = !plugin.settings.showNavigation;
		view.refresh();
		void plugin.saveSettings();
	}, [plugin, view]);

	const openHistory = useCallback(() => {
		new HistoryModal(
			plugin.app,
			plugin.settings.chatFolder,
			loadChat,
			starFromHistory,
		).open();
	}, [plugin, loadChat, starFromHistory]);

	const openParent = useCallback(() => {
		if (session.parentPath === null) return;
		const parent = plugin.app.vault.getAbstractFileByPath(
			session.parentPath,
		);
		if (parent instanceof TFile) {
			loadChat(parent);
		} else {
			new Notice('Chatterbox: the parent chat is no longer in the vault.');
		}
	}, [plugin, session.parentPath, loadChat]);

	const onDrop = useCallback(
		(event: DragEvent<HTMLDivElement>) => {
			event.preventDefault();
			setDragging(false);

			const report = resolveDrop(plugin.app, event.dataTransfer);

			if (report.paths.length === 0) {
				// Log the whole payload: which route Obsidian used for a given
				// drag is not documented, and this is the only way to tell.
				console.error('Chatterbox: unresolved drop', report);
				new Notice(
					'Chatterbox: could not match that to a note in this vault. See the developer console for what the drop contained.',
					10000,
				);
				return;
			}
			context.attach(report.paths);
		},
		[plugin, context],
	);

	return (
		<div
			className={`chatterbox-panel${dragging ? ' chatterbox-dropping' : ''}${
				editingId === null ? '' : ' chatterbox-editing'
			}`}
			onDragOver={(event) => {
				// Required, or the browser refuses the drop entirely.
				event.preventDefault();
				setDragging(true);
			}}
			onDragLeave={(event) => {
				if (!event.currentTarget.contains(event.relatedTarget as Node)) {
					setDragging(false);
				}
			}}
			onDrop={onDrop}
		>
			<div className="chatterbox-active-file">
				<span className="chatterbox-active-file-name">
					{session.file && (
						<span title={session.file.path}>
							{session.file.basename}
						</span>
					)}
					{session.parentPath !== null && (
						<>
							{' · '}
							<a
								href="#"
								title={session.parentPath}
								onClick={(event) => {
									event.preventDefault();
									openParent();
								}}
							>
								forked from{' '}
								{session.parentPath
									.split('/')
									.pop()
									?.replace(/\.md$/, '')}
							</a>
						</>
					)}
				</span>

				{session.messages.length > 0 && (
					<button
						className="chatterbox-header-button"
						aria-label="Find in this chat"
						title="Find in this chat"
						onClick={openFind}
					>
						<Icon name="search" fallback="⌕" />
					</button>
				)}

				{session.file !== null && (
					<button
						className={`chatterbox-star${session.starred ? ' is-starred' : ''}`}
						aria-label={session.starred ? 'Unstar this chat' : 'Star this chat'}
						aria-pressed={session.starred}
						title={session.starred ? 'Unstar this chat' : 'Star this chat'}
						onClick={() => {
							session.setStarred(!session.starred);
						}}
					>
						<Icon name="star" fallback="★" />
					</button>
				)}

				{/* Separate windows do not exist on mobile. */}
				{!Platform.isMobile && (
					<button
						className="chatterbox-placement"
						aria-label={inWindow ? 'Move back to the sidebar' : 'Open in a separate window'}
						title={inWindow ? 'Move back to the sidebar' : 'Open in a separate window'}
						onClick={() => {
							void plugin.openPanel(inWindow ? 'sidebar' : 'window');
						}}
					>
						<Icon
							name={inWindow ? 'panel-right' : 'external-link'}
							fallback={inWindow ? '⇤' : '⇗'}
						/>
					</button>
				)}
			</div>

			{session.lastError !== null && (
				<div className="chatterbox-error" role="alert">
					<span>{session.lastError}</span>
					<button
						onClick={session.dismissError}
						aria-label="Dismiss error"
					>
						×
					</button>
				</div>
			)}

			<MessageList
				editingId={editingId}
				onEditingChange={setEditingId}
				messages={session.messages}
				streamingId={session.streamingId}
				balance={balance}
				onEditorFocus={closeDrawers}
				showNavigation={plugin.settings.showNavigation}
				onRewind={session.rewind}
				navRef={navRef}
				findOpen={findOpen}
				findRequest={findRequest}
				onFindClose={closeFind}
			/>

			<ControlBar
				plugin={plugin}
				session={session}
				drawer={drawer}
				onDrawerChange={setDrawer}
				onAttach={openPicker}
				onHistory={openHistory}
				onToggleNavigation={toggleNavigation}
				disabled={streaming}
			/>

			<Composer
				onSend={session.send}
				onMention={openPicker}
				onFocus={closeDrawers}
				onStop={session.stop}
				streaming={streaming}
				sendShortcut={plugin.settings.sendShortcut}
				disabled={streaming}
			/>
		</div>
	);
}
