/**
 * @noct-tech/afr-cli — The afr command-line tool.
 *
 * `afr verify`, `afr inspect`, `afr export` and `afr keys` (CP04).
 */
export const PACKAGE_NAME = "@noct-tech/afr-cli";
export { run, loadTrustedKeyIds, EXIT, type Io } from "./cli.js";
