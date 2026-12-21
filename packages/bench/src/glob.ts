/**
 * 极简 glob → RegExp，支持 `**`、`*`、`?`、`{a,b}`。路径统一使用 `/` 分隔。
 */
export function globToRegExp(glob: string): RegExp {
  let re = "";
  let i = 0;
  let inBrace = false;
  while (i < glob.length) {
    const c = glob[i]!;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        const slashAfter = glob[i + 2] === "/";
        re += slashAfter ? "(?:.*/)?" : ".*";
        i += slashAfter ? 3 : 2;
        continue;
      }
      re += "[^/]*";
    } else if (c === "?") {
      re += "[^/]";
    } else if (c === "{") {
      inBrace = true;
      re += "(?:";
    } else if (c === "}" && inBrace) {
      inBrace = false;
      re += ")";
    } else if (c === "," && inBrace) {
      re += "|";
    } else if (/[.+^$()|[\]\\]/.test(c)) {
      re += `\\${c}`;
    } else {
      re += c;
    }
    i += 1;
  }
  return new RegExp(`^${re}$`);
}

export function matchAny(file: string, globs: string[]): boolean {
  return globs.some((g) => globToRegExp(g).test(file));
}
