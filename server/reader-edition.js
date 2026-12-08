import JSZip from 'jszip';
import sharp from 'sharp';
import {DOMParser} from '@xmldom/xmldom';
import {downloadReaderSource,resolvePath} from './reader-preview.js';

const MAX_MARKUP=2*1024*1024,MAX_IMAGE=16*1024*1024,MAX_RESPONSE=4*1024*1024;
const rasterPath=/\.(?:jpe?g|png|gif|webp|avif)$/i;
const isRaster=bytes=>bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
  || (bytes[0]===255&&bytes[1]===216&&bytes[2]===255)
  || /^GIF8[79]a/.test(bytes.subarray(0,6).toString('ascii'))
  || (bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')
  || (bytes.toString('ascii',4,8)==='ftyp'&&['avif','avis'].includes(bytes.toString('ascii',8,12)));

async function readEntry(zip,path,limit,budget){
  const file=path&&zip.file(path);if(!file)return null;
  return new Promise((resolve,reject)=>{
    const stream=file.internalStream('nodebuffer'),chunks=[];let size=0;
    stream.on('data',chunk=>{
      size+=chunk.length;
      if(budget)budget.remaining-=chunk.length;
      if(size>limit||(budget&&budget.remaining<0)){stream.pause();chunks.length=0;reject(new Error('Illustration resource too large'));return;}
      chunks.push(chunk);
    });
    stream.on('error',reject);
    stream.on('end',()=>resolve(Buffer.concat(chunks)));
    stream.resume();
  });
}

const elements=(root,tag)=>Array.from(root?.getElementsByTagNameNS('*',tag)||[]);
const localPath=(base,href)=>{
  try{return resolvePath(base,href);}catch{return null;}
};
async function readXml(zip,path,budget){
  const bytes=await readEntry(zip,path,MAX_MARKUP,budget);
  if(!bytes)return null;
  const markup=bytes.toString('utf8');if(/<!DOCTYPE|<!ENTITY/i.test(markup))return null;
  try{return new DOMParser({onError:()=>{}}).parseFromString(markup,'application/xml');}catch{return null;}
}
async function spinePaths(zip,budget){
  const container=await readXml(zip,'META-INF/container.xml',budget);
  const opfPath=localPath('',elements(container,'rootfile')[0]?.getAttribute('full-path'));
  const opf=await readXml(zip,opfPath,budget);
  const items=new Map(elements(opf,'item').map(item=>[item.getAttribute('id'),localPath(opfPath,item.getAttribute('href'))]));
  return elements(opf,'itemref').map(item=>items.get(item.getAttribute('idref')));
}
async function imageReferences(zip,path,budget){
  const doc=await readXml(zip,path,budget),body=elements(doc,'body')[0];
  const paths=elements(body,'*').flatMap(img=>{
    if(!['img','image'].includes(img.localName))return [];
    if((img.getAttribute('class')||'').split(/\s+/).includes('gaiji-line'))return [];
    const href=localPath(path,img.getAttribute('src')||img.getAttribute('href')||img.getAttribute('xlink:href'));
    return href&&rasterPath.test(href)&&zip.file(href)?[href]:[];
  }).slice(0,256);
  return {paths,imageOnly:Boolean(paths.length&&!body?.textContent.trim())};
}

export function createReaderIllustrations(loadSource=downloadReaderSource){
  // Cache only private archive work. The handler still authorizes each request before use.
  let cached;
  async function edition(project){
    const key=JSON.stringify([project.id,project.file_path,project.revision,project.chapters,project.blocked_paths]);
    if(cached?.key===key&&cached.expires>Date.now())return cached.pending;
    const pending=(async()=>{
      const zip=await JSZip.loadAsync(await loadSource(project));
      const references=new Map(),leading=new Map(),budget={remaining:32*1024*1024};let count=0;
      if(project.chapters.length>2048)throw new Error('Too many public chapters');
      const append=(id,extra)=>{
        const paths=[...(references.get(id)||[]),...extra].slice(0,256);
        if((count+=extra.length)>4096)throw new Error('Too many public illustrations');
        references.set(id,paths);
      };
      const approved=new Map(project.chapters.map(({id,path})=>[localPath('',path),id]).filter(([path])=>path));
      const blocked=new Set((project.blocked_paths||[]).map(path=>localPath('',path)));
      const spine=await spinePaths(zip,budget);
      if(spine.length>2048)throw new Error('Too many public spine pages');
      let current=null,frontMatter=[];
      for(const path of spine){
        if(!path||blocked.has(path)){current=null;frontMatter=null;continue;}
        if(approved.has(path)){
          current=approved.get(path);
          if(frontMatter?.length){append(current,frontMatter);leading.set(current,frontMatter.length);}
          frontMatter=null;
          append(current,(await imageReferences(zip,path,budget)).paths);
        }else if(current!==null||frontMatter!==null){
          const page=await imageReferences(zip,path,budget);
          if(!page.imageOnly){current=null;frontMatter=null;}
          else if(current!==null)append(current,page.paths);
          else frontMatter=[...frontMatter,...page.paths].slice(0,256);
        }
      }
      for(const [path,id] of approved){
        if(!references.has(id)&&!blocked.has(path))append(id,(await imageReferences(zip,path,budget)).paths);
      }
      return {zip,references,leading};
    })();
    cached={key,expires:Date.now()+60000,pending};
    try{return await pending;}catch(error){if(cached?.pending===pending)cached=null;throw error;}
  }
  const available=project=>/\.epub$/i.test(project?.file_name||'')&&project.chapters?.length>0;
  return {
    async manifest(project){
      if(!available(project))return [];
      const {references,leading}=await edition(project);
      return [...references].filter(([,paths])=>paths.length).map(([id,paths])=>({id,count:paths.length,before:leading.get(id)||0}));
    },
    async image(project,chapterId,index){
      if(!available(project)||!project.chapters.some(chapter=>chapter.id===chapterId))return null;
      const {zip,references}=await edition(project);
      const bytes=await readEntry(zip,references.get(chapterId)?.[index],MAX_IMAGE);
      if(!bytes||!isRaster(bytes))return null;
      const source=()=>sharp(bytes,{limitInputPixels:40000000,animated:false}).rotate();
      let output=await source().resize(2000,2000,{fit:'inside',withoutEnlargement:true}).webp({quality:85}).toBuffer();
      if(output.length>MAX_RESPONSE)output=await source().resize(1400,1400,{fit:'inside'}).webp({quality:72}).toBuffer();
      return output.length<=MAX_RESPONSE?output:null;
    },
  };
}
