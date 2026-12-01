// Shared lifecycle boundary for disposable UI fixtures, including failed startup.
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
export function disposableProcesses(root) {
 const children = new Set();
 const home = join(root, 'isolated-home');
 mkdirSync(home, {recursive:true});
 let closed=false;
 const cleanup=()=>{
  if(closed)return; closed=true;
  for(const child of children) child.kill('SIGKILL');
  rmSync(root,{recursive:true,force:true});
 };
 process.once('exit',cleanup);
 for(const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>{cleanup();process.exit(128+(signal==='SIGINT'?2:15));});
 function run(args,env,cwd){
  const child=spawn(process.execPath,['--import','tsx',...args],{cwd,env:{PATH:process.env.PATH,HOME:home,XDG_CONFIG_HOME:join(home,'config'),XDG_DATA_HOME:join(home,'data'),TMPDIR:root,NODE_NO_WARNINGS:'1',...env},stdio:['ignore','pipe','pipe']});
  children.add(child);let log='';
  child.stdout.on('data',d=>log+=d);child.stderr.on('data',d=>log+=d);
  child.on('error',error=>{log+=String(error);children.delete(child);});
  child.on('exit',()=>children.delete(child));child.log=()=>log;
  return child;
 }
 async function close(){
  await Promise.all([...children].map(child=>new Promise(resolve=>{
   if(child.exitCode!==null || child.signalCode!==null)return resolve();
   const timer=setTimeout(()=>child.kill('SIGKILL'),2000);
   child.once('close',()=>{clearTimeout(timer);resolve();});
   child.kill('SIGTERM');
  })));
  cleanup();
 }
 return {run,children,cleanup,close};
}
