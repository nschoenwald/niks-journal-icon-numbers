import { MODULE_ID, TEMPLATES, loc, warn } from "../constants.js";
import { clearStyleChanges, findIconNotes, updateIcons } from "../icon-batch.js";
import { clearFileCache } from "../icon-files.js";
import { defaultIconSize } from "../new-notes.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Regenerate the icon files of all notes with an automatic icon, in every scene of the world.
 * @param {object} options
 * @param {boolean} options.useDefaults  Replace each note's style and size with the world defaults.
 * @returns {Promise<number>}  The number of notes rebuilt.
 */
export async function rebuildIcons({useDefaults=false}={}) {
  const targets = findIconNotes(game.scenes);
  if ( !targets.length ) {
    ui.notifications.info(loc("Rebuild.None"));
    return 0;
  }
  clearFileCache();
  const options = {message: loc("Rebuild.Progress")};
  if ( useDefaults ) {
    options.getStyle = () => ({});
    options.getChanges = note => ({...clearStyleChanges(note), iconSize: defaultIconSize(note.parent.grid.size)});
  }
  const {total, failed} = await updateIcons(targets, options);
  if ( failed ) ui.notifications.warn(loc("Rebuild.Failed", {failed, total}));
  else ui.notifications.info(loc("Rebuild.Done", {count: total}));
  return total - failed;
}

/**
 * Settings menu that asks how to rebuild the icons.
 */
export default class RebuildIcons extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: `${MODULE_ID}-rebuild`,
    tag: "form",
    classes: ["njin-config"],
    window: {
      title: "NJIN.Rebuild.Title",
      icon: "fa-solid fa-arrows-rotate",
      contentClasses: ["standard-form"]
    },
    position: {width: 480},
    form: {
      handler: RebuildIcons.#onSubmit,
      closeOnSubmit: true
    }
  };

  static PARTS = {
    body: {template: TEMPLATES.rebuild},
    footer: {template: "templates/generic/form-footer.hbs"}
  };

  /** @override */
  async _prepareContext(options) {
    return {
      rootId: this.id,
      buttons: [{type: "submit", icon: "fa-solid fa-arrows-rotate", label: "NJIN.Rebuild.Submit"}]
    };
  }

  static async #onSubmit(event, form, formData) {
    rebuildIcons({useDefaults: formData.object.mode === "defaults"})
      .catch(err => warn("Could not rebuild the icons.", err));
  }
}
