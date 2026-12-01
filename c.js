// kdb+ IPC JavaScript codec, performance-oriented revision.
// Preserves the legacy serialize/deserialize API and type mappings.
var kdbEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
var kdbDecoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8', {ignoreBOM:true}) : null;
function u8u16(s) {
  if (kdbEncoder) return kdbEncoder.encode(s);
  var a=[];
  for(var i=0;i<s.length;i++) {
    var c=s.charCodeAt(i);
    if(c>=0xd800 && c<=0xdbff) {
      var d=s.charCodeAt(i+1);
      if(d>=0xdc00 && d<=0xdfff){c=0x10000+((c-0xd800)<<10)+d-0xdc00;i++;}else c=0xfffd;
    } else if(c>=0xdc00 && c<=0xdfff)c=0xfffd;
    if(c<128)a.push(c);
    else if(c<2048)a.push(192|(c>>6),128|(c&63));
    else if(c<65536)a.push(224|(c>>12),128|((c>>6)&63),128|(c&63));
    else a.push(240|(c>>18),128|((c>>12)&63),128|((c>>6)&63),128|(c&63));
  }
  return new Uint8Array(a);
}
function u16u8(a) {
  if(kdbDecoder)return kdbDecoder.decode(a instanceof Uint8Array?a:new Uint8Array(a));
  var s='';
  for(var i=0;i<a.length;) {
    var c=a[i++], n=0, min=0;
    if(c<128){s+=String.fromCharCode(c);continue;}
    if(c>=194&&c<=223){n=1;min=128;c&=31;}
    else if(c>=224&&c<=239){n=2;min=2048;c&=15;}
    else if(c>=240&&c<=244){n=3;min=65536;c&=7;}
    else {s+='\ufffd';continue;}
    while(n && i<a.length && (a[i]&192)===128){c=(c<<6)|(a[i++]&63);n--;}
    if(n||c<min||c>0x10ffff||(c>=0xd800&&c<=0xdfff))s+='\ufffd';
    else if(c<65536)s+=String.fromCharCode(c);
    else {c-=65536;s+=String.fromCharCode(0xd800+(c>>10),0xdc00+(c&1023));}
  }
  return s;
}
function kdbBytes(x){return x instanceof Uint8Array?x:ArrayBuffer.isView(x)?new Uint8Array(x.buffer,x.byteOffset,x.byteLength):new Uint8Array(x);}
function compressed(x){return kdbBytes(x)[2]===1;}
function uncompress(x){
  var b=kdbBytes(x);
  if(b.length<13)throw new RangeError('truncated compressed IPC message');
  var le=b[0]===1, usize=new DataView(b.buffer,b.byteOffset,b.byteLength).getUint32(8,le);
  if(usize<8)throw new RangeError('invalid expanded length');
  var dst=new Uint8Array(usize), aa=new Int32Array(256);
  dst.set(b.subarray(0,8));dst[2]=0;
  new DataView(dst.buffer).setUint32(4,usize,le);
  var s=8,p=8,d=12,mask=0,f=0;
  while(s<usize){
    if(!mask){
      if(d>=b.length)throw new RangeError('truncated compression flags');
      f=b[d++];
      mask=1;
    }
    var match=f&mask,n=0;
    if(match){
      if(d+2>b.length)throw new RangeError('truncated backreference');
      var r=aa[b[d++]], count=b[d++];
      if(r<8||r>=s||s+2+count>usize)throw new RangeError('invalid backreference');
      dst[s++]=dst[r++];dst[s++]=dst[r++];n=count;
      // Overlapping references must expand forwards, not use memmove semantics.
      if(n>=32 && r+n<=s)dst.set(dst.subarray(r,r+n),s);
      else for(var m=0;m<n;m++)dst[s+m]=dst[r+m];
    }else{
      if(d>=b.length)throw new RangeError('truncated literal');
      dst[s++]=b[d++];
    }
    while(p<s-1){aa[dst[p]^dst[p+1]]=p;p++;}
    if(match){s+=n;p=s;}
    mask=(mask<<1)&255;
  }
  return dst;
}
var kdbHex=[];
for(var kdbI=0;kdbI<256;kdbI++)kdbHex[kdbI]=(kdbI<16?'0':'')+kdbI.toString(16);
function deserialize(x){
  var ub=kdbBytes(x);
  if(ub.length<8)throw new RangeError('truncated IPC header');
  if(ub[2]===1)ub=uncompress(ub);
  var dv=new DataView(ub.buffer,ub.byteOffset,ub.byteLength),pos=8,le=ub[0]===1;
  var msDay=86400000,QEpoch=946684800000;
  function rInt8(){return dv.getInt8(pos++);}
  function rUInt8(){return dv.getUint8(pos++);}
  function rBool(){return rUInt8()===1;}
  function rChar(){return String.fromCharCode(rInt8());}
  function rGuid(){
    var p=pos,h=kdbHex;
    if(p+16>ub.length)throw new RangeError('truncated GUID');
    pos=p+16;
    // GUID byte order is independent of the IPC frame's endianness.
    return h[ub[p]]+h[ub[p+1]]+h[ub[p+2]]+h[ub[p+3]]+'-'+
           h[ub[p+4]]+h[ub[p+5]]+'-'+h[ub[p+6]]+h[ub[p+7]]+'-'+
           h[ub[p+8]]+h[ub[p+9]]+'-'+h[ub[p+10]]+h[ub[p+11]]+
           h[ub[p+12]]+h[ub[p+13]]+h[ub[p+14]]+h[ub[p+15]];
  }
  function rInt16(){var v=dv.getInt16(pos,le);pos+=2;return v===-32768?Number.NaN:v===-32767?-Infinity:v===32767?Infinity:v;}
  function rInt32(){var v=dv.getInt32(pos,le);pos+=4;return v===-2147483648?Number.NaN:v===-2147483647?-Infinity:v===2147483647?Infinity:v;}
  function rInt64(){var hi=dv.getInt32(pos+(le?4:0),le),lo=dv.getUint32(pos+(le?0:4),le);pos+=8;return hi*4294967296+lo;}
  function rFloat32(){var v=dv.getFloat32(pos,le);pos+=4;return v;}
  function rFloat64(){var v=dv.getFloat64(pos,le);pos+=8;return v;}
  function rSymbol(){
    var start=pos,limit=Math.min(start+12,ub.length),i=start;
    // Only scan a small prefix before falling back to the UTF-8 decoder.
    for(;i<limit;i++){
      var c=ub[i];
      if(c===0){
        pos=i+1;
        if(i-start===3)return String.fromCharCode(ub[start],ub[start+1],ub[start+2]);
        var s='';
        for(var j=start;j<i;j++)s+=String.fromCharCode(ub[j]);
        return s;
      }
      if(c>=128)break;
    }
    var end=ub.indexOf(0,i);
    if(end<0)throw new RangeError('unterminated symbol');
    var s=u16u8(ub.subarray(start,end));pos=end+1;return s;
  }
  function date(n){return new Date(QEpoch+n);}
  function rTimestamp(){return date(rInt64()/1000000);}
  function rMonth(){return new Date(Date.UTC(2000,rInt32(),1));}
  function rDate(){return date(rInt32()*msDay);}
  function rDateTime(){return date(rFloat64()*msDay);}
  function rTimespan(){return date(rInt64()/1000000);}
  function rMinute(){return date(rInt32()*60000);}
  function rSecond(){return date(rInt32()*1000);}
  function rTime(){return date(rInt32());}
  var readers=[r,rBool,rGuid,null,rUInt8,rInt16,rInt32,rInt64,rFloat32,rFloat64,rChar,rSymbol,rTimestamp,rMonth,rDate,rDateTime,rTimespan,rMinute,rSecond,rTime];
  var widths=[1,1,16,0,1,2,4,8,4,8,1,1,8,4,4,8,8,4,4,4];
  function length(){
    var n=dv.getInt32(pos,le);
    pos+=4;
    if(n<0)throw new RangeError('negative vector length');
    return n;
  }
  function r(){
    var t=rInt8(),i,n,a,keys,vals,o,j;
    if(t<0&&t>-20&&readers[-t])return readers[-t]();
    if(t>99){
      if(t===100){rSymbol();return r();}
      if(t<104)return rInt8()===0&&t===101?null:'func';
      if(t>105)r();
      else for(n=length(),i=0;i<n;i++)r();
      return 'func';
    }
    if(t===99){
      var flip=ub[pos]===98;
      keys=r();
      vals=r();
      if(flip)return [keys,vals];
      o={};
      for(i=0;i<keys.length;i++)o[keys[i]]=vals[i];
      return o;
    }
    pos++;
    if(t===98){
      rInt8();
      keys=r();
      vals=r();
      a=new Array(vals.length?vals[0].length:0);
      for(j=0;j<a.length;j++){
        o={};
        for(i=0;i<keys.length;i++)o[keys[i]]=vals[i][j];
        a[j]=o;
      }
      return a;
    }
    n=length();
    if(!readers[t])throw new Error('unsupported IPC type '+t);
    if(n>(ub.length-pos)/widths[t])throw new RangeError('truncated vector');
    if(t===10){var s=u16u8(ub.subarray(pos,pos+n));pos+=n;return s;}
    a=new Array(n);
    // Dedicated loops avoid polymorphic indirect calls for common numeric vectors.
    if(t===9){for(i=0;i<n;i++,pos+=8)a[i]=dv.getFloat64(pos,le);}
    else if(t===8){for(i=0;i<n;i++,pos+=4)a[i]=dv.getFloat32(pos,le);}
    else if(t===6){for(i=0;i<n;i++)a[i]=rInt32();}
    else if(t===5){for(i=0;i<n;i++)a[i]=rInt16();}
    else if(t===7){for(i=0;i<n;i++)a[i]=rInt64();}
    else if(t===4){for(i=0;i<n;i++)a[i]=ub[pos++];}
    else if(t===1){for(i=0;i<n;i++)a[i]=ub[pos++]===1;}
    else if(t===0){
      // JS numeric arrays are general lists of q float atoms.
      for(i=0;i<n;i++){
        if(ub[pos]===0xf7){pos++;a[i]=rFloat64();}
        else a[i]=r();
      }
    }
    else {var f=readers[t];for(i=0;i<n;i++)a[i]=f();}
    return a;
  }
  return r();
}
// Compute UTF-8 size without allocating an encoded copy.
function kdbUtf8Length(s,start){var n=0;for(var i=start;i<s.length;i++){var c=s.charCodeAt(i);if(c<128)n++;else if(c<2048)n+=2;else if(c>=0xd800&&c<=0xdbff&&s.charCodeAt(i+1)>=0xdc00&&s.charCodeAt(i+1)<=0xdfff){n+=4;i++;}else n+=3;}return n;}
function serialize(x){
  var pos=8,ub,dv;
  // The original maps all JS arrays to general lists, and objects to dictionaries.
  function type(v){
    var kind=typeof v;
    if(kind!=='object')return kind;
    if(v===null)return 'null';
    if(Array.isArray(v))return 'array';
    if(v instanceof Date)return 'date';
    return kind;
  }
  function size(v,symbol){
    if(symbol)return 2+kdbUtf8Length(v,0);
    switch(type(v)){
      case 'null':return 2;
      case 'boolean':return 2;
      case 'number':case 'date':return 9;
      case 'string':return v[0]==='`'?2+kdbUtf8Length(v,1):6+kdbUtf8Length(v,0);
      case 'array':
        var n=6;
        for(const item of v)n+=typeof item==='number'?9:size(item,false);
        return n;
      case 'object':var keys=Object.keys(v),n=13;for(const i of keys)n+=size(i,true);for(var k in v)n+=size(v[k],false);return n;
      default:throw 'bad type '+type(v);
    }
  }
  function byte(v){ub[pos++]=v;}
  function int(v){dv.setInt32(pos,v,true);pos+=4;}
  function float(v){dv.setFloat64(pos,v,true);pos+=8;}
  function utf8(s){
    // Small ASCII keys and symbols can be written directly into the IPC frame.
    if(s.length<=16){
      var start=pos;
      for(var i=0;i<s.length;i++){
        var c=s.charCodeAt(i);
        if(c>=128)break;
        ub[pos++]=c;
      }
      if(i===s.length)return;
      pos=start;
    }
    if(kdbEncoder&&kdbEncoder.encodeInto){
      var result=kdbEncoder.encodeInto(s,ub.subarray(pos));
      if(result.read!==s.length)throw new RangeError('serialization size mismatch');
      pos+=result.written;
    }
    else {
      var a=u8u16(s);
      ub.set(a,pos);
      pos+=a.length;
    }
  }
  function symbol(s){byte(-11);utf8(s);byte(0);}
  function listHeader(n){byte(0);byte(0);int(n);}
  function w(v){
    switch(type(v)){
      case 'null':byte(101);byte(0);break;
      case 'boolean':byte(-1);byte(v?1:0);break;
      case 'number':byte(-9);float(v);break;
      case 'date':byte(-15);float((v.getTime()-v.getTimezoneOffset()*60000)/86400000-10957);break;
      case 'string':if(v[0]==='`')symbol(v.slice(1));else{byte(10);byte(0);var offset=pos;pos+=4;var start=pos;utf8(v);dv.setInt32(offset,pos-start,true);}break;
      case 'array':
        listHeader(v.length);
        for(const item of v){
          if(typeof item==='number'){byte(-9);float(item);}
          else w(item);
        }
        break;
      case 'object':var keys=Object.keys(v),values=[];for(var k in v)values.push(v[k]);byte(99);listHeader(keys.length);for(const i of keys)symbol(i);listHeader(values.length);for(const i of values)w(i);break;
      default:throw 'bad type '+type(v);
    }
  }
  // Native encoding plus a copy avoids a separate UTF-8 sizing pass on long strings.
  if(typeof x==='string'&&x.length>=1024&&x[0]!=='`'&&kdbEncoder){
    var encoded=kdbEncoder.encode(x);
    var buffer=new ArrayBuffer(14+encoded.length),header=new DataView(buffer);
    header.setUint8(0,1);
    header.setUint32(4,buffer.byteLength,true);
    header.setUint8(8,10);
    header.setInt32(10,encoded.length,true);
    new Uint8Array(buffer).set(encoded,14);
    return buffer;
  }
  var ab=new ArrayBuffer(8+size(x,false));ub=new Uint8Array(ab);dv=new DataView(ab);ub[0]=1;dv.setUint32(4,ub.length,true);w(x);
  if(pos!==ub.length)throw new RangeError('serialization size mismatch');
  return ab;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { serialize, deserialize };
}
