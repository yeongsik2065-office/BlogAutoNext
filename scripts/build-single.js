const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {Zip,ZipDeflate,ZipPassThrough}=require('fflate');

module.exports=function buildSingle(folder,version,csc){
  const root=path.resolve(__dirname,'..');
  const output=path.join(root,'dist',`BlogAutoNext-${version}-win-x64.exe`);
  const zipPath=path.join(root,'dist',`BlogAutoNext-${version}-payload.zip`);
  const sourcePath=path.join(root,'dist',`BlogAutoNext-${version}-Setup.cs`);
  const identity=require('../extension-identity.json');
  const source=fs.readFileSync(path.join(__dirname,'Setup.cs'),'utf8').replaceAll('__VERSION__',version).replaceAll('__EXTENSION_ID__',identity.id);
  fs.writeFileSync(sourcePath,source);
  const files=[];
  const walk=dir=>{for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const full=path.join(dir,entry.name);if(entry.isDirectory())walk(full);else if(entry.isFile())files.push(full);}};
  walk(folder);files.sort();
  if(!files.some(file=>path.relative(folder,file).replaceAll('\\','/')==='extension/manifest.json'))throw Error('Extension manifest missing from payload');
  let archiveError=null;
  const fd=fs.openSync(zipPath,'w');
  try{
    const zip=new Zip((error,data)=>{if(error){archiveError=error;return;}fs.writeSync(fd,data);});
    for(const file of files){
      const name=path.relative(folder,file).replaceAll('\\','/');
      const member=/\.(png|jpe?g|webp|zip|gz|woff2?|pdf)$/i.test(name)?new ZipPassThrough(name):new ZipDeflate(name,{level:6});
      member.mtime=new Date('1980-01-01T00:00:00Z');
      zip.add(member);
      const input=fs.openSync(file,'r');
      try{const block=Buffer.allocUnsafe(256*1024);let read;while((read=fs.readSync(input,block,0,block.length,null))>0)member.push(block.subarray(0,read));member.push(new Uint8Array(0),true);}finally{fs.closeSync(input);}
      if(archiveError)throw archiveError;
    }
    zip.end();if(archiveError)throw archiveError;
  }finally{fs.closeSync(fd);}
  try{
    execFileSync(csc,['/nologo','/codepage:65001','/target:winexe','/platform:anycpu','/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll','/reference:System.Web.Extensions.dll','/reference:System.IO.Compression.dll','/reference:System.IO.Compression.FileSystem.dll','/out:'+output,sourcePath],{stdio:'inherit',windowsHide:true});
    const archive=fs.openSync(zipPath,'r'),exe=fs.openSync(output,'a');
    try{
      const size=fs.statSync(zipPath).size,hash=crypto.createHash('sha256'),block=Buffer.allocUnsafe(1024*1024);let offset=0,read;
      while((read=fs.readSync(archive,block,0,Math.min(block.length,size-offset),offset))>0){const bytes=block.subarray(0,read);fs.writeSync(exe,bytes);hash.update(bytes);offset+=read;}
      if(offset!==size)throw Error('Payload copy incomplete');
      const footer=Buffer.alloc(56);footer.writeBigInt64LE(BigInt(size),0);hash.digest().copy(footer,8);footer.write('BLOGAUTONEXTZIP1',40,'ascii');fs.writeSync(exe,footer);
    }finally{fs.closeSync(archive);fs.closeSync(exe);}
  }finally{fs.rmSync(zipPath,{force:true});fs.rmSync(sourcePath,{force:true});}
};
