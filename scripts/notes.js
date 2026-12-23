import { MODULE_ID, STYLE_KEYS, debug, loc, warn } from "./constants.js";
import { MissingFolderError, canUpload, ensureIcon } from "./icon-files.js";
import { getDefaultStyle, normalizeStyle, sameColor } from "./icon-svg.js";
import { matchLabel } from "./matching.js";
import { newNoteDefaults } from "./new-notes.js";

/**
 * Options for the module's own note updates. The note hooks ignore them, except for `pendingIcon`. `isUndo` keeps
 * them out of the undo history: otherwise Ctrl+Z would only revert our update, the hook would repeat it, and earlier
 * changes could never be undone.
 * @param {string} reason
 */
export function ownUpdate(reason) {
  return {isUndo: true, [MODULE_ID]: {[reason]: true}};
}

/* -------------------------------------------- */
/*  Flags                                       */
/* -------------------------------------------- */

/**
 * The label a note's icon text is matched against: its text, else its page name, else its journal entry name.
 * @param {{text?: string, entryId?: string, pageId?: string}} data
 */
export function noteLabel({text, entryId, pageId}={}) {
  if ( text?.trim() ) return text.trim();
  const entry = game.journal.get(entryId);
  return entry?.pages.get(pageId)?.name ?? entry?.name ?? "";
}

/** Is this a note that isn't saved in its scene yet? */
export function isNewNote(note) {
  return !note.collection?.has(note.id);
}

/** Does the note still have Foundry's default icon, so replacing it loses nothing? */
export function hasDefaultIcon(note) {
  return !note.texture.src || (note.texture.src === note.constructor.DEFAULT_ICON);
}

/**
 * The module settings of a note, filled up with defaults. Flags only store what differs from the world default style.
 * If nobody decided about the automatic icon yet, it is on when the label matches, but only if that doesn't replace an
 * icon somebody chose for an existing note.
 * @param {NoteDocument} note
 * @param {object} [flags]  Use these document flags instead of the note's own, e.g. with unsaved edits.
 * @returns {object}
 */
export function getNoteFlags(note, flags=note.flags) {
  const stored = flags?.[MODULE_ID] ?? {};
  const iconText = String(stored.iconText ?? matchLabel(noteLabel(note)) ?? "");
  const mayReplace = isNewNote(note) || hasDefaultIcon(note);
  return {
    ...normalizeStyle(stored),
    autoIcon: !!(stored.autoIcon ?? (iconText && mayReplace)),
    iconText
  };
}

/** Pick the style fields out of a flags object. */
export function styleOf(flags) {
  return Object.fromEntries(STYLE_KEYS.filter(k => k in flags).map(k => [k, flags[k]]));
}

/**
 * The style keys in a flags object whose value is the same as the world default.
 * @param {object} flags
 * @returns {string[]}
 */
export function redundantStyleKeys(flags) {
  const defaults = normalizeStyle(getDefaultStyle());
  const style = normalizeStyle(flags);
  // An object is a deletion or replacement operator, not a value. Null is a cleared number field.
  const isValue = v => (v === null) || (typeof v !== "object");
  const isSame = k => k.endsWith("Color") ? sameColor(style[k], defaults[k]) : (style[k] === defaults[k]);
  return STYLE_KEYS.filter(k => (k in flags) && isValue(flags[k]) && isSame(k));
}

/* -------------------------------------------- */
/*  Applying icons                              */
/* -------------------------------------------- */

/**
 * Should this client generate the icon for a change made by the given user? The user who made the change does it
 * if they may upload files; otherwise the active GM does it for them.
 * @param {string} userId
 */
export function isResponsible(userId) {
  const author = game.users.get(userId);
  if ( userId === game.user.id ) return canUpload();
  if ( author && canUpload(author) ) return false;
  return game.user === game.users.activeGM;
}

/** The latest icon request of each note. A slower, older request must not overwrite a newer one. */
const iconRequests = new WeakMap();

const noteExists = note => !!note.collection?.has(note.id);

/**
 * Generate the icon of a note and set it as the note's texture.
 * @param {NoteDocument} note
 * @param {object} [options]
 * @param {boolean} [options.extendUndo=false]  Let Ctrl+Z for the user's last change of this note restore the old icon.
 */
export async function applyIcon(note, {extendUndo=false}={}) {
  const flags = note.flags?.[MODULE_ID];
  if ( !flags ) return;
  const request = (iconRequests.get(note) ?? 0) + 1;
  iconRequests.set(note, request);
  const isCurrent = () => (iconRequests.get(note) === request) && noteExists(note);
  try {
    const src = flags.autoIcon ? await ensureIcon(styleOf(flags), flags.iconText) : null;
    if ( !isCurrent() ) return;
    const update = {};
    if ( src && (src !== note.texture.src) ) {
      update.texture = {src};
      if ( extendUndo ) extendUndoHistory(note);
    }
    if ( "pendingIcon" in flags ) update.flags = {[MODULE_ID]: {pendingIcon: _del}};
    if ( !foundry.utils.isEmpty(update) ) await note.update(update, ownUpdate("iconUpdate"));
  } catch(err) {
    if ( !isCurrent() ) return; // Replaced or deleted meanwhile: this failure no longer matters
    if ( err instanceof MissingFolderError ) return askGM(note);
    warn("Could not create the note icon.", err);
    ui.notifications.error(loc("Notifications.UploadFailed"));
  }
}

/**
 * Our icon update isn't recorded in the undo history. Add the icon it replaces to the entry of the change that caused
 * it, so one Ctrl+Z reverts both.
 * @param {NoteDocument} note
 */
function extendUndoHistory(note) {
  if ( !note.parent?.isView ) return;
  const event = note.layer?.history.findLast(e => e.data.some(d => d._id === note.id));
  if ( event?.type !== "update" ) return;
  const data = event.data.find(d => d._id === note.id);
  if ( data.flags && !data.texture?.src ) data.texture = {...data.texture, src: note.texture.src};
}

/**
 * Leave the icon to a GM: mark the note, so the active GM creates the icon now, or the next GM who connects.
 * @param {NoteDocument} note
 */
async function askGM(note) {
  if ( !game.users.activeGM ) ui.notifications.info(loc("Notifications.WaitingForGM"));
  try {
    // Without a diff, a mark left by an earlier attempt still reaches a GM who is connected now
    await note.update({flags: {[MODULE_ID]: {pendingIcon: true}}}, {...ownUpdate("pendingIcon"), diff: false});
  } catch(err) {
    warn("Could not mark the note for a GM.", err);
  }
}

/**
 * A user without upload rights changed a note while no GM is connected: leave the icon to a GM.
 * @param {NoteDocument} note
 * @param {string} userId
 * @returns {boolean}  Whether the icon has to wait for a GM.
 */
function deferToGM(note, userId) {
  if ( (userId !== game.user.id) || canUpload() || game.users.activeGM ) return false;
  const flags = note.flags?.[MODULE_ID];
  if ( flags?.autoIcon && String(flags.iconText ?? "").trim() ) askGM(note);
  return true;
}

/** Create the icons players asked for while no GM was connected. Runs on the active GM. */
export async function applyPendingIcons() {
  if ( !game.user.isActiveGM ) return;
  for ( const scene of game.scenes ) {
    for ( const note of scene.notes ) {
      if ( note.flags?.[MODULE_ID]?.pendingIcon ) await applyIcon(note);
    }
  }
}

/* -------------------------------------------- */
/*  Hooks                                       */
/* -------------------------------------------- */

/**
 * Notes can be created without the Map Note window: by the note tool together with a new journal entry, by macros or
 * by other modules. Those get their automatic icon here. Data with its own icon (also every pasted note) is left alone.
 */
export function onPreCreateNote(note, data) {
  let flags = note.flags[MODULE_ID];
  if ( (flags?.autoIcon === undefined) && !("texture" in data) ) {
    const update = newNoteDefaults(note, key => key in data);
    const iconText = matchLabel(noteLabel(note));
    if ( iconText ) {
      update.flags = {[MODULE_ID]: {autoIcon: true, iconText}};
      delete update.texture;
    }
    if ( update.flags || update.texture ) note.updateSource(update);
    flags = note.flags[MODULE_ID];
  }
  if ( !flags ) return;
  const redundant = redundantStyleKeys(flags);
  if ( redundant.length ) {
    note.updateSource({flags: {[MODULE_ID]: Object.fromEntries(redundant.map(k => [k, _del]))}});
  }
}

/** Store only differences from the default style, and give notes that get an automatic icon in bulk their own text. */
export function onPreUpdateNote(note, changes) {
  const flags = changes.flags?.[MODULE_ID];
  if ( flags?.constructor !== Object ) return; // No change, or an operator that removes or replaces all flags
  const stored = note.flags[MODULE_ID] ?? {};
  for ( const key of redundantStyleKeys(flags) ) {
    if ( key in stored ) flags[key] = _del;
    else delete flags[key];
  }
  if ( (flags.autoIcon === true) && !("iconText" in flags) && !stored.iconText ) {
    const {text, entryId, pageId} = {text: note.text, entryId: note.entryId, pageId: note.pageId, ...changes};
    flags.iconText = matchLabel(noteLabel({text, entryId, pageId})) ?? "";
  }
}

function onCreateNote(note, options, userId) {
  if ( deferToGM(note, userId) || !isResponsible(userId) ) return;
  applyIcon(note);
}

export function onUpdateNote(note, changes, options, userId) {
  // A player couldn't create the icon and marked this note
  if ( options[MODULE_ID]?.pendingIcon ) {
    if ( game.user.isActiveGM ) applyIcon(note);
    return;
  }
  if ( options[MODULE_ID] ) return; // Our own texture update, or a migration
  const flagsChanged = foundry.utils.hasProperty(changes, `flags.${MODULE_ID}`);
  const textureChanged = foundry.utils.hasProperty(changes, "texture.src");
  if ( !flagsChanged && !textureChanged ) return;
  if ( deferToGM(note, userId) || !isResponsible(userId) ) return;
  debug("Note changed", note.id, changes);
  applyIcon(note, {extendUndo: (userId === game.user.id) && !options.isUndo});
}

export function registerNoteHooks() {
  // Braces: a "pre" hook listener that returns false would cancel the change
  Hooks.on("preCreateNote", (note, data) => { onPreCreateNote(note, data); });
  Hooks.on("preUpdateNote", (note, changes) => { onPreUpdateNote(note, changes); });
  Hooks.on("createNote", onCreateNote);
  Hooks.on("updateNote", onUpdateNote);
}
