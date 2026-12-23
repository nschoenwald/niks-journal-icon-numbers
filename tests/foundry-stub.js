/**
 * The few parts of Foundry the scripts use, reduced to what the tests need. Import this file before any script.
 * It doesn't replace testing in Foundry.
 */
const ID = "niks-journal-icon-numbers";

export const DEFAULT_SETTINGS = {
  iconType: "circle", foreColor: "#000000ff", backColor: "#ffffff56", fontFamily: "", fontBold: false,
  fontItalics: false, strokeWidth: 10, iconFontSize: 200, autoFit: false, iconScale: 0.75, fontSize: 48,
  reg_alpha_num: true, reg_num_alpha: true, reg_num: true, reg_alpha_space: false, reg_alpha_dot: false,
  reg_num_dot: false, reg_custom: "", uploadPath: `assets/${ID}`, folderIcon: true, autoPageImage: false,
  followRenames: true, folderIcons: {rows: []}
};

export const settings = {...DEFAULT_SETTINGS};
export const disk = new Set();
export const uploads = [];
export const toasts = [];
export const hooks = {};

Math.clamp ??= (v, min, max) => Math.min(Math.max(v, min), max);

class Operator {}
globalThis._del = new Operator();

function merge(target, changes) {
  for ( let [key, value] of Object.entries(changes) ) {
    const path = key.split(".");
    key = path.pop();
    const parent = path.reduce((o, k) => o[k] ??= {}, target);
    if ( value === _del ) delete parent[key];
    else if ( value?.constructor === Object ) merge(parent[key] ??= {}, value);
    else parent[key] = value;
  }
  return target;
}

export class NoteDocument {
  static DEFAULT_ICON = "icons/svg/book.svg";

  static schema = {fields: {iconSize: {min: 32, initial: 40}, fontSize: {initial: 32}}};

  constructor(data={}, parent=null) {
    merge(this, {texture: {src: NoteDocument.DEFAULT_ICON}, iconSize: 40, fontSize: 32, flags: {}});
    merge(this, data);
    this.parent = parent;
    this.updates = [];
  }

  get schema() { return NoteDocument.schema; }

  get collection() { return this.parent?.notes; }

  get layer() { return this.parent?.layer; }

  updateSource(changes) { merge(this, changes); }

  async update(changes, options) {
    this.updates.push({changes, options});
    merge(this, changes);
  }
}
globalThis.NoteDocument = NoteDocument;

/** A scene that contains the given notes. */
export function makeScene(notes=[]) {
  const scene = {isView: true, grid: {size: 100}, layer: {history: []}, updates: [], name: "Scene"};
  scene.notes = {
    contents: notes,
    has: id => notes.some(n => n.id === id),
    filter: fn => notes.filter(fn),
    [Symbol.iterator]: () => notes[Symbol.iterator]()
  };
  scene.updateEmbeddedDocuments = async (type, updates, options) => {
    scene.updates.push({updates, options});
    for ( const {_id, ...changes} of updates ) merge(notes.find(n => n.id === _id), changes);
  };
  for ( const note of notes ) note.parent = scene;
  return scene;
}

const collection = docs => Object.assign([...docs], {get: id => docs.find(d => d.id === id)});

export function makeEntry(id, name, pages=[], extra={}) {
  const entry = {documentName: "JournalEntry", id, name, ...extra};
  const docs = pages.map(p => ({documentName: "JournalEntryPage", parent: entry, sort: 0, ...extra, ...p}));
  entry.pages = {get: pid => docs.find(p => p.id === pid), contents: docs};
  return entry;
}

export function setWorld({scenes=[], journal=[]}={}) {
  game.scenes = scenes;
  game.journal = collection(journal);
}

const picker = {
  async browse(source, folder) {
    if ( ![...disk].some(f => f.startsWith(`${folder}/`)) ) throw new Error("does not exist");
    return {files: [...disk].filter(f => f.startsWith(`${folder}/`)).map(encodeURI)};
  },
  async createDirectory() {},
  async upload(source, folder, file) {
    const path = `${folder}/${file.name}`;
    uploads.push(path);
    disk.add(path);
    return {path: encodeURI(path)};
  }
};

export const user = {id: "gm", isGM: true, isActiveGM: true, can: () => true};

globalThis.CONFIG = {debug: {}, JournalEntry: {noteIcons: {Village: "icons/svg/village.svg", Book: "icons/svg/book.svg"}}};
globalThis.Hooks = {on: (name, fn) => (hooks[name] ??= []).push(fn)};
globalThis.canvas = {scene: null};
globalThis.game = {
  i18n: {localize: k => k, format: k => k, lang: "en"},
  settings: {get: (ns, key) => settings[key], set: async (ns, key, value) => settings[key] = value},
  user,
  users: {get: id => id === user.id ? user : null, get activeGM() { return user.isActiveGM ? user : null; }}
};
globalThis.ui = {notifications: Object.fromEntries(["info", "warn", "error"].map(level => {
  return [level, message => {
    toasts.push(message);
    return {update() {}};
  }];
}))};
globalThis.foundry = {
  applications: {
    api: {ApplicationV2: class {}, HandlebarsApplicationMixin: Base => Base},
    apps: {FilePicker: {implementation: picker}}
  },
  utils: {
    isEmpty: o => !Object.keys(o).length,
    hasProperty: (o, path) => path.split(".").every(k => (o = o?.[k]) !== undefined),
    srcExists: async src => disk.has(decodeURI(src))
  }
};

/** Reset everything between tests. */
export function reset() {
  Object.assign(settings, structuredClone(DEFAULT_SETTINGS));
  Object.assign(user, {isGM: true, isActiveGM: true});
  disk.clear();
  uploads.length = toasts.length = 0;
  setWorld();
}
reset();
