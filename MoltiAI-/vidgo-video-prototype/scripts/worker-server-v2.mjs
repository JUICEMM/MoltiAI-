import Busboy from 'busboy';
import {createReadStream, existsSync} from 'node:fs';
import {mkdir, readdir, rm, stat, writeFile, readFile} from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {
  IMAGE_EXT, VIDEO_EXT, SECRET_ENV, WorkerHttpError, authorizeWorkerRequest, busboyLimits, corsHeaders,
  errorResponse, findInvalidUploads, readWorkerConfig, sendDenied,
} from './worker-auth.mjs';

// V2-M0 segment 6: every endpoint requires `Authorization: Bearer <WORKER_SHARED_SECRET>` (see worker-auth.mjs).
const config=readWorkerConfig(process.env);
if(!config.secret) console.warn(`[worker] ${SECRET_ENV} is not set (or shorter than 32 characters); every request will be refused with 503.`);
if(config.allowedOrigins.length===0) console.warn('[worker] ALLOWED_ORIGIN is empty; browser (CORS) requests are refused. Server-to-server calls are unaffected.');

const port=Number(process.env.PORT??8787); const legacyPort=port+1;
const publicBaseUrl=process.env.PUBLIC_WORKER_URL??`http://localhost:${port}`;
const outputTtlMs=Math.max(1,Number(process.env.WORKER_OUTPUT_TTL_HOURS)||24)*3600*1000;
// The legacy renderer only listens on loopback; it is reached through this process.
const legacy=spawn(process.execPath,['scripts/worker-server.mjs'],{stdio:'inherit',env:{...process.env,PORT:String(legacyPort),PUBLIC_WORKER_URL:publicBaseUrl,WORKER_LISTEN_HOST:'127.0.0.1'}});
process.on('exit',()=>legacy.kill());

const cors=(req)=>corsHeaders(req.headers.origin,config);
const send=(req,res,status,body,type='application/json')=>{res.writeHead(status,{...cors(req),'Content-Type':`${type}; charset=utf-8`,'Cache-Control':'no-store'});res.end(typeof body==='string'?body:JSON.stringify(body));};
const safe=(s='file.bin')=>s.replace(/[^a-zA-Z0-9._-]/g,'-');
const authHeader=()=>({authorization:`Bearer ${config.secret}`});

const parseMultipart=(req)=>new Promise((resolve,reject)=>{const jobId=new Date().toISOString().replace(/[:.]/g,'-');const dir=path.join('tmp','incoming',jobId);const fields={};const media=[];const entries=[];let musicPath=null;const writes=[];let failed=false;
  const fail=(err)=>{if(failed)return;failed=true;req.unpipe?.();req.resume();rm(dir,{recursive:true,force:true}).finally(()=>reject(err));};
  mkdir(dir,{recursive:true}).then(()=>{let b;try{b=Busboy({headers:req.headers,limits:busboyLimits(config)});}catch{fail(new WorkerHttpError(400,'invalid_multipart','Expected multipart/form-data.'));return;}
    b.on('field',(n,v)=>fields[n]=v);
    b.on('file',(name,file,info)=>{if(!['images','media','music'].includes(name)){file.resume();return;}const filePath=path.join(dir,`${name}-${Date.now()}-${safe(info.filename)}`);const chunks=[];file.on('data',c=>chunks.push(c));file.on('limit',()=>fail(new WorkerHttpError(413,'file_too_large','An uploaded file is too large.')));file.on('end',()=>{if(failed||file.truncated)return;writes.push(writeFile(filePath,Buffer.concat(chunks)).then(()=>{entries.push({field:name,filePath});if(name==='images'||name==='media') media.push(filePath); else if(name==='music') musicPath=filePath;}));});});
    b.on('filesLimit',()=>fail(new WorkerHttpError(413,'too_many_files','Too many files.')));
    b.on('partsLimit',()=>fail(new WorkerHttpError(413,'too_many_parts','Too many form parts.')));
    b.on('error',()=>fail(new WorkerHttpError(400,'invalid_multipart','Malformed multipart body.')));
    b.on('finish',async()=>{if(failed)return;try{await Promise.all(writes);}catch(e){fail(e);return;}resolve({jobId,dir,fields,media,entries,musicPath});});
    req.pipe(b);}).catch(reject);});

const readLimitedBody=async(req,max)=>{const chunks=[];let size=0;for await(const c of req){size+=c.length;if(size>max) throw new WorkerHttpError(413,'payload_too_large','Request body is too large.');chunks.push(c);}return chunks.length?Buffer.concat(chunks):undefined;};

const renderAutopilot=({prompt,cta,media,musicMode,musicPath,outputPath})=>new Promise((resolve,reject)=>{const music=musicMode==='none'?'none':musicMode==='upload'&&musicPath?musicPath:'auto';const child=spawn(process.execPath,['scripts/create-autopilot-ffmpeg.mjs','--prompt',prompt,'--media',media.join(','),'--cta',cta,'--music',music,'--output',outputPath],{stdio:'inherit',env:{...process.env}});child.on('exit',c=>c===0?resolve():reject(new Error(`Autopilot render failed with exit code ${c}`)));});

const IMAGE_TYPES={'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp'};
const renderLegacy=async({prompt,cta,media,musicMode,musicPath})=>{const fd=new FormData();fd.set('prompt',prompt);fd.set('cta',cta);fd.set('musicMode',musicMode);for(const file of media){const bytes=await readFile(file);const type=IMAGE_TYPES[path.extname(file).toLowerCase()]??'application/octet-stream';fd.append('images',new Blob([bytes],{type}),path.basename(file));}if(musicMode==='upload'&&musicPath){const bytes=await readFile(musicPath);fd.set('music',new Blob([bytes],{type:'audio/mpeg'}),path.basename(musicPath));}return fetch(`http://127.0.0.1:${legacyPort}/render`,{method:'POST',body:fd,headers:authHeader()});};

const HOP_BY_HOP=new Set(['host','connection','content-length','transfer-encoding','origin']);
const proxy=async(req,res)=>{const target=`http://127.0.0.1:${legacyPort}${req.url}`;const body=await readLimitedBody(req,config.maxJsonBytes);const headers=Object.fromEntries(Object.entries(req.headers).filter(([k])=>!HOP_BY_HOP.has(k)));const r=await fetch(target,{method:req.method,headers:{...headers,...authHeader()},body});const buf=Buffer.from(await r.arrayBuffer());res.writeHead(r.status,{...cors(req),'Content-Type':r.headers.get('content-type')||'application/octet-stream','Cache-Control':'no-store'});res.end(buf);};

// Work-file cleanup: rendered outputs older than WORKER_OUTPUT_TTL_HOURS (default 24) are deleted.
const sweepOutputs=async()=>{try{const now=Date.now();for(const name of await readdir('out')){const fp=path.join('out',name);const s=await stat(fp).catch(()=>null);if(s?.isFile()&&now-s.mtimeMs>outputTtlMs) await rm(fp,{force:true});}}catch{}};
setInterval(sweepOutputs,60*60*1000).unref();

const server=http.createServer(async(req,res)=>{let incomingDir=null;try{const url=new URL(req.url??'/',publicBaseUrl);
  const decision=authorizeWorkerRequest({method:req.method,pathname:url.pathname,headers:req.headers},config);
  if(!decision.ok){req.resume();sendDenied(req,res,decision,config);return;}
  if(decision.preflight){res.writeHead(204,cors(req));res.end();return;}
  if(req.method==='GET'&&url.pathname==='/health'){send(req,res,200,decision.publicHealth?{ok:true}:{ok:true,autopilot:true,renderer:'ffmpeg'});return;}
  if(req.method==='POST'&&url.pathname==='/render'){
    const {jobId,dir,fields,media,entries,musicPath}=await parseMultipart(req);incomingDir=dir;const prompt=String(fields.prompt??'').trim();const cta=String(fields.cta??'立即了解').trim();const musicMode=String(fields.musicMode??'auto').trim();
    if(prompt.length<8){send(req,res,400,'Prompt is too short.','text/plain');return;}
    if(media.length<3||media.length>8){send(req,res,400,'Please upload 3-8 image/video files.','text/plain');return;}
    if((await findInvalidUploads(entries)).length){send(req,res,422,{ok:false,error:{code:'unsupported_media',message:'Unsupported or mismatched file type (JPEG, PNG, WebP, MP4, MOV, M4V, WebM; music MP3, M4A, AAC, WAV).'}});return;}
    const unsupported=media.filter(f=>{const e=path.extname(f).toLowerCase();return !IMAGE_EXT.has(e)&&!VIDEO_EXT.has(e);}); if(unsupported.length){send(req,res,422,'Unsupported media type.','text/plain');return;}
    const hasVideo=media.some(f=>VIDEO_EXT.has(path.extname(f).toLowerCase()));
    if(!hasVideo && media.length<=5){const legacyResponse=await renderLegacy({prompt,cta,media,musicMode,musicPath});const body=Buffer.from(await legacyResponse.arrayBuffer());res.writeHead(legacyResponse.status,{...cors(req),'Content-Type':legacyResponse.headers.get('content-type')||'application/json','Cache-Control':'no-store'});res.end(body);return;}
    await mkdir('out',{recursive:true});const outputPath=path.join('out',`${jobId}.mp4`);await renderAutopilot({prompt,cta,media,musicMode,musicPath,outputPath});send(req,res,200,{jobId,status:'ready',mode:'autopilot-ffmpeg',media:media.length,videoUrl:`${publicBaseUrl}/out/${path.basename(outputPath)}`});return;
  }
  if(req.method==='GET'&&url.pathname.startsWith('/out/')){const fp=path.join('out',safe(path.basename(url.pathname)));if(existsSync(fp)){const s=await stat(fp);res.writeHead(200,{...cors(req),'Content-Type':'video/mp4','Content-Length':s.size,'Cache-Control':'private, no-store'});createReadStream(fp).pipe(res);return;}}
  await proxy(req,res);
}catch(e){const {status,body}=errorResponse(e);if(status===500) console.error('[worker] request failed:',e instanceof Error?e.message:'unknown error');if(!res.headersSent) send(req,res,status,body);else res.end();}
finally{if(incomingDir) rm(incomingDir,{recursive:true,force:true}).catch(()=>{});}});
server.listen(port,()=>console.log(`MoltiAI autopilot worker listening on ${publicBaseUrl}`));
