import manifest from "./material-icons.js";

function lookup(map, name) {
  return map && Object.hasOwn(map, name) ? map[name] : undefined;
}

export function materialIcon(entry, open, light) {
  const name = entry.name.toLowerCase();
  const variant = light ? manifest.light : undefined;
  let icon;

  if (entry.dir) {
    const map = open ? "folderNamesExpanded" : "folderNames";
    icon = lookup(variant?.[map], name) ?? lookup(manifest[map], name);
    icon ??= open ? manifest.folderExpanded : manifest.folder;
  } else {
    icon = lookup(variant?.fileNames, name) ?? lookup(manifest.fileNames, name);
    for (let dot = name.indexOf("."); !icon && dot !== -1; dot = name.indexOf(".", dot + 1)) {
      const extension = name.slice(dot + 1);
      icon = lookup(variant?.fileExtensions, extension) ?? lookup(manifest.fileExtensions, extension);
    }
    icon ??= manifest.file;
  }

  return "mods/files-material/icons/" + manifest.iconDefinitions[icon].iconPath.split("/").pop();
}
