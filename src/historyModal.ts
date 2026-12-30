import {
	App,
	EventRef,
	Modal,
	Notice,
	TFile,
	debounce,
	setIcon,
} from 'obsidian';
import { ChatSummary, deleteChat, listChats } from './chatFile';
import { forkParentLabel } from './titles';

// Rows drawn at a time. Drawing every chat in a large folder takes long enough
// to hold up typing, and only a screenful is ever visible.
const BATCH = 60;
// How close to the end of the drawn rows, in pixels, before more are added.
const NEAR_END = 400;

/**
 * History browser (SPEC §4.5): every saved chat, newest first, filterable by
 * title and by star, with fork parentage shown and deletion through the trash.
 */
export class HistoryModal extends Modal {
	private readonly folder: string;
	private readonly onOpenChat: (file: TFile) => void;
	private readonly onStar: (file: TFile, starred: boolean) => Promise<void>;
	private filter = '';
	/** Starts off every time the history opens. */
	private starredOnly = false;
	private listEl!: HTMLElement;
	/** Every chat in order, read once and kept until the folder changes. */
	private chats: ChatSummary[] = [];
	/** The ones passing the filters, of which the first `drawn` have rows. */
	private matches: ChatSummary[] = [];
	private drawn = 0;
	/** Vault subscriptions, released on close. Modal is not a Component, so
	 *  there is no registerEvent to do it automatically. */
	private watchers: EventRef[] = [];

	constructor(
		app: App,
		folder: string,
		onOpenChat: (file: TFile) => void,
		onStar: (file: TFile, starred: boolean) => Promise<void>,
	) {
		super(app);
		this.folder = folder;
		this.onOpenChat = onOpenChat;
		this.onStar = onStar;
	}

	onOpen(): void {
		this.titleEl.setText('Chat history');

		const controls = this.contentEl.createDiv('chatterbox-history-controls');
		const search = controls.createEl('input', {
			type: 'search',
			cls: 'chatterbox-history-search',
			attr: { placeholder: 'Filter by title' },
		});
		// Waits for a pause, so a word typed quickly filters once.
		const applyFilter = debounce(
			() => {
				this.filter = search.value.toLowerCase();
				this.renderList();
			},
			120,
			true,
		);
		search.addEventListener('input', applyFilter);

		const starredOnly = controls.createEl('button', {
			cls: 'chatterbox-history-starred-only',
			attr: { 'aria-pressed': 'false' },
		});
		setIcon(starredOnly.createSpan(), 'star');
		starredOnly.createSpan({ text: 'Starred' });
		starredOnly.addEventListener('click', () => {
			this.starredOnly = !this.starredOnly;
			starredOnly.toggleClass('is-active', this.starredOnly);
			starredOnly.setAttr('aria-pressed', String(this.starredOnly));
			this.renderList();
		});

		this.listEl = this.contentEl.createDiv('chatterbox-history-list');
		this.listEl.addEventListener('scroll', () => {
			const { scrollHeight, scrollTop, clientHeight } = this.listEl;
			if (scrollHeight - scrollTop - clientHeight < NEAR_END) {
				this.drawMore();
			}
		});
		this.reload();
		search.focus();

		// The list was built once and then went stale. Sync can land a chat
		// seconds after this opens — on another device's schedule, not the
		// reader's — and without this it stays invisible until the modal is
		// closed and reopened, which reads as the chat having been lost.
		//
		// Debounced because a sync arrives as a burst, and each render rebuilds
		// every row. Only membership changes are watched: `modify` fires for
		// every save of the chat being streamed into right now.
		const refresh = debounce(() => {
			this.reload();
		}, 300);
		this.watchers.push(
			this.app.vault.on('create', refresh),
			this.app.vault.on('delete', refresh),
			this.app.vault.on('rename', refresh),
		);
	}

	onClose(): void {
		for (const watcher of this.watchers) this.app.vault.offref(watcher);
		this.watchers = [];
		this.contentEl.empty();
	}

	/** Rereads the folder, keeping the reader's place in the list. */
	private reload(): void {
		this.chats = listChats(this.app, this.folder);
		const place = this.listEl.scrollTop;
		this.renderList(this.drawn);
		this.listEl.scrollTop = place;
	}

	/** Shows the chats passing the filters, from the top. */
	private renderList(atLeast = 0): void {
		this.listEl.empty();
		this.listEl.scrollTop = 0;
		this.drawn = 0;
		this.matches = this.chats.filter(
			(chat) =>
				(!this.starredOnly || chat.starred) &&
				chat.title.toLowerCase().includes(this.filter),
		);

		if (this.matches.length === 0) {
			this.listEl.createDiv({
				cls: 'chatterbox-history-empty',
				text:
					this.filter !== ''
						? 'No chats match that filter.'
						: this.starredOnly
							? 'No starred chats yet.'
							: 'No saved chats yet.',
			});
			return;
		}

		do this.drawMore();
		while (this.drawn < Math.min(atLeast, this.matches.length));
	}

	/** Adds the next batch of rows, if there are any left. */
	private drawMore(): void {
		const next = this.matches.slice(this.drawn, this.drawn + BATCH);
		this.drawn += next.length;
		for (const chat of next) this.renderRow(chat);
	}

	private renderRow(chat: ChatSummary): void {
		const row = this.listEl.createDiv('chatterbox-history-row');

		const main = row.createDiv('chatterbox-history-main');
		main.createDiv({ cls: 'chatterbox-history-title', text: chat.title });

		const subtitle = main.createDiv('chatterbox-history-meta');
		subtitle.setText(new Date(chat.modified).toLocaleString());

		if (chat.forkedFrom !== null) {
			const parentName =
				chat.forkedFrom.split('/').pop()?.replace(/\.md$/, '') ??
				chat.forkedFrom;
			const link = subtitle.createEl('a', {
				cls: 'chatterbox-history-parent',
				text: ` · forked from ${forkParentLabel(chat.title, parentName)}`,
				href: '#',
			});
			link.addEventListener('click', (event) => {
				event.preventDefault();
				event.stopPropagation();
				this.openParent(chat.forkedFrom);
			});
		}

		main.addEventListener('click', () => {
			this.onOpenChat(chat.file);
			this.close();
		});

		const star = row.createEl('button', {
			cls: 'chatterbox-history-star',
		});
		const showStar = () => {
			setIcon(star, 'star');
			star.toggleClass('is-starred', chat.starred);
			star.setAttr('aria-pressed', String(chat.starred));
			star.setAttr(
				'aria-label',
				`${chat.starred ? 'Unstar' : 'Star'} ${chat.title}`,
			);
		};
		showStar();
		star.addEventListener('click', (event) => {
			event.stopPropagation();
			// Shown at once; the list itself catches up as the file is saved.
			// An unstarred row stays put under the filter until the next
			// render, so a mis-click can be undone where it happened.
			chat.starred = !chat.starred;
			showStar();
			void this.onStar(chat.file, chat.starred).catch(
				(error: unknown) => {
					chat.starred = !chat.starred;
					showStar();
					new Notice(
						`Chatterbox: could not change the star — ${error instanceof Error ? error.message : String(error)}`,
					);
				},
			);
		});

		const remove = row.createEl('button', {
			cls: 'chatterbox-history-delete',
			attr: { 'aria-label': `Delete ${chat.title}` },
		});
		setIcon(remove, 'trash-2');
		remove.addEventListener('click', (event) => {
			event.stopPropagation();
			void this.confirmDelete(chat);
		});
	}

	private openParent(path: string | null): void {
		if (path === null) return;
		const parent = this.app.vault.getAbstractFileByPath(path);
		if (parent instanceof TFile) {
			this.onOpenChat(parent);
			this.close();
		}
	}

	private async confirmDelete(chat: ChatSummary): Promise<void> {
		await deleteChat(this.app, chat.file);
		this.reload();
	}
}
