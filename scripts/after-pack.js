// Trim files the app does not need at runtime to keep the installer small,
// and embed the real Temp Mail icon into the exe (electron-builder cannot
// edit the exe icon when building on Linux without Wine).
const fs = require('fs');
const path = require('path');

function embedIcon(exePath, icoPath) {
  const ResEdit = require('resedit');
  const exe = ResEdit.NtExecutable.from(fs.readFileSync(exePath));
  const res = ResEdit.NtExecutableResource.from(exe);
  const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(icoPath));
  const icons = iconFile.icons.map((item) => item.data);
  const groupIds = [...new Set(res.entries.filter((e) => e.type === 14).map((e) => e.id))];
  for (const id of groupIds.length ? groupIds : [1]) {
    ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, id, 1033, icons);
  }
  res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
  console.log('afterPack embedded icon into', path.basename(exePath), 'groups', groupIds);
}

exports.default = async function afterPack(context) {
  const dir = context.appOutDir;
  for (const name of ['LICENSES.chromium.html']) {
    const p = path.join(dir, name);
    if (fs.existsSync(p)) { fs.unlinkSync(p); console.log('afterPack removed', name); }
  }
  if (context.electronPlatformName === 'win32') {
    embedIcon(path.join(dir, 'TempMail.exe'), path.join(context.packager.projectDir, 'build', 'icon.ico'));
  }
};
