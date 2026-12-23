import { MODULE_ID, STYLE_KEYS, TEMPLATES, loc, warn } from "./constants.js";
import { normalizePath, uploadFolder } from "./icon-files.js";
import { getNoteFlags } from "./notes.js";
import { activateColorFields, styleFieldsContext } from "./style-ui.js";

const PREFIX = `flags.${MODULE_ID}.`;
const SETTING = "notePalette";

/** Palettes whose section is open. The palette re-renders often. */
const openSections = new WeakSet();

/**
 * Add the automatic icon fields to Foundry's Note Palette while it edits the selected notes. The palette only applies
 * fields the user changed. While it sets defaults for new notes it gets no fields: the automatic icon of a new note
 * comes from its name and the default style.
 * @param {foundry.applications.sheets.palette.NotePalette} app
 */
export async function injectPaletteFields(app) {
  const notes = app.isSelect ? app.controlled : [];
  if ( !notes.length ) return;
  const flags = notes.map(n => getNoteFlags(n));
  const html = await foundry.applications.handlebars.renderTemplate(TEMPLATES.notePalette, {
    ...styleFieldsContext(flags[0], PREFIX, app.id),
    flags: flags[0]
  });
  const form = app.form;
  if ( !form?.isConnected ) return;
  form.querySelector(".njin-palette")?.remove();
  const details = foundry.utils.parseHTML(html);
  const sections = form.querySelectorAll("details");
  if ( sections.length ) sections[sections.length - 1].after(details);
  else form.prepend(details);
  details.open = openSections.has(app);
  details.addEventListener("toggle", () => openSections[details.open ? "add" : "delete"](app));
  showHintsAsTooltips(details);
  activateColorFields(details);
  for ( const key of ["autoIcon", ...STYLE_KEYS] ) {
    if ( flags.every(f => f[key] === flags[0][key]) ) continue;
    markMixed(app, form.elements[`${PREFIX}${key}`]);
  }
}

/** The selected notes have different values for this field. */
function markMixed(app, input) {
  if ( input.type !== "hidden" ) return app._setPlaceholder(input);
  // Colors: the picker keeps the first note's color, so changing only the opacity doesn't turn everything black
  const label = input.closest(".njin-color").querySelector(".njin-alpha-value");
  label.textContent = "≠";
  label.dataset.tooltipText = loc("Palette.MixedColors");
}

/** The palette has little room and shows hints as tooltips. It did that before our fields were added. */
function showHintsAsTooltips(root) {
  for ( const hint of root.querySelectorAll("p.hint:not(.njin-font-warning)") ) {
    const label = hint.closest(".form-group")?.querySelector("label");
    if ( !label ) continue;
    label.classList.add("info");
    label.dataset.tooltipText = hint.textContent;
    const icon = document.createElement("i");
    icon.className = "fa-solid fa-circle-info";
    icon.inert = true;
    label.append(icon);
    hint.hidden = true;
  }
}

/**
 * Remove one note's icon from the palette's defaults for new notes. It gets there with the palette's "clone settings"
 * button, and before 14.3.0 just by opening the palette. Every new note would then start with that icon text, or with
 * the automatic icon turned off.
 */
export function cleanPalette() {
  const stored = game.settings.storage.get("client").getItem(`core.${SETTING}`);
  if ( !stored ) return;
  const data = JSON.parse(stored);
  const hasFlags = !!data?.flags?.[MODULE_ID];
  const hasIcon = normalizePath(data?.texture?.src ?? "").startsWith(`${uploadFolder()}/`);
  if ( !hasFlags && !hasIcon ) return;
  if ( hasFlags ) delete data.flags[MODULE_ID];
  if ( hasIcon ) data.texture.src = NoteDocument.DEFAULT_ICON;
  game.settings.set("core", SETTING, data);
}

export function registerPaletteHooks() {
  try {
    cleanPalette();
  } catch(err) {
    warn("Could not check the note palette.", err);
  }
  Hooks.on("clientSettingChanged", key => {
    if ( key === `core.${SETTING}` ) cleanPalette();
  });
}
