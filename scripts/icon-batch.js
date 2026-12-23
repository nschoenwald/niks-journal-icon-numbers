import { MODULE_ID, STYLE_KEYS, warn } from "./constants.js";
import { canUpload, ensureIcon } from "./icon-files.js";
import { hasDefaultIcon, isResponsible, ownUpdate, redundantStyleKeys, styleOf } from "./notes.js";

/** Does the note have an automatic icon with a text? */
const hasIcon = note => {
  const flags = note.flags?.[MODULE_ID];
  return !!flags?.autoIcon && !!String(flags.iconText ?? "").trim();
};

/**
 * The notes with an automatic icon, grouped by scene.
 * @param {Iterable<Scene>} scenes
 * @param {(note: NoteDocument) => boolean} [filter]
 * @returns {{scene: Scene, notes: NoteDocument[]}[]}
 */
export function findIconNotes(scenes, filter=() => true) {
  return Array.from(scenes, scene => ({scene, notes: scene.notes.filter(n => hasIcon(n) && filter(n))}))
    .filter(s => s.notes.length);
}

/** Batches run one after the other, so they don't work on the same notes at once. */
let queue = Promise.resolve();

/**
 * Create the icons of many notes and update the notes scene by scene.
 * @param {{scene: Scene, notes: NoteDocument[]}[]} targets
 * @param {object} [options]
 * @param {string} [options.message]  Show a progress notification with this text.
 * @param {(note: NoteDocument) => object} [options.getStyle]    The style to use. Defaults to the note's own.
 * @param {(note: NoteDocument) => object} [options.getChanges]  More changes for the note's update.
 * @returns {Promise<{total: number, failed: number}>}
 */
export function updateIcons(targets, options={}) {
  const run = queue.then(() => runBatch(targets, options));
  queue = run.catch(() => {});
  return run;
}

async function runBatch(targets, {message, getStyle=n => styleOf(n.flags[MODULE_ID]), getChanges=() => ({})}) {
  const total = targets.reduce((n, s) => n + s.notes.length, 0);
  const progress = message && total ? ui.notifications.info(message, {progress: true}) : null;
  let done = 0;
  let failed = 0;
  for ( const {scene, notes} of targets ) {
    let updates = [];
    for ( const note of notes ) {
      try {
        const src = await ensureIcon(getStyle(note), note.flags[MODULE_ID].iconText);
        const update = {_id: note.id, ...getChanges(note)};
        if ( src && (src !== note.texture.src) ) update["texture.src"] = src;
        if ( Object.keys(update).length > 1 ) updates.push(update);
      } catch(err) {
        failed++;
        warn(`Could not create the icon of note ${note.uuid}.`, err);
      }
      progress?.update({pct: ++done / total});
    }
    updates = updates.filter(u => scene.notes.has(u._id)); // Deleted meanwhile
    if ( !updates.length ) continue;
    try {
      await scene.updateEmbeddedDocuments("Note", updates, ownUpdate("batch"));
    } catch(err) {
      failed += updates.length;
      warn(`Could not update the notes of scene ${scene.uuid}.`, err);
    }
  }
  progress?.update({pct: 1});
  return {total, failed};
}

/** Changes that remove a note's own style, so it uses the world default. */
export function clearStyleChanges(note, keys=STYLE_KEYS) {
  const stored = note.flags[MODULE_ID];
  return Object.fromEntries(keys.filter(k => k in stored).map(k => [`flags.${MODULE_ID}.${k}`, _del]));
}

/**
 * Redraw the notes that use the world default for one of the given style fields, after the default changed.
 * @param {string[]} keys
 * @param {string} message
 */
export async function updateInheritedIcons(keys, message) {
  if ( !keys.length ) return {total: 0, failed: 0};
  return updateIcons(findIconNotes(game.scenes, n => keys.some(k => !(k in n.flags[MODULE_ID]))), {message});
}

/**
 * Notes only store the style fields that differ from the world default. Remove the others from notes saved before
 * 14.3.0, which stored all of them. The icons stay the same.
 */
export async function removeRedundantStyles() {
  for ( const scene of game.scenes ) {
    const updates = [];
    for ( const note of scene.notes ) {
      const flags = note.flags?.[MODULE_ID];
      const changes = flags ? clearStyleChanges(note, redundantStyleKeys(flags)) : {};
      if ( !foundry.utils.isEmpty(changes) ) updates.push({_id: note.id, ...changes});
    }
    if ( updates.length ) await scene.updateEmbeddedDocuments("Note", updates, ownUpdate("migration"));
  }
}

/* -------------------------------------------- */
/*  Imported scenes                             */
/* -------------------------------------------- */

/**
 * Create the icons of a scene whose images don't exist in this world, e.g. after importing it from another one.
 * Existing images are left alone.
 * @param {Scene[]} scenes
 */
export async function restoreMissingIcons(scenes) {
  const checks = new Map();
  const exists = src => {
    if ( !src ) return false;
    if ( !checks.has(src) ) checks.set(src, foundry.utils.srcExists(src));
    return checks.get(src);
  };
  const targets = [];
  for ( const {scene, notes} of findIconNotes(scenes) ) {
    const found = await Promise.all(notes.map(n => exists(n.texture.src)));
    const missing = notes.filter((n, i) => !found[i] || hasDefaultIcon(n));
    if ( missing.length ) targets.push({scene, notes: missing});
  }
  return updateIcons(targets);
}

const restore = scenes => restoreMissingIcons(scenes).catch(err => warn("Could not restore missing icons.", err));

export function registerImportHooks() {
  Hooks.on("createScene", (scene, options, userId) => {
    if ( !scene.pack && isResponsible(userId) ) restore([scene]);
  });
  // New scenes of an adventure also call createScene. Scenes that were already there are only updated.
  Hooks.on("importAdventure", (adventure, options, created, updated) => {
    const scenes = (updated?.Scene ?? []).map(s => game.scenes.get(s.id ?? s._id)).filter(s => s);
    if ( scenes.length && canUpload() ) restore(scenes);
  });
}
