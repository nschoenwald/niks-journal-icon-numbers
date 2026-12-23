import { MODULE_ID, TEMPLATES, debug, getSetting, warn } from "./constants.js";
import { CanvasPreview } from "./canvas-preview.js";
import { getDefaultStyle } from "./icon-svg.js";
import { matchLabel } from "./matching.js";
import { newNoteDefaults } from "./new-notes.js";
import { injectPaletteFields } from "./note-palette.js";
import { getNoteFlags, hasDefaultIcon, isNewNote, noteLabel } from "./notes.js";
import { IconPreview, activateColorFields, readStyle, styleFieldsContext, writeStyle } from "./style-ui.js";

const PREFIX = `flags.${MODULE_ID}.`;

/**
 * State by sheet that survives re-renders: whether the icon text still follows the label, and the controller of the
 * current listeners. The sheet's form element survives re-renders too, so old listeners must go.
 */
const states = new WeakMap();

/**
 * Add the automatic icon fields to the Note Config sheet, and to the Note Palette, which is a subclass of it.
 * @param {foundry.applications.sheets.NoteConfig} app
 * @param {HTMLElement} element
 * @param {object} context
 * @param {object} options
 */
export function onRenderNoteConfig(app, element, context, options) {
  if ( !app.isEditable || !app.form ) return;
  const isPalette = app instanceof foundry.applications.sheets.palette.NotePalette;
  const inject = isPalette ? injectPaletteFields(app) : injectFields(app, element, options);
  inject.catch(err => {
    element.style.visibility = "";
    warn("Could not add the automatic icon fields.", err);
  });
}

async function injectFields(app, element, options) {
  const form = app.form;
  const note = app.document;
  const isFirst = isNewNote(note) && options.isFirstRender;
  // After a re-render the preview document has the user's unsaved edits, the note itself doesn't.
  const flags = getNoteFlags(note, app._preview?.flags);
  const defaults = isFirst ? getNewNoteDefaults(note) : null;

  // Quick Add: this runs before the browser paints the window, so it never shows.
  const quickAdd = isFirst && getSetting("autoClose") && !!(flags.autoIcon || defaults.texture);
  if ( quickAdd ) element.style.visibility = "hidden";

  const html = await foundry.applications.handlebars.renderTemplate(TEMPLATES.noteConfig, {
    ...styleFieldsContext(flags, PREFIX, app.id),
    flags
  });
  if ( !form.isConnected ) return; // Closed meanwhile
  form.querySelector(".njin-fieldset")?.remove(); // Two renders in quick succession
  const fieldset = foundry.utils.parseHTML(html);
  const iconFieldset = form.querySelector('[name="icon.selected"]')?.closest("fieldset");
  if ( iconFieldset ) iconFieldset.after(fieldset);
  else (form.querySelector(".form-body") ?? form).append(fieldset);

  // The icon text follows the note's label until the user edits it. A stored text follows only if it came from the label.
  // An unsaved note is its own preview: what it has now are the form's values, not stored ones.
  const stored = isNewNote(note) ? undefined : note.flags?.[MODULE_ID];
  let state = states.get(app);
  if ( !state ) {
    state = {followLabel: (stored?.iconText === undefined) || (stored.iconText === (matchLabel(noteLabel(note)) ?? ""))};
    states.set(app, state);
    app.addEventListener("close", () => {
      state.controller?.abort();
      state.canvasPreview.clear();
      states.delete(app);
    }, {once: true});
  }
  state.controller?.abort();
  state.controller = new AbortController();
  state.canvasPreview ??= new CanvasPreview(app);
  const {signal} = state.controller;

  activateColorFields(fieldset);
  const preview = new IconPreview(fieldset);
  preview.onIcon = src => {
    if ( !signal.aborted ) state.canvasPreview.show(src);
  };
  const refresh = () => refreshPreview(form, fieldset, preview, state.canvasPreview);

  form.elements[`${PREFIX}iconText`].addEventListener("input", () => state.followLabel = false);
  form.elements[`${PREFIX}autoIcon`].addEventListener("change", () => state.followLabel = false);
  fieldset.querySelector(".njin-reset-style").addEventListener("click", () => {
    writeStyle(fieldset, PREFIX, getDefaultStyle());
    refresh();
  });

  form.addEventListener("change", event => {
    const name = event.target.name;
    if ( state.followLabel && ["text", "entryId", "pageId"].includes(name) ) {
      updateFromLabel(app, form, mayToggle(note, stored));
    }
    if ( name === `${PREFIX}autoIcon` ) {
      fieldset.querySelector(".njin-auto-fields").hidden = !event.target.checked;
      app.setPosition({height: "auto"});
    }
    refresh();
  }, {signal});
  form.addEventListener("input", event => {
    if ( event.target.name?.startsWith(PREFIX) ) refresh();
  }, {signal});

  if ( isFirst ) applyNewNoteDefaults(form, defaults, flags);
  refresh();
  app.setPosition({height: "auto"});

  if ( quickAdd ) {
    debug("Quick Add: submitting the new note");
    form.requestSubmit();
    // If the note can't be created, the user gets the window back
    setTimeout(() => element.style.visibility = "", 1500);
  }
}

/**
 * Defaults for a new note. Values from the note palette win: they are what the user set up there. A field the user never
 * touched has Foundry's own initial value.
 */
function getNewNoteDefaults(note) {
  const {iconSize, fontSize} = note.schema.fields;
  const isChosen = {
    iconSize: note.iconSize !== iconSize.initial,
    fontSize: note.fontSize !== fontSize.initial,
    texture: !hasDefaultIcon(note)
  };
  return newNoteDefaults(note, key => isChosen[key]);
}

/**
 * May a new label turn the automatic icon on or off? Not if the user already decided, and not if that would replace an
 * icon chosen for an existing note.
 */
function mayToggle(note, stored) {
  const decided = stored?.autoIcon || stored?.iconText;
  return !decided && (isNewNote(note) || hasDefaultIcon(note));
}

function applyNewNoteDefaults(form, defaults, flags) {
  if ( defaults.iconSize ) setValue(form, "iconSize", defaults.iconSize);
  if ( defaults.fontSize ) setValue(form, "fontSize", defaults.fontSize);
  if ( flags.autoIcon || !defaults.texture ) return;
  const isStock = Object.values(CONFIG.JournalEntry.noteIcons).includes(defaults.texture.src);
  if ( !isStock ) setValue(form, "icon.custom", defaults.texture.src);
  setValue(form, "icon.selected", isStock ? defaults.texture.src : "");
}

function setValue(form, name, value) {
  const input = form.elements[name];
  if ( !input ) return;
  input.value = value;
  input.dispatchEvent(new Event("change", {bubbles: true}));
}

/**
 * Recompute the icon text from the label fields of the form.
 * @param {NoteConfig} app
 * @param {HTMLFormElement} form
 * @param {boolean} canToggle  Turn the automatic icon on or off, depending on whether the label matches.
 */
function updateFromLabel(app, form, canToggle) {
  const label = noteLabel({
    text: form.elements.text?.value,
    entryId: form.elements.entryId?.value,
    pageId: form.elements.pageId?.value
  });
  const iconText = matchLabel(label) ?? "";
  if ( !iconText && !canToggle ) return; // Keep the current icon
  form.elements[`${PREFIX}iconText`].value = iconText;
  const auto = form.elements[`${PREFIX}autoIcon`];
  if ( canToggle && (auto.checked !== !!iconText) ) {
    auto.checked = !!iconText;
    form.querySelector(".njin-auto-fields").hidden = !iconText;
    app.setPosition({height: "auto"});
  }
  // The sheet read the form before this change
  app._preview?.updateSource({flags: {[MODULE_ID]: {iconText, autoIcon: auto.checked}}});
}

function refreshPreview(form, fieldset, preview, canvasPreview) {
  if ( form.elements[`${PREFIX}autoIcon`].checked ) {
    preview.showIcon(readStyle(fieldset, PREFIX), form.elements[`${PREFIX}iconText`].value.trim());
  } else {
    const src = form.elements["icon.selected"]?.value || form.elements["icon.custom"]?.value || "";
    preview.showImage(src);
    canvasPreview.clear();
  }
}
