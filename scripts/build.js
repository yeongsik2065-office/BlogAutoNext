const fs=require('node:fs');const path=require('node:path');const {execFileSync}=require('node:child_process');
const crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),version=require('../package.json').version;
const output=path.join(root,'dist',`BlogAutoNext-${version}-win-x64`);
fs.mkdirSync(output,{recursive:true});
for(const name of ['engine','extension','vendor','licenses','node_modules','extension-identity.json','package.json','NOTICE.md','LICENSE','README.md'])fs.cpSync(path.join(root,name),path.join(output,name),{recursive:true,force:true});
// A content fingerprint detects changes even when the public version stays the same.
const extensionDir=path.join(output,'extension'),extensionFiles=[];
function collectExtension(dir){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);if(entry.isDirectory())collectExtension(file);else if(!['build-id.js','build-id.json'].includes(path.relative(extensionDir,file)))extensionFiles.push(file);}}
collectExtension(extensionDir);const hash=crypto.createHash('sha256');
for(const file of extensionFiles.sort()){hash.update(path.relative(extensionDir,file).replaceAll('\\','/'));hash.update('\0');hash.update(fs.readFileSync(file));}
const extensionBuildId=hash.digest('hex');
fs.writeFileSync(path.join(extensionDir,'build-id.js'),`const EXTENSION_BUILD_ID = '${extensionBuildId}';\n`);
fs.writeFileSync(path.join(extensionDir,'build-id.json'),JSON.stringify({id:extensionBuildId})+'\n');
const node=process.env.BLOGAUTO_NODE_BINARY || path.join(process.env.ProgramFiles || 'C:\\Program Files','nodejs','node.exe');
fs.copyFileSync(node,path.join(output,'node.exe'));
const csc=path.join(process.env.WINDIR || 'C:\\Windows','Microsoft.NET','Framework64','v4.0.30319','csc.exe');
const hostSource=path.join(__dirname,'NativeHost.cs'),hostBinary=path.join(output,'native-host.exe');
if(!fs.existsSync(hostBinary) || fs.statSync(hostBinary).mtimeMs<fs.statSync(hostSource).mtimeMs)
  execFileSync(csc,['/nologo','/codepage:65001','/target:exe','/platform:anycpu','/out:'+hostBinary,hostSource],{stdio:'inherit',windowsHide:true});
for(const name of ['install.ps1','uninstall.ps1','stop-helper.cmd','stop-helper.ps1'])fs.copyFileSync(path.join(__dirname,name),path.join(output,name));
const dependencyNotices=[];
function visit(dir){for(const item of fs.readdirSync(dir,{withFileTypes:true})){if(item.isDirectory()){if(item.name!=='.bin')visit(path.join(dir,item.name));}else if(item.name==='package.json'){
  try{const p=JSON.parse(fs.readFileSync(path.join(dir,item.name),'utf8'));if(p.name && p.version)dependencyNotices.push(`${p.name}@${p.version}: ${typeof p.license==='object'?JSON.stringify(p.license):p.license || 'see package license'} (${path.relative(output,dir)})`);}catch{}
}}}
visit(path.join(output,'node_modules'));fs.writeFileSync(path.join(output,'licenses','DEPENDENCIES.txt'),[...new Set(dependencyNotices)].sort().join('\n')+'\n');
// Node carries its complete third-party notices, distributed verbatim with this runtime.
const nodeLicense=path.join(root,'licenses','Node-LICENSE.txt');
if(!fs.existsSync(nodeLicense))throw Error('Bundled Node LICENSE file is required: '+nodeLicense);
fs.copyFileSync(nodeLicense,path.join(output,'licenses','Node-LICENSE.txt'));
require('./build-single')(output,version,csc);
console.log(path.join(root,'dist',`BlogAutoNext-${version}-win-x64.exe`));
