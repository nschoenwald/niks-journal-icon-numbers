import { NoteDocument, disk, hooks, makeEntry, makeScene, reset, setWorld, settings, toasts, user } from "./foundry-stub.js";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  findIconNotes, removeRedundantStyles, restoreMissingIcons, updateIcons, updateInheritedIcons
} from "../scripts/icon-batch.js";
import { clearFileCache } from "../scripts/icon-files.js";
import { applyIcon, getNoteFlags, onPreCreateNote, onPreUpdateNote, onUpdateNote } from "../scripts/notes.js";
import { registerRenameHooks } from "../scripts/renames.js";

const ID = "niks-journal-icon-numbers";
const tavern = makeEntry("e", "12 Tavern", [{id: "p", name: "12a Cellar"}]);
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

beforeEach(() => {
  reset();
  clearFileCache();
  setWorld({journal: [tavern]});
});

/** A note that is saved in a scene. */
function saved(data) {
  const note = new NoteDocument({id: "n", entryId: "e", ...data});
  makeScene([note]);
  return note;
}

const autoFlags = (extra={}) => ({flags: {[ID]: {autoIcon: true, iconText: "12", ...extra}}});

/* Defaults of the Map Note window */

test("a new note gets an automatic icon from its label", () => {
  const flags = getNoteFlags(new NoteDocument({entryId: "e", pageId: "p"}));
  assert.deepEqual([flags.autoIcon, flags.iconText], [true, "12a"]);
});

test("an existing note keeps the icon somebody chose", () => {
  assert.equal(getNoteFlags(saved({texture: {src: "house.webp"}})).autoIcon, false);
  assert.equal(getNoteFlags(saved({})).autoIcon, true);
});

test("an automatic icon that was turned off stays off", () => {
  assert.equal(getNoteFlags(saved({flags: {[ID]: {autoIcon: false, iconText: "12"}}})).autoIcon, false);
});

/* Creating notes */

function create(data) {
  const note = new NoteDocument(data, makeScene());
  onPreCreateNote(note, data);
  return note;
}

test("a note created without the window gets icon and size", () => {
  const note = create({entryId: "e"});
  assert.deepEqual(note.flags[ID], {autoIcon: true, iconText: "12"});
  assert.deepEqual([note.iconSize, note.fontSize], [75, 48]);
});

test("a note created with its own icon is left alone", () => {
  const note = create({entryId: "e", texture: {src: NoteDocument.DEFAULT_ICON}});
  assert.equal(note.flags[ID], undefined);
  assert.equal(note.iconSize, 40);
});

test("a note without a number uses its folder's icon", () => {
  setWorld({journal: [makeEntry("v", "Mill", [], {folder: {name: "village"}})]});
  assert.equal(create({entryId: "v"}).texture.src, "icons/svg/village.svg");
});

test("only differences from the default style are stored", () => {
  const note = create({entryId: "e", texture: {src: "x"}, ...autoFlags({iconType: "circle", strokeWidth: 20, iconFontSize: null})});
  assert.deepEqual(note.flags[ID], {autoIcon: true, iconText: "12", strokeWidth: 20});
});

/* Updating notes */

test("a style set back to the default is removed", () => {
  const changes = {flags: {[ID]: {strokeWidth: 10, fontBold: false, iconType: "square"}}};
  onPreUpdateNote(saved(autoFlags({strokeWidth: 20})), changes);
  assert.deepEqual(changes.flags[ID], {strokeWidth: _del, iconType: "square"});
});

test("turning icons on in bulk takes each note's own text", () => {
  const changes = {flags: {[ID]: {autoIcon: true}}};
  onPreUpdateNote(saved({}), changes);
  assert.equal(changes.flags[ID].iconText, "12");
});

test("the icon update stays out of the undo history, and undo restores the old icon", async () => {
  const note = saved({texture: {src: "house.webp"}, ...autoFlags()});
  const entry = {type: "update", data: [{_id: "n", flags: {[ID]: _del}}]};
  note.layer.history.push(entry);
  onUpdateNote(note, {flags: {[ID]: {autoIcon: true}}}, {}, user.id);
  await settle();
  assert.match(note.texture.src, /_12\.svg$/);
  assert.equal(note.updates[0].options.isUndo, true);
  assert.equal(entry.data[0].texture.src, "house.webp");
});

test("a player who can't create the folder asks the GM", async () => {
  Object.assign(user, {isGM: false, isActiveGM: false});
  const note = saved(autoFlags());
  await applyIcon(note);
  assert.equal(note.flags[ID].pendingIcon, true);
  assert.deepEqual(toasts, ["NJIN.Notifications.WaitingForGM"]);
  Object.assign(user, {isGM: true, isActiveGM: true});
  await applyIcon(note);
  assert.equal(note.flags[ID].pendingIcon, undefined);
  assert.match(note.texture.src, /_12\.svg$/);
});

/* Renames */

registerRenameHooks();

function rename(doc, name) {
  const options = {};
  const changes = {name};
  hooks[`preUpdate${doc.documentName}`][0](doc, changes, options);
  doc.name = name;
  hooks[`update${doc.documentName}`][0](doc, changes, options);
}

test("notes follow a page that was imported with its entry", async () => {
  const entry = makeEntry("e2", "Chapter", [{id: "p", name: "12 Tavern"}]);
  const note = saved({entryId: "e2", pageId: "p", ...autoFlags()});
  setWorld({journal: [entry], scenes: [note.parent]});
  rename(entry.pages.get("p"), "14 Tavern");
  await settle();
  assert.equal(note.flags[ID].iconText, "14");
});

test("text typed by hand survives a rename", async () => {
  const entry = makeEntry("e2", "12 Tavern");
  const note = saved({entryId: "e2", ...autoFlags({iconText: "X"})});
  setWorld({journal: [entry], scenes: [note.parent]});
  rename(entry, "14 Tavern");
  await settle();
  assert.equal(note.flags[ID].iconText, "X");
});

test("renaming a compendium entry doesn't touch the world", async () => {
  const note = saved(autoFlags());
  setWorld({journal: [tavern], scenes: [note.parent]});
  rename(makeEntry("e", "12 Tavern", [], {pack: "world.pack"}), "15 Tavern");
  await settle();
  assert.equal(note.flags[ID].iconText, "12");
});

/* Many notes at once */

test("a new default style only redraws notes that use it", async () => {
  const notes = [
    new NoteDocument({id: "a", ...autoFlags()}),
    new NoteDocument({id: "b", texture: {src: "own.svg"}, ...autoFlags({iconType: "diamond"})})
  ];
  setWorld({scenes: [makeScene(notes)]});
  settings.iconType = "square";
  const {total} = await updateInheritedIcons(["iconType"], "");
  assert.equal(total, 1);
  assert.equal(notes[1].texture.src, "own.svg");
});

test("old notes lose the style fields that match the default", async () => {
  const note = saved(autoFlags({iconType: "circle", strokeWidth: 30, foreColor: "#000000FF", backColor: "#ffffff57"}));
  setWorld({scenes: [note.parent]});
  await removeRedundantStyles();
  assert.deepEqual(note.flags[ID], {autoIcon: true, iconText: "12", strokeWidth: 30});
});

test("an imported scene only gets the icons that are missing", async () => {
  disk.add("other/there.svg");
  const notes = [
    new NoteDocument({id: "a", texture: {src: "other/there.svg"}, ...autoFlags()}),
    new NoteDocument({id: "b", texture: {src: "other/gone.svg"}, ...autoFlags()})
  ];
  await restoreMissingIcons([makeScene(notes)]);
  assert.equal(notes[0].texture.src, "other/there.svg");
  assert.match(notes[1].texture.src, /_12\.svg$/);
});

test("a note deleted while its icon is created doesn't stop the others", async () => {
  const notes = [new NoteDocument({id: "a", ...autoFlags()}), new NoteDocument({id: "b", ...autoFlags()})];
  const scene = makeScene(notes);
  const run = updateIcons(findIconNotes([scene]));
  notes.shift();
  assert.equal((await run).failed, 0);
  assert.match(notes[0].texture.src, /_12\.svg$/);
});
