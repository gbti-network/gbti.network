// sow-518: the address of a page that a claimed listing publishes, as a same-site path. Its own file because the signup
// Worker, the claim page and the 404 page all need it, and none of them should carry another's code for it.
const ITEM_PATH_RE = /^\/(projects|prompts)\/([a-z0-9][a-z0-9-]{0,199})\/?$/;

/** `/projects/x` or `/projects/x/` -> `/projects/x/`; '' for anything else. */
export function itemPath(pathname) {
  const m = ITEM_PATH_RE.exec(String(pathname ?? ''));
  return m ? `/${m[1]}/${m[2]}/` : '';
}
