export async function readSubsidiaryLogo(file){
 if(!file||!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error('Seleccione un logo PNG, JPG o WebP.');
 if(!file.size||file.size>1024*1024)throw Error('El logo debe pesar entre 1 byte y 1 MB.');
 const bytes=new Uint8Array(await file.arrayBuffer());
 const matches=file.type==='image/png'?[137,80,78,71,13,10,26,10].every((b,i)=>bytes[i]===b):file.type==='image/jpeg'?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP';
 if(!matches)throw Error('El contenido del archivo no corresponde a un logo PNG, JPG o WebP válido.');
 const value=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(Error('No fue posible leer el logo. Seleccione el archivo nuevamente.'));reader.readAsDataURL(file);});
 await new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve();image.onerror=()=>reject(Error('La imagen está dañada o no se puede mostrar. Seleccione otro logo.'));image.src=value;});
 return value;
}
