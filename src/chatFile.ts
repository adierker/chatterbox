import { App, TFile, TFolder, normalizePath } from 'obsidian';
import { Transcript } from './types';
import {
	parseTranscript,
	repointParent,
	serializeTranscript,
} from './transcript';
import {
	compareChats,
	dayFolderOf,
	datePrefix,
	deriveTitle,
	existingDatePrefix,
	forkTitle,
	stripDatePrefix,
	uniqueTitle,
} from './titles';

export interface ChatSummary {
	file: TFile;
	title: string;
	modified: number;
	forkedFrom: string | null;
	starred: boolean;
}

function folderPath(folder: string): string {
	return normalizePath(folder.replace(/\/+$/, ''));
}

/**
 * Where a chat with this title lives: a folder per day inside the chat folder,
 * named for the title's date prefix, so the folder stays browsable. Undated
 * titles stay at the top level.
 */
export function chatPath(folder: string, title: string): string {
	const day = dayFolderOf(title);
	const dir =
		day === '' ? folderPath(folder) : `${folderPath(folder)}/${day}`;
	return normalizePath(`${dir}/${title}.md`);
}

async function ensureFolder(app: App, path: string): Promise<void> {
	const existing = app.vault.getAbstractFileByPath(path);
	if (existing instanceof TFolder) return;
	if (existing) {
		throw new Error(`${path} exists but is not a folder.`);
	}
	await app.vault.createFolder(path);
}

/** Creates the chat folder and the day folder a new file needs, in order. */
async function ensureParent(
	app: App,
	folder: string,
	path: string,
): Promise<void> {
	const root = folderPath(folder);
	await ensureFolder(app, root);
	const parent = path.slice(0, path.lastIndexOf('/'));
	if (parent !== root) await ensureFolder(app, parent);
}

/** True when a file lives in the chat folder, i.e. is a transcript. */
export function isChatFile(file: TFile, folder: string): boolean {
	return file.path.startsWith(`${folderPath(folder)}/`);
}

export function listChatFiles(app: App, folder: string): TFile[] {
	return app.vault
		.getMarkdownFiles()
		.filter((file) => isChatFile(file, folder));
}

/** Newest first, by date prefix (see compareChats). Unreadable files are listed, not hidden. */
export function listChats(app: App, folder: string): ChatSummary[] {
	return listChatFiles(app, folder)
		.map((file) => ({
			file,
			title: file.basename,
			modified: file.stat.mtime,
			forkedFrom: forkParentOf(app, file),
			starred: frontmatterOf(app, file)['starred'] === true,
		}))
		.sort(compareChats);
}

/**
 * Reads the fork parent from the metadata cache rather than parsing the file,
 * so building the history list stays cheap.
 */
function forkParentOf(app: App, file: TFile): string | null {
	const value = frontmatterOf(app, file)['forked_from'];
	return typeof value === 'string' ? value : null;
}

function frontmatterOf(app: App, file: TFile): Record<string, unknown> {
	return app.metadataCache.getFileCache(file)?.frontmatter ?? {};
}

/** A chat as written: the file and the exact text it holds. */
export interface SavedChat {
	file: TFile;
	contents: string;
}

/**
 * Raised instead of writing when a chat's file no longer holds what the panel
 * last read or wrote — another device or an editor changed it in between.
 */
export class ChatConflictError extends Error {
	constructor(
		readonly file: TFile,
		readonly contents: string,
	) {
		super(`${file.basename} was changed elsewhere.`);
		this.name = 'ChatConflictError';
	}
}

export async function loadChat(
	app: App,
	file: TFile,
): Promise<SavedChat & { transcript: Transcript }> {
	const contents = await app.vault.read(file);
	return { file, contents, transcript: parseTranscript(contents) };
}

/**
 * Writes a chat, creating the file on first save. An existing file is only
 * overwritten if it still holds `expected`, the text the caller last read or
 * wrote; otherwise this throws ChatConflictError and writes nothing.
 */
export async function saveChat(
	app: App,
	folder: string,
	existing: TFile | null,
	transcript: Transcript,
	expected: string | null,
): Promise<SavedChat> {
	// Serialize before touching the vault: a transcript that cannot be written
	// safely must not truncate the file that is already on disk.
	const contents = serializeTranscript(transcript);

	if (existing) {
		await app.vault.process(existing, (current) => {
			if (expected !== null && current !== expected) {
				throw new ChatConflictError(existing, current);
			}
			return contents;
		});
		return { file: existing, contents };
	}

	const firstUser = transcript.messages.find(
		(message) => message.role === 'user',
	);
	const taken = new Set(listChatFiles(app, folder).map((f) => f.basename));
	const title = uniqueTitle(
		datePrefix() + deriveTitle(firstUser?.content ?? ''),
		taken,
	);
	const path = chatPath(folder, title);
	await ensureParent(app, folder, path);

	return { file: await app.vault.create(path, contents), contents };
}

/**
 * Writes a fork as a new file beside its parent. The parent is not touched —
 * the caller is responsible for having flushed it intact first (SPEC §4.4).
 */
export async function forkChat(
	app: App,
	folder: string,
	parent: TFile,
	transcript: Transcript,
): Promise<SavedChat> {
	// Serialize before creating anything, so a transcript that cannot be
	// written safely leaves no half-made file behind. A star marks one
	// particular version as the keeper, so a fork never inherits it.
	const contents = serializeTranscript({
		...transcript,
		meta: { ...transcript.meta, starred: false },
	});

	const taken = new Set(listChatFiles(app, folder).map((f) => f.basename));
	const path = chatPath(
		folder,
		forkTitle(parent.basename, taken, datePrefix()),
	);
	await ensureParent(app, folder, path);

	const file = await app.vault.create(path, contents);
	return { file, contents };
}

/**
 * Stars or unstars a chat that is not open in the panel. The open chat goes
 * through the session instead, which would otherwise save over the change.
 */
export async function starChat(
	app: App,
	folder: string,
	file: TFile,
	starred: boolean,
): Promise<void> {
	const { transcript, contents } = await loadChat(app, file);
	if (transcript.meta.starred === starred) return;
	await saveChat(
		app,
		folder,
		file,
		{ ...transcript, meta: { ...transcript.meta, starred } },
		contents,
	);
}

/** Uses the trash preference rather than a permanent unlink (SPEC §4.5). */
export async function deleteChat(app: App, file: TFile): Promise<void> {
	await app.fileManager.trashFile(file);
}

/**
 * Renames a chat. Titles must stay unique across the whole chat folder, since
 * forks and the history list identify chats by name. A chat that gains a date
 * prefix moves into that day's folder.
 */
export async function renameChat(
	app: App,
	folder: string,
	file: TFile,
	title: string,
): Promise<void> {
	const taken = new Set(
		listChatFiles(app, folder)
			.filter((other) => other.path !== file.path)
			.map((other) => other.basename),
	);
	// Renaming changes the name, not when the chat happened, so the file keeps
	// the prefix it already had. One without a prefix gains today's.
	const prefix = existingDatePrefix(file.basename) || datePrefix();
	const path = chatPath(
		folder,
		uniqueTitle(prefix + stripDatePrefix(title), taken),
	);
	await moveChat(app, folder, file, path);
}

/**
 * Moves or renames a chat and re-points its forks at the new path, so the
 * "forked from" link keeps working.
 */
async function moveChat(
	app: App,
	folder: string,
	file: TFile,
	path: string,
	forksByParent: ReadonlyMap<string, TFile[]> = forkIndex(app, folder),
): Promise<void> {
	if (path === file.path) return;
	const from = file.path;
	const forks = forksByParent.get(from) ?? [];

	await ensureParent(app, folder, path);
	await app.fileManager.renameFile(file, path);

	for (const fork of forks) {
		await app.vault.process(
			fork,
			(contents) => repointParent(contents, from, file.path) ?? contents,
		);
	}
}

/** Each chat's forks, keyed by the parent path they record. */
function forkIndex(app: App, folder: string): Map<string, TFile[]> {
	const index = new Map<string, TFile[]>();
	for (const file of listChatFiles(app, folder)) {
		const parent = forkParentOf(app, file);
		if (parent === null) continue;
		index.set(parent, [...(index.get(parent) ?? []), file]);
	}
	return index;
}

/** Dated chats still sitting at the top of the chat folder. */
export function chatsOutsideDayFolders(app: App, folder: string): TFile[] {
	const root = folderPath(folder);
	return listChatFiles(app, folder).filter(
		(file) =>
			file.parent?.path === root && dayFolderOf(file.basename) !== '',
	);
}

/**
 * One-time tidy-up: moves dated chats from the top of the chat folder into
 * their day folders. Contents are untouched apart from forks' links to their
 * parents. Safe to stop and re-run; it only ever picks up what is left.
 */
export async function moveIntoDayFolders(
	app: App,
	folder: string,
	onProgress: (done: number, total: number) => void,
): Promise<number> {
	const files = chatsOutsideDayFolders(app, folder);
	// Built once, before anything moves: forks are found by the paths their
	// parents had, and the files themselves follow their moves.
	const forks = forkIndex(app, folder);
	let done = 0;
	for (const file of files) {
		await moveChat(
			app,
			folder,
			file,
			chatPath(folder, file.basename),
			forks,
		);
		done += 1;
		onProgress(done, files.length);
	}
	return done;
}
