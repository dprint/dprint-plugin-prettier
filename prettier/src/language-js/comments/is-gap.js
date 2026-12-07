/** @returns {boolean | undefined} */ function isGap(/** @type {string} */ text, /** @type {import("../print-options.js").JsPrintOptions} */ { parser }) {
  if (parser === "flow" || parser === "babel-flow") {
    // Example: (a /* b */ /* : c */)
    //                gap ^^^^
    text = text.replaceAll(/[\s(]/g, "");
    return text === "" || text === "/*" || text === "/*::";
  }
}

export default isGap;
