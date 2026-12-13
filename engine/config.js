const path = require('node:path');
const os = require('node:os');
module.exports = {
  version: '1.0.13', port: Number(process.env.BLOGAUTO_NEXT_PORT || 46322),
  root: path.resolve(process.env.BLOGAUTO_NEXT_DATA || path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'BlogAutoNext')),
  legacyRoot: path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'naverblog-extention', 'runtime'),
  core: path.resolve(__dirname, '../vendor/blogauto/src/lib'),
  extension: path.resolve(__dirname, '../extension')
};
