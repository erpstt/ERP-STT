import PDFDocument from 'pdfkit';
import {fileURLToPath} from 'node:url';
import type {DocumentSnapshot,PdfCell} from './document-snapshot-pdf.service.js';
import {safeAccountStatementLogo} from '../../../public/account-statement-pdf-snapshot.js';

// Shared by the screen download and the email attachment. Text and embedded
// raster bytes only: no HTML, remote renderer, external URL or browser process.
export function accountStatementNativePdf(first:DocumentSnapshot,additional:DocumentSnapshot[]=[]):Promise<Buffer>{
 const doc=new PDFDocument({size:'A4',margin:40,bufferPages:true,info:{Title:'Estado de cuenta',Author:first.company,Creator:'GENTIA ERP'}});
 return new Promise((resolve,reject)=>{
  const chunks:Buffer[]=[];doc.on('data',chunk=>chunks.push(chunk));doc.on('error',reject);doc.on('end',()=>resolve(Buffer.concat(chunks)));
  try{
   const font=(name:string)=>fileURLToPath(new URL(`../../../public/assets/pdfjs-6.5.438/standard_fonts/LiberationSans-${name}.ttf`,import.meta.url));
   doc.registerFont('Regular',font('Regular')).registerFont('Bold',font('Bold'));
   const left=40,width=doc.page.width-80,bottom=doc.page.height-63,navy='#0b3270',muted='#61768a',green='#08785e';let y=40;
   const clean=(value:unknown)=>String(value??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'');
   const write=(value:unknown,x:number,top:number,w:number,size=9,bold=false,align:'left'|'right'='left',color=navy)=>{doc.font(bold?'Bold':'Regular').fontSize(size).fillColor(color).text(clean(value),x,top,{width:w,align,lineBreak:false});};
   const wrap=(value:unknown,w:number,size=9,bold=false)=>{doc.font(bold?'Bold':'Regular').fontSize(size);const lines:string[]=[];for(const paragraph of clean(value).split('\n')){let line='';for(const word of paragraph.split(/\s+/)){if(!word)continue;if(doc.widthOfString(line+(line?' ':'')+word)<=w){line+=(line?' ':'')+word;continue;}if(line)lines.push(line);line='';for(const char of word){if(line&&doc.widthOfString(line+char)>w){lines.push(line);line='';}line+=char;}}lines.push(line);}return lines;};
   const block=(value:unknown,x:number,top:number,w:number,size=9,bold=false,align:'left'|'right'='left',color=navy)=>{const lines=wrap(value,w,size,bold);lines.forEach((line,i)=>write(line,x,top+i*(size+4),w,size,bold,align,color));return lines.length*(size+4);};
   const parts=(value='')=>{const[label,...rest]=value.split('\n');return{label,value:rest.join('\n')};};
   for(const [sectionIndex,input]of [first,...additional].entries()){
   if(sectionIndex){doc.addPage();y=40;}
   const [party,details,balance,,aging,,documents,...summary]=input.blocks,cutoff=input.period.replace(/^Fecha de corte:\s*/i,'');
   write('GENTIA · INFORMES Y DOCUMENTOS',left,y,width,7,true,'left','#078574');y+=22;
   let titleX=left;const logo=safeAccountStatementLogo(input.companyLogo);
   if(logo){try{doc.image(Buffer.from(logo.split(',')[1],'base64'),left,y,{fit:[76,58],align:'center',valign:'center'});titleX+=91;}catch{/* An optional damaged logo cannot block the statement. */}}
   const titleWidth=width-150-(titleX-left);const titleHeight=block('Estado de cuenta',titleX,y,titleWidth,22,true),companyHeight=block(input.company,titleX,y+titleHeight+7,titleWidth,9,true);
   write('Fecha de corte',left+width-140,y+2,140,8,false,'right',muted);write(cutoff,left+width-140,y+19,140,10,true,'right');block(input.currency,left+width-140,y+39,140,8,false,'right',muted);
   y+=Math.max(67,titleHeight+companyHeight+12);doc.moveTo(left,y).lineTo(left+width,y).lineWidth(2).strokeColor('#0e9d82').stroke();y+=20;
   const infoWidth=width*.65,padding=14,nameLines=wrap(party.text,infoWidth-2*padding,12,true),detailLines=wrap(details.text,infoWidth-2*padding,8),partyHeight=Math.max(100,26+nameLines.length*16+detailLines.length*12);
   doc.roundedRect(left,y,width,partyHeight,5).fill('#f3f7fb');doc.rect(left+infoWidth,y,width-infoWidth,partyHeight).fill('#eaf7f1');
   nameLines.forEach((line,i)=>write(line,left+padding,y+padding+i*16,infoWidth-2*padding,12,true));detailLines.forEach((line,i)=>write(line,left+padding,y+padding+nameLines.length*16+7+i*12,infoWidth-2*padding,8,false,'left',muted));
   const outstanding=parts(balance.text);write(outstanding.label,left+infoWidth+12,y+16,width-infoWidth-26,8,false,'right',muted);block(outstanding.value,left+infoWidth+12,y+38,width-infoWidth-26,18,true,'right',green);write(input.currency,left+infoWidth+12,y+76,width-infoWidth-26,7,false,'right',muted);y+=partyHeight+22;
   write('Resumen de antigüedad',left,y,width,10,true);y+=22;const agingWidth=width/6;
   for(let index=0;index<6;index++){const x=left+index*agingWidth;doc.rect(x,y,agingWidth,56).fillAndStroke('#f1f6fc','#d9e5ef');write(aging.rows![0].cells[index].text,x+7,y+10,agingWidth-14,7,false,'left',muted);block(aging.rows![1].cells[index].text,x+7,y+31,agingWidth-14,9,true);}y+=78;
   const colWidths=[22,12,12,6,16,16,16].map(percent=>width*percent/100),tableRows=documents.rows!,heading=tableRows[0];
   const tableHeader=()=>{doc.rect(left,y,width,27).fill('#123e6e');let x=left;heading.cells.forEach((cell,index)=>{write(cell.text,x+5,y+10,colWidths[index]-10,7,true,cell.numeric?'right':'left','#ffffff');x+=colWidths[index];});y+=27;};
   const continuation=(table=false)=>{doc.addPage();y=40;write('Estado de cuenta · Continuación',left,y,width-150,10,true);write(cutoff,left+width-145,y,145,9,false,'right',muted);y+=28;if(table)tableHeader();};
   if(y+65>bottom)continuation();write('Documentos pendientes',left,y,width,10,true);y+=21;tableHeader();
   const paintRow=(cells:PdfCell[],index:number,total=false)=>{
    let offset=0;const columns=cells.map(cell=>{const w=colWidths.slice(offset,offset+cell.span).reduce((a,b)=>a+b,0);offset+=cell.span;return{...cell,width:w};});let lines=columns.map(cell=>wrap(cell.text,cell.width-10,8,total)),height=Math.max(...lines.map(value=>value.length))*11+16;
    if(height<=bottom-110&&y+height>bottom)continuation(true);
    while(lines.some(value=>value.length)){
     if(y+30>bottom)continuation(true);const take=Math.min(Math.max(1,Math.floor((bottom-y-16)/11)),Math.max(...lines.map(value=>value.length))),h=take*11+16;
     if(total||index%2===1)doc.rect(left,y,width,h).fill(total?'#edf4f9':'#f5f8fc');let x=left;
     columns.forEach((cell,i)=>{lines[i].slice(0,take).forEach((line,j)=>write(line,x+5,y+8+j*11,cell.width-10,8,total,cell.numeric?'right':'left'));x+=cell.width;});
     y+=h;doc.moveTo(left,y).lineTo(left+width,y).lineWidth(.5).strokeColor('#dce5ee').stroke();lines=lines.map(value=>value.slice(take));if(lines.some(value=>value.length))continuation(true);
    }
   };
   if(tableRows.length===2){write('No existen documentos pendientes.',left,y+12,width,9,false,'left',muted);y+=32;}
   tableRows.slice(1).forEach((row,index)=>paintRow(row.cells,index,index===tableRows.length-2));
   if(y+105>bottom)continuation();y+=18;const summaryWidth=width/3;
   summary.forEach((item,index)=>{const x=left+index*summaryWidth,value=parts(item.text);doc.rect(x,y,summaryWidth,56).fillAndStroke(index===2?'#e9f7f1':'#f4f7fb',index===2?'#b5ddd0':'#dce5ee');write(value.label,x+12,y+11,summaryWidth-24,7,false,'left',muted);block(value.value,x+12,y+29,summaryWidth-24,12,true,'left',index===2?green:navy);});
   }
   const generated=new Date().toLocaleString('es-CR',{timeZone:'America/Costa_Rica'}),pages=doc.bufferedPageRange();
   for(let page=pages.start;page<pages.start+pages.count;page++){doc.switchToPage(page);doc.moveTo(left,bottom+10).lineTo(left+width,bottom+10).lineWidth(.5).strokeColor('#dce5ee').stroke();write('GENTIA ERP · Generado el '+generated,left,bottom+14,width-65,6.5,false,'left',muted);write(`${page+1} / ${pages.count}`,left+width-55,bottom+14,55,7,false,'right',muted);}
   doc.end();
  }catch(error){doc.destroy();reject(error);}
 });
}
