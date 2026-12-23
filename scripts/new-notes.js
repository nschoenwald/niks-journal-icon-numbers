import { getSetting } from "./constants.js";
import { getMappedFolderIcon } from "./apps/folder-icons-config.js";

/**
 * The icon size of a new note on a grid of the given size. Foundry rejects notes below its minimum icon size.
 * @param {number} gridSize
 * @returns {number}
 */
export function defaultIconSize(gridSize) {
  return Math.max(Math.round(gridSize * getSetting("iconScale")), NoteDocument.schema.fields.iconSize.min);
}

/** The stock icon named like the journal entry's folder ("Village", "Cave", ...), or mapped to it by the GM. */
function folderIcon(entry) {
  const folderName = entry?.folder?.name?.trim().toLowerCase();
  if ( !folderName ) return undefined;
  // The GM's own mapping first. The keys of noteIcons are plain English names, the same in every language.
  return getMappedFolderIcon(folderName)
    ?? Object.entries(CONFIG.JournalEntry.noteIcons).find(([name]) => name.toLowerCase() === folderName)?.[1];
}

/** The linked image page, or else the first image page of the entry. */
function pageImage(entry, pageId) {
  const isImage = p => (p?.type === "image") && p.src;
  const linked = entry?.pages.get(pageId);
  if ( isImage(linked) ) return linked.src;
  return entry?.pages.contents.toSorted((a, b) => a.sort - b.sort).find(isImage)?.src;
}

/**
 * The size of a new note, and the icon it gets from its folder or image page if it has no automatic icon.
 * @param {NoteDocument} note
 * @param {(key: string) => boolean} isChosen  Did the user, the note palette or the creating code already choose a value
 *   for this field? Then it stays.
 * @returns {{iconSize?: number, fontSize?: number, texture?: {src: string}}}
 */
export function newNoteDefaults(note, isChosen) {
  const defaults = {};
  const scene = note.parent ?? canvas.scene;
  if ( !isChosen("iconSize") ) defaults.iconSize = defaultIconSize(scene?.grid.size ?? 100);
  if ( !isChosen("fontSize") ) defaults.fontSize = getSetting("fontSize");
  if ( isChosen("texture") ) return defaults;
  const entry = game.journal.get(note.entryId);
  const src = (getSetting("autoPageImage") && pageImage(entry, note.pageId))
    || (getSetting("folderIcon") && folderIcon(entry));
  if ( src ) defaults.texture = {src};
  return defaults;
}
