import { MODULE_ID, debug, getSetting, warn } from "./constants.js";
import { matchLabel } from "./matching.js";

/**
 * Update the icon text of notes whose journal entry or page was renamed. A text that didn't come from the old name
 * was typed by hand and stays. So does the icon if the new name doesn't match any pattern.
 * @param {JournalEntry|JournalEntryPage} doc  The renamed document.
 * @param {string} oldName
 */
async function updateNotes(doc, oldName) {
  const isPage = doc.documentName === "JournalEntryPage";
  const entry = isPage ? doc.parent : doc;
  const oldText = matchLabel(oldName);
  const newText = matchLabel(doc.name);
  if ( !oldText || !newText || (oldText === newText) ) return;

  for ( const scene of game.scenes ) {
    const updates = [];
    for ( const note of scene.notes ) {
      const flags = note.flags?.[MODULE_ID];
      if ( !flags?.autoIcon || (flags.iconText !== oldText) || note.text?.trim() || (note.entryId !== entry.id) ) continue;
      // A note linked to a page is labeled by the page, any other by the entry.
      const labeledBy = entry.pages.get(note.pageId) ?? entry;
      if ( labeledBy === doc ) updates.push({_id: note.id, [`flags.${MODULE_ID}.iconText`]: newText});
    }
    if ( !updates.length ) continue;
    debug(`Renamed "${oldName}" to "${doc.name}": updating ${updates.length} notes in ${scene.name}`);
    try {
      // The note hooks then create the new icons. Not a step for Ctrl+Z on the map: the journal wouldn't change back.
      await scene.updateEmbeddedDocuments("Note", updates, {isUndo: true});
    } catch(err) {
      warn(`Could not update the notes of scene ${scene.uuid}.`, err);
    }
  }
}

/**
 * Update hooks only receive the new name. The user who renames the document sends the old one along in the options,
 * which reach every client.
 */
function onPreUpdate(doc, changes, options) {
  if ( doc.pack || !("name" in changes) || (changes.name === doc.name) ) return;
  options[MODULE_ID] ??= {};
  options[MODULE_ID].oldNames ??= {};
  options[MODULE_ID].oldNames[doc.id] = doc.name;
}

function onUpdate(doc, changes, options) {
  const oldName = options[MODULE_ID]?.oldNames?.[doc.id];
  // A compendium entry can have the same id as the entry in the world
  if ( doc.pack || (oldName === undefined) || (oldName === doc.name) ) return;
  if ( game.user.isActiveGM && getSetting("followRenames") ) updateNotes(doc, oldName);
}

export function registerRenameHooks() {
  for ( const type of ["JournalEntry", "JournalEntryPage"] ) {
    Hooks.on(`preUpdate${type}`, onPreUpdate);
    Hooks.on(`update${type}`, onUpdate);
  }
}
