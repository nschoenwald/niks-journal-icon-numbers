import { debug } from "./constants.js";

/**
 * Shows the generated icon on the map while a Map Note window is open. Only the window's preview object is changed, never
 * the document: the icon image isn't saved yet.
 */
export class CanvasPreview {
  /** @param {foundry.applications.sheets.NoteConfig} app */
  constructor(app) {
    this.app = app;
  }

  #request = 0;

  #texture = null;

  /** The map icon of the preview, if the note is on the viewed scene. */
  get icon() {
    const object = this.app._preview?._object;
    return object && !object.destroyed ? object.controlIcon : null;
  }

  /**
   * @param {string} src  The generated icon as a data URL.
   */
  async show(src) {
    const request = ++this.#request;
    if ( !this.icon ) return;
    const image = new Image();
    image.src = src;
    try {
      await image.decode();
    } catch(err) {
      debug("Could not show the icon on the map", err);
      return;
    }
    const icon = this.icon;
    if ( (request !== this.#request) || !icon ) return;
    const texture = PIXI.Texture.from(image);
    icon.texture = texture;
    this.#replace(texture);
  }

  /** Go back to the icon of the preview document. */
  clear() {
    this.#request++;
    if ( !this.#texture ) return;
    if ( this.icon ) this.icon.texture = this.app._preview.texture.src;
    this.#replace(null);
  }

  #replace(texture) {
    const old = this.#texture;
    this.#texture = texture;
    // The map icon switches to the new texture in the next frame, before this priority
    if ( old ) canvas.app.ticker.addOnce(() => old.destroy(true), null, PIXI.UPDATE_PRIORITY.UTILITY);
  }
}
