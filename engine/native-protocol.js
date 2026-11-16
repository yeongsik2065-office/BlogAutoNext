const {Transform}=require('node:stream');
class Decoder extends Transform{
  constructor(){super({readableObjectMode:true});this.pending=Buffer.alloc(0);}
  _transform(chunk,_encoding,done){
    try{
      this.pending=Buffer.concat([this.pending,chunk]);
      while(this.pending.length>=4){
        const size=this.pending.readUInt32LE(0);if(size>1024*1024 || size===0)throw Error('Invalid native message length');
        if(this.pending.length<size+4)break;
        this.push(JSON.parse(this.pending.subarray(4,size+4).toString('utf8')));this.pending=this.pending.subarray(size+4);
      }
      done();
    }catch(e){done(e);}
  }
}
function encode(value){const data=Buffer.from(JSON.stringify(value)),header=Buffer.alloc(4);header.writeUInt32LE(data.length);return Buffer.concat([header,data]);}
module.exports={Decoder,encode};
